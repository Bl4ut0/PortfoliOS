(function() {
    const WEBAMP_BUNDLE_URL = "apps/webamp/webamp.bundle.min.js?v=2.3.1";
    let webampInstance = null;
    let libraryPromise = null;
    let rejectLibraryLoad = null;
    let initPromise = null;
    let initGeneration = 0;
    const trackUrls = new Map();
    let checkpoint = null, monitor = null;

    // Only SystemFS references travel. Keep the previous single-track key for older clients.
    const queueKey = owner => 'bl4ut0_' + owner + '_WebampQueue';
    const limit = 100;
    const preference = owner => "bl4ut0_" + owner + "_WebampTrack";
    function portable(path) {
        return typeof path === "string" && path.length <= 1024 &&
            /^\/(music|documents|downloads)\/.+\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)$/i.test(path) &&
            !/[?#:\\\x00-\x1f]/.test(path) && !path.includes("//") &&
            !path.split("/").some(part => part.startsWith("."));
    }

    function makeTrack(data, title, path) {
        const blob = data instanceof Blob ? data : new Blob([data], { type: "audio/mp3" });
        const url = URL.createObjectURL(blob);
        trackUrls.set(url, path);
        return { metaData: { title, artist: "Local Storage" }, url };
    }

    async function restoreQueue(owner, generation) {
        const tracks = [];
        if (!window.isPrivateUser?.(owner)) return { tracks };
        const storage = window.Storage.local;
        let saved;
        try { saved = JSON.parse(storage.get(queueKey(owner))); } catch {}
        const paths = Array.isArray(saved?.paths) ? saved.paths.slice(0, limit) : [storage.get(preference(owner))];
        let active, seconds = 0;
        for (const [index, path] of paths.entries()) {
            if (!portable(path)) continue;
            if (owner !== window.state.currentUserId || generation !== initGeneration) break;
            try {
                const file = await window.SystemFS.readFile(path);
                if (owner !== window.state.currentUserId || generation !== initGeneration) break;
                if (file?.path !== path || file.isDirectory || file.data == null ||
                    file.metadata?.sync === false || file.metadata?.security?.verdict === "quarantined") continue;
                if (index === saved?.index) {
                    active = tracks.length;
                    if (Number.isFinite(saved.seconds) && saved.seconds > 0) seconds = saved.seconds;
                }
                tracks.push(makeTrack(file.data, file.name, path));
            } catch { /* Skip missing files without preventing playback of available tracks. */ }
        }
        return { tracks, active, seconds, incomplete: tracks.length !== paths.length };
    }

    function watchQueue(instance, owner, restored) {
        if (!window.isPrivateUser?.(owner)) return;
        // Webamp 2.3.1 uses track IDs, not playlist indexes, for selection.
        const selected = instance.getPlaylistTracks()[restored.active];
        if (selected && restored.active > 0) instance.setCurrentTrack(selected.id);
        let pending = restored.seconds || 0;
        let last = "";
        let lastWrite = 0;
        const snapshot = (force = true) => {
            if (instance !== webampInstance || owner !== window.state.currentUserId) return;
            const tracks = instance.getPlaylistTracks().filter(t => portable(trackUrls.get(t.url)));
            if (!tracks.length && !last) return;
            const current = instance.store.getState().playlist.currentTrack;
            const index = tracks.findIndex(t => t.id === current);
            if (index < 0 && tracks.length) return;
            if (current !== selected?.id) pending = 0;
            const duration = instance.media.duration();
            if (pending && instance.getMediaStatus() === "PLAYING" && duration > 0) {
                if (pending < duration) instance.media.seekToTime(pending);
                pending = 0;
            }
            const seconds = pending || Math.floor(instance.media.timeElapsed());
            const paths = tracks.map(t => trackUrls.get(t.url));
            const value = JSON.stringify({paths,index,seconds:Number.isFinite(seconds) && seconds > 0 ? seconds : 0});
            if (value === last) return;
            // Do not erase a partially available playlist merely by opening the app.
            if (restored.incomplete && !last && tracks.every(t => restored.tracks.some(saved => saved.url === t.url))) return;
            if (!force && Date.now() - lastWrite < 10000) return;
            const store = window.Storage.local;
            if (store.get(preference(owner)) !== paths[index]) store.set(preference(owner), paths[index] || "");
            if (store.set(queueKey(owner), value)) { last = value; lastWrite = Date.now(); }
        };
        checkpoint = snapshot;
        instance.onWillClose(snapshot);
        monitor = setInterval(() => snapshot(false), 1000);
    }

    async function loadWebampLibrary() {
        if (window.Webamp) return window.Webamp;
        if (libraryPromise) return libraryPromise;

        document.getElementById("webamp-library-script")?.remove();
        libraryPromise = new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.id = "webamp-library-script";
            script.src = WEBAMP_BUNDLE_URL;
            script.async = true;
            rejectLibraryLoad = reject;
            script.onload = () => {
                const Webamp = window.Webamp;
                libraryPromise = null;
                rejectLibraryLoad = null;
                if (Webamp) resolve(Webamp);
                else reject(new Error("Webamp loaded without exposing its player constructor."));
            };
            script.onerror = () => {
                libraryPromise = null;
                rejectLibraryLoad = null;
                reject(new Error("Failed to load Webamp library from CDN."));
            };
            document.head.appendChild(script);
        });
        return libraryPromise;
    }

    function cancelLibraryLoad() {
        rejectLibraryLoad?.(new Error("Webamp initialization was cancelled."));
        rejectLibraryLoad = null;
        libraryPromise = null;
        document.getElementById("webamp-library-script")?.remove();
    }

    async function initWebamp(windowEl) {
        if (initPromise) return initPromise;
        if (webampInstance) return webampInstance;

        const generation = ++initGeneration;
        const owner = window.state?.currentUserId;
        initPromise = (async () => {
            try {
                const Webamp = await loadWebampLibrary();
                if (generation !== initGeneration || !windowEl.isConnected) return null;

                const mountPoint = windowEl.querySelector(".webamp-mount");
                const statusEl = windowEl.querySelector(".webamp-status");
                if (!mountPoint) return null;

                const restored = await restoreQueue(owner, generation);
                if (generation !== initGeneration || !windowEl.isConnected || owner !== window.state?.currentUserId) return null;
                const instance = new Webamp({
                    zIndex: 5,
                    ...(restored.tracks.length ? { initialTracks: restored.tracks } : {})
                });
                webampInstance = instance;
                if (typeof instance.renderInto === "function") {
                    await instance.renderInto(mountPoint);
                } else {
                    await instance.renderWhenReady(mountPoint);
                }

                if (generation !== initGeneration || !windowEl.isConnected || owner !== window.state?.currentUserId) {
                    try {
                        instance.dispose();
                    } catch (error) {}
                    if (webampInstance === instance) webampInstance = null;
                    return null;
                }

                watchQueue(instance, owner, restored);
                if (statusEl) statusEl.style.display = "none";
                instance.onClose(() => window.closeDesktopWindow?.("webamp"));
                return instance;
            } catch (error) {
                if (generation !== initGeneration || !windowEl.isConnected) return null;
                console.error("Webamp loading failed:", error);
                const statusEl = windowEl.querySelector(".webamp-status");
                if (statusEl) {
                    statusEl.textContent = "Failed to load player. Ensure you are connected to the internet.";
                }
                return null;
            } finally {
                if (generation === initGeneration) initPromise = null;
            }
        })();

        return initPromise;
    }

    window.appRegistry.webamp = {
        title: "webamp.exe",
        icon: "fa-solid fa-music",
        windowClass: "webamp-window media-window",
        renderBody: () => `
            <div class="webamp-shell">
                <div class="webamp-status"><i class="fa-solid fa-spinner fa-spin"></i> Initializing Webamp player...</div>
                <div class="webamp-mount"></div>
            </div>
        `,
        onOpen: (windowEl) => {
            return initWebamp(windowEl);
        },
        beforeClose: () => { checkpoint?.(); return true; },
        onClose: (windowEl) => {
            clearInterval(monitor);
            checkpoint = null;
            initGeneration++;
            cancelLibraryLoad();
            if (webampInstance) {
                try {
                    webampInstance.dispose();
                } catch (error) {}
                webampInstance = null;
            }
            trackUrls.forEach((path, url) => URL.revokeObjectURL(url));
            trackUrls.clear();
            delete window.Webamp;
        },
        playTrack: async (data, name, path, owner = window.state?.currentUserId) => {
            const windowEl = document.querySelector('[data-window="webamp"]');
            if (owner !== window.state?.currentUserId) throw new Error("Workspace changed.");
            const instance = windowEl ? await initWebamp(windowEl) : null;
            if (!instance || instance !== webampInstance || owner !== window.state?.currentUserId) return;
            const tracks = instance.getPlaylistTracks();
            if (portable(path) && tracks.length && tracks.every(t => portable(trackUrls.get(t.url)))) {
                let existing = tracks.find(t => trackUrls.get(t.url) === path);
                if (!existing && tracks.length < limit) {
                    instance.appendTracks([makeTrack(data, name, path)]);
                    existing = instance.getPlaylistTracks().at(-1);
                }
                if (existing) {
                    instance.setCurrentTrack(existing.id);
                    if (instance.getMediaStatus() === "STOPPED") instance.play();
                    checkpoint?.();
                    return;
                }
            }
            const track = makeTrack(data, name, path);
            instance.setTracksToPlay([track]);
            for (const url of trackUrls.keys()) {
                if (url !== track.url) {
                    URL.revokeObjectURL(url);
                    trackUrls.delete(url);
                }
            }
            checkpoint?.();
        }
    };
})();
