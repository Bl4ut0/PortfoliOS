(function() {
    const WEBAMP_BUNDLE_URL = "apps/webamp/webamp.bundle.min.js?v=2.3.1";
    let webampInstance = null;
    let libraryPromise = null;
    let rejectLibraryLoad = null;
    let initPromise = null;
    let initGeneration = 0;
    const trackUrls = new Set();

    // Only remember the last SystemFS selection. Webamp's own drops and stream URLs stay transient.
    const preference = owner => "bl4ut0_" + owner + "_WebampTrack";
    function portable(path) {
        return typeof path === "string" && path.length <= 1024 &&
            /^\/(music|documents|downloads)\/.+\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)$/i.test(path) &&
            !/[?#:\\\x00-\x1f]/.test(path) && !path.includes("//") &&
            !path.split("/").some(part => part.startsWith("."));
    }

    function makeTrack(data, title) {
        const blob = data instanceof Blob ? data : new Blob([data], { type: "audio/mp3" });
        const url = URL.createObjectURL(blob);
        trackUrls.add(url);
        return { metaData: { title, artist: "Local Storage" }, url };
    }

    async function rememberedTrack(owner) {
        if (!window.isPrivateUser?.(owner)) return null;
        const path = window.Storage?.local?.get(preference(owner));
        if (!portable(path)) return null;
        try {
            const file = await window.SystemFS.readFile(path);
            if (file?.path === path && !file.isDirectory && file.data != null &&
                file.metadata?.sync !== false && file.metadata?.security?.verdict !== "quarantined") return file;
        } catch {
            // An unavailable file should not block a new player or erase a pending restore.
        }
        return null;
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

                const file = await rememberedTrack(owner);
                if (generation !== initGeneration || !windowEl.isConnected || owner !== window.state?.currentUserId) return null;
                const instance = new Webamp({
                    zIndex: 5,
                    ...(file ? { initialTracks: [makeTrack(file.data, file.name)] } : {})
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
        onClose: (windowEl) => {
            initGeneration++;
            cancelLibraryLoad();
            if (webampInstance) {
                try {
                    webampInstance.dispose();
                } catch (error) {}
                webampInstance = null;
            }
            trackUrls.forEach((url) => URL.revokeObjectURL(url));
            trackUrls.clear();
            delete window.Webamp;
        },
        playTrack: async (data, name, path, owner = window.state?.currentUserId) => {
            const windowEl = document.querySelector('[data-window="webamp"]');
            if (owner !== window.state?.currentUserId) throw new Error("Workspace changed.");
            const instance = windowEl ? await initWebamp(windowEl) : null;
            if (!instance || instance !== webampInstance || owner !== window.state?.currentUserId) return;
            const track = makeTrack(data, name);
            instance.setTracksToPlay([track]);
            for (const url of trackUrls) {
                if (url !== track.url) {
                    URL.revokeObjectURL(url);
                    trackUrls.delete(url);
                }
            }
            if (window.isPrivateUser?.(owner) && portable(path)) {
                window.Storage.local.set(preference(owner), path);
            }
        }
    };
})();
