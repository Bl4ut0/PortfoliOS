/** Shared on-demand Browser UI. Provider traffic never passes through PortfoliOS. */
(function () {
    const home = 'https://www.google.com/';
    const providers = [
        { id: 'browserjs', name: 'Portal', embed: '/apps/browser/browserjs.php', icon: 'fa-solid fa-window-maximize', detail: 'Native Relay on your device; sandbox limits without setup' }
    ];
    const controllers = new Set();
    // Credentialless storage lasts for the top-level document, not each iframe.
    // Never reuse a provider's partition for another PortfoliOS profile without a reload.
    const relayOwners = new Map();
    const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
    function normalizeAddress(value) {
        const raw = String(value || '').trim();
        if (!raw) return null;
        try {
            const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(raw) ? raw : 'https://' + raw);
            return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
        } catch { return null; }
    }
    const profile = () => String(window.state?.currentUserId || 'bl4ut0').replace(/[^a-z0-9_-]/gi, '');
    const preferenceKey = id => `bl4ut0_${id}_BrowserProvider`;
    function remembered(id) {
        try { const value = localStorage.getItem(preferenceKey(id)); return providers.some(p => p.id === value) ? value : null; } catch { return null; }
    }
    const connectionKey = id => `bl4ut0_${id}_BrowserProxy`;
    function normalizeProxyEndpoint(raw) {
        try {
            const url = new URL(String(raw || '').trim());
            if (url.protocol !== 'wss:' || url.username || url.password || url.search || url.hash) return null;
            if (!url.pathname.endsWith('/')) url.pathname += '/';
            return url.href;
        } catch { return null; }
    }
    function readConnection(id) {
        try {
            const config = JSON.parse(localStorage.getItem(connectionKey(id)));
            if (config?.mode === 'relay') return { mode: 'relay', endpoint: '', remember: true };
            if (config?.mode === 'custom' && normalizeProxyEndpoint(config.endpoint)) return { mode: 'custom', endpoint: normalizeProxyEndpoint(config.endpoint), remember: true };


        } catch {}
        return { mode: 'relay', endpoint: '', remember: false };
    }
    function render() {
        return `<section class="web-browser" data-web-browser>

            <aside class="browser-addon-banner is-hidden" data-web-addon-banner aria-label="PortfoliOS Native Relay prompt">
                <div class="addon-banner-icon">
                    <i class="fa-solid fa-puzzle-piece" aria-hidden="true"></i>
                </div>
                <div class="addon-banner-content">
                    <div class="addon-banner-title">
                        <strong>PortfoliOS Native Relay</strong>
                        <span class="addon-banner-tag">Default Route</span>
                    </div>
                    <p class="addon-banner-desc">Install both the extension and local Host Bridge, or configure your own compatible Wisp relay in browser settings. Traffic originates from your device; no hosted relay fallback is provided.</p>
                </div>
                <div class="addon-banner-actions">
                    <a href="https://chromewebstore.google.com/detail/portfolios-native-relay/jbdiopconacgbffkhpjpcafkckaapmgg" target="_blank" rel="noopener noreferrer" class="addon-btn addon-btn-primary" title="Open Chrome Web Store">
                        <i class="fa-brands fa-chrome" aria-hidden="true"></i> Chrome Web Store ↗
                    </a>
                    <a href="/dist/PortfoliOS-NativeRelay.msi" download="PortfoliOS-NativeRelay.msi" class="addon-btn addon-btn-secondary" title="Download Host Bridge (.msi)">
                        <i class="fa-solid fa-download" aria-hidden="true"></i> Host Bridge (.msi) ⤓
                    </a>
                    <button type="button" class="addon-btn addon-btn-dismiss" data-web-addon-dismiss title="Dismiss prompt" aria-label="Dismiss prompt">
                        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                    </button>
                </div>
            </aside>

            <header class="web-browser-heading"><span aria-hidden="true"><img src="/apps/browser/icon.svg" alt="" style="width:28px;height:28px;vertical-align:middle;display:inline-block;border-radius:6px;" onerror="this.outerHTML='◎'"></span><div><p>Your window to the web</p><h2>Portal</h2></div></header>
            <form class="web-browser-address" data-web-address-form><input data-web-address aria-label="Website address" autocomplete="off" spellcheck="false" inputmode="url" placeholder="Enter a website address"><button type="submit">Go</button></form>
            <nav class="web-browser-bookmarks" data-web-bookmarks aria-label="Website bookmarks"></nav>
            <div class="web-browser-message" data-web-message role="status" aria-live="polite"></div>
            <section class="web-browser-chooser" data-web-chooser><button type="button" data-web-return hidden>Back to browser</button><h3>Network connection</h3><p>Use the Native Relay extension and local Host Bridge, or configure your own Wisp proxy in browser settings. Without either, network services are limited by the browser sandbox. PortfoliOS provides no hosted fallback.</p>
                <div class="web-provider-list" role="group" aria-label="Browsing services">${providers.filter(p => !p.url).map(p => `<button type="button" class="web-provider" data-web-provider="${p.id}" aria-pressed="false"><i class="${p.icon}" aria-hidden="true"></i><span><strong>${p.name}</strong><small>${p.detail}</small>${p.id === 'hyperbeam' ? '<small data-web-quota>Checking availability…</small>' : ''}</span><span aria-hidden="true">›</span></button>`).join('')}</div>
                <details class="web-browser-external" data-saved-sites hidden>
                    <summary>Saved sites</summary>
                    <p>Save up to 20 HTTPS domains in your private preferences. They travel with workspace backups. Links open in a new browser tab.</p>
                    <form class="web-browser-address"><input aria-label="Site domain" placeholder="example.org" maxlength="300" autocomplete="off" spellcheck="false" required><button type="submit">Save site</button></form>
                    <p role="status"></p><div data-site-list></div>
                </details>
                <details class="web-browser-external" hidden><summary>External web proxy websites</summary><p>These sites block embedding and open separately.</p><div class="web-provider-list">${providers.filter(p => p.url).map(p => `<button type="button" class="web-provider" data-web-provider="${p.id}" aria-pressed="false"><span><strong>${p.name}</strong><small>${p.detail}</small></span><span aria-hidden="true">↗</span></button>`).join('')}</div></details>
                <label class="web-browser-remember"><input type="checkbox" data-web-remember> Remember my choice for this profile</label>
                <button type="button" class="web-browser-primary" data-web-embedded-start hidden>Open browser</button><button type="button" class="web-browser-primary" data-web-fresh hidden>Reload PortfoliOS for a fresh browsing profile</button>
                <a class="web-browser-primary" data-web-launch target="_blank" rel="noopener noreferrer" hidden>Continue</a><button type="button" class="web-browser-primary" data-web-start hidden>Start remote browser</button>
                <p class="web-browser-note">Portal uses your installed Native Relay. Without it, browser sandbox restrictions apply. Browsing state is temporary and clears when PortfoliOS reloads.</p>
            </section>
            <section class="web-browser-handoff" data-web-handoff hidden><h3 data-web-handoff-title></h3><p>Enter your destination on the provider’s page. You can copy the address below before opening it.</p><div class="web-browser-destination"><code data-web-destination></code><button type="button" data-web-copy>Copy address</button></div><a class="web-browser-primary" data-web-reopen target="_blank" rel="noopener noreferrer">Open provider in new tab ↗</a><p class="web-browser-note">PortfoliOS cannot read or control that tab. Use its browser controls to navigate.</p></section>
            <button type="button" class="web-browser-recovery" data-web-recover hidden>Connection options</button><button type="button" class="web-browser-native-settings" data-web-native hidden>Browser settings</button>
            <section class="web-browser-relay" data-web-relay hidden></section>
            <section class="web-browser-remote" data-web-remote hidden><div class="web-browser-remote-bar"><span data-web-countdown></span><button type="button" data-web-stop>End session</button></div><div data-web-viewport></div></section>
            <footer class="web-browser-note">Portal is a custom branded browser based on Browser.js. Your provider handles the websites you visit. A private workspace does not make browsing invisible to that provider.</footer>
        </section>`;
    }
    // The v1 engine bridge exposes no live tabs. Keep only explicitly supplied HTTPS origins.
    function mountSavedSites(panel, owner, validOwner, signal, activeFrame) {
        if (!panel || !window.isPrivateUser?.(owner)) return;
        const key = 'bl4ut0_' + owner + '_BrowserSavedSites';
        const form = panel.querySelector('form'), input = form.querySelector('input');
        const list = panel.querySelector('[data-site-list]'), status = panel.querySelector('[role=status]');
        function origin(value) {
            if (typeof value !== 'string' || value.length > 300 ||
                !/^(?:https:\/\/)?[a-z0-9.-]+(?::\d{1,5})?\/?$/i.test(value)) return null;
            try {
                const url = new URL(/^https:/i.test(value) ? value : 'https://' + value);
                return url.origin;
            } catch { return null; }
        }
        function read() {
            const saved = JSON.parse(localStorage.getItem(key) || '[]');
            if (!Array.isArray(saved)) throw Error('Invalid site list');
            return [...new Set(saved.filter(site => typeof site === 'string' && origin(site) === site))].slice(0, 20);
        }
        function render(sites) {
            list.replaceChildren();
            for (const site of sites) {
                const row = document.createElement('div');
                row.className = 'web-browser-address';
                const link = document.createElement('a');
                link.textContent = site;
                link.href = site;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.style.overflowWrap = 'anywhere';
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.textContent = 'Remove';
                remove.setAttribute('aria-label', 'Remove ' + site);
                remove.onclick = () => change(site, true);
                row.append(link, remove);
                list.append(row);
            }
        }
        function change(site, remove) {
            if (!validOwner()) return;
            try {
                const sites = read().filter(item => item !== site);
                if (!remove && sites.length >= 20) {
                    status.textContent = 'Remove a site before adding another (20 maximum).';
                    return;
                }
                if (!remove) sites.unshift(site);
                const data = JSON.stringify(sites);
                if (!window.Storage.local.set(key, data) || localStorage.getItem(key) !== data) throw Error();
                render(sites);
                input.value = '';
                status.textContent = remove ? 'Site removed.' : 'Site saved on this device.';
                void window.savePreferencesToFilesystem?.();
            } catch { status.textContent = 'Could not update saved sites on this device.'; }
        }
        form.addEventListener('submit', event => {
            event.preventDefault();
            const site = origin(input.value.trim());
            if (site) change(site, false);
            else status.textContent = 'Enter a domain only, without a path, query or credentials.';
        }, { signal });
        panel.addEventListener('toggle', () => {
            if (!validOwner() || !panel.open) return;
            try { render(read()); } catch { status.textContent = 'Saved sites unavailable.'; }
        }, { signal });
        signal.addEventListener('abort', () => { panel.hidden = true; list.replaceChildren(); input.value = ''; }, {once:true});
        panel.hidden = false;
        const actions = document.createElement('div');
        actions.hidden = true;
        actions.innerHTML = '<p>Transfer up to 20 HTTPS sites. Only domain and port are kept. Paths, sign-ins and page state stay behind.</p><button type="button" data-collect>Save open sites</button> <button type="button" data-open-sites>Open saved sites in Portal</button>';
        panel.append(actions);
        let pending;
        function reset() {
            clearTimeout(pending?.timer);
            pending = null;
            actions.hidden = true;
        }
        actions.onclick = event => {
            const frame = activeFrame();
            if (!frame || !validOwner() || pending || !event.target.matches('button')) return;
            const collect = event.target.hasAttribute('data-collect');
            const requestId = 'tabs-' + crypto.randomUUID();
            const payload = {source:'portfolios-browser-host',workspace:owner,requestId,type:collect?'tabs-export':'tabs-import'};
            if (!collect) {
                try { payload.origins = read(); } catch { status.textContent = 'Saved sites unavailable.'; return; }
                if (!payload.origins.length) { status.textContent = 'Save a site first.'; return; }
            }
            pending = {requestId,collect,timer:setTimeout(()=>{
                pending=null;
                status.textContent='Portal did not respond. Try again.';
            },8000)};
            frame.postMessage(payload,location.origin);
        };
        signal.addEventListener('abort',reset,{once:true});
        return {
            reset,
            ready(data) { actions.hidden = !Array.isArray(data.capabilities) || !data.capabilities.includes('tab-origins-v1'); },
            result(data) {
                if (!pending || pending.requestId !== data.requestId || data.workspace !== owner) return;
                const {collect,timer}=pending;
                clearTimeout(timer);
                pending=null;
                if (data.error) { status.textContent='Portal could not complete the transfer.'; return; }
                if (!collect) {
                    status.textContent=Number.isInteger(data.opened) ? 'New tabs opened: '+data.opened : 'Transfer failed.';
                    return;
                }
                try {
                    if (!Array.isArray(data.origins) || data.origins.length>20 || data.origins.some(x=>!x || origin(x)!==x)) throw Error();
                    const existing=read();
                    const sites=[...new Set([...existing,...data.origins])];
                    if (sites.length>20) { status.textContent='Remove saved sites to make room. No changes made.'; return; }
                    if (sites.length===existing.length) { status.textContent='No new HTTPS sites.'; return; }
                    if (!window.Storage.local.set(key,JSON.stringify(sites))) throw Error();
                    render(sites);
                    status.textContent='Sites added: '+(sites.length-existing.length);
                    void window.savePreferencesToFilesystem?.();
                } catch { status.textContent='Could not save open sites.'; }
            }
        };
    }
    function mount(root, options = {}) {
        const owner = profile(), aborter = new AbortController(), signal = aborter.signal;
        const find = selector => root.querySelector(selector);
        const stored = remembered(owner);
        let selected = providers.some(p => p.id === stored && !p.url) ? stored : 'browserjs', status = null, lease = null, timer = null, busy = false, disposed = false, generation = 0, monitoring = false, lastMonitor = 0;
        const address = find('[data-web-address]'), remember = find('[data-web-remember]');
        remember.checked = stored === selected;
        address.value = home;
        const addonBanner = find('[data-web-addon-banner]');
        const dismissedKey = 'bl4ut0_relay_addon_dismissed';
        async function checkAddonStatus() {
            if (!addonBanner) return;
            if (sessionStorage.getItem(dismissedKey) === '1') {
                addonBanner.classList.add('is-hidden');
                return;
            }
            const relay = window.PortfoliOSNativeRelay || (window.parent && window.parent.PortfoliOSNativeRelay);
            let hasHost = false;
            if (relay) {
                try {
                    hasHost = Boolean(await Promise.race([
                        relay.isAvailable(),
                        new Promise(r => setTimeout(() => r(false), 2000))
                    ]));
                } catch (_) { hasHost = false; }
            }
            if (hasHost) {
                addonBanner.classList.add('is-hidden');
            } else {
                addonBanner.classList.remove('is-hidden');
            }
        }
        find('[data-web-addon-dismiss]')?.addEventListener('click', () => {
            sessionStorage.setItem(dismissedKey, '1');
            addonBanner?.classList.add('is-hidden');
        });
        void checkAddonStatus();
        let relayFrame = null, relayTimer = null, activeProvider = null, connection = readConnection(owner);
        const message = text => { if (!disposed) find('[data-web-message]').textContent = text || ''; };
        const validOwner = () => !disposed && profile() === owner;
        const transfer = mountSavedSites(find('[data-saved-sites]'), owner, validOwner, signal, () => activeProvider === 'browserjs' && relayFrame?.contentWindow);
        function saveChoice() {
            try {
                if (providers.find(p => p.id === selected)?.url) return;
                if (remember.checked && selected) localStorage.setItem(preferenceKey(owner), selected);
                else localStorage.removeItem(preferenceKey(owner));
                void window.savePreferencesToFilesystem?.();
            } catch { message('Your choice could not be remembered on this device.'); }
        }
        async function api(action, data = {}, keepalive = false) {
            const requestAbort = new AbortController();
            const cancel = () => requestAbort.abort();
            if (signal.aborted && action === 'status') cancel();
            if (action === 'status') signal.addEventListener('abort', cancel, { once: true });
            const deadline = setTimeout(cancel, action === 'status' ? 15000 : 25000);
            let response;
            try { response = await fetch('/apps/browser/hyperbeam.php' + (action === 'status' ? '?action=status' : ''), action === 'status'
                ? { credentials: 'same-origin', cache: 'no-store', signal: requestAbort.signal }
                : { method: 'POST', credentials: 'same-origin', cache: 'no-store', keepalive, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, csrf: status?.csrf, profile: owner, ...data }), signal: requestAbort.signal });
            } finally { clearTimeout(deadline); signal.removeEventListener('abort', cancel); }
            let result;
            try { result = await response.json(); } catch { throw new Error('Remote browsing is unavailable. Choose a free proxy service.'); }
            if (!response.ok) throw new Error(result.message || 'Remote browsing is unavailable.');
            return result;
        }
        function update() {
            if (!validOwner()) return;
            const provider = providers.find(p => p.id === selected);
            root.querySelectorAll('[data-web-provider]').forEach(button => {
                button.setAttribute('aria-pressed', String(button.dataset.webProvider === selected)); button.disabled = busy;
            });
            const launch = find('[data-web-launch]'), start = find('[data-web-start]');
            const embedded = find('[data-web-embedded-start]');
            embedded.hidden = !provider?.embed; embedded.disabled = busy;
            find('[data-web-fresh]').hidden = !provider?.embed || !relayOwners.has(provider.partition || provider.id) || relayOwners.get(provider.partition || provider.id) === owner || !!relayFrame;
            embedded.textContent = selected === 'scramjet' ? 'Open website in Browser' : 'Open browser';
            remember.closest('label').hidden = !!provider?.url;
            find('[data-web-address-form]').hidden = selected === 'browserjs';
            find('[data-web-native]').hidden = !((relayFrame && activeProvider !== 'browserjs') || lease);
            root.classList.toggle('is-embedded', !!relayFrame || !!lease);
            launch.hidden = !provider?.url;
            if (provider?.url) { launch.href = provider.url; launch.textContent = `Continue with ${provider.name} ↗`; }
            start.hidden = selected !== 'hyperbeam'; start.disabled = busy || !status?.available;
            start.textContent = busy ? 'Starting remote browser…' : 'Start remote browser';
            const quota = find('[data-web-quota]'); if (quota) quota.textContent = status?.message || 'Native Relay required outside sandbox limits.';

            address.readOnly = !!lease || busy;
            find('[data-web-address-form] button[type="submit"]').disabled = !!lease || busy;
        }
        async function refreshStatus() {
            status = { available: false, message: 'No hosted relay fallback. Install the Native Relay for networking outside the browser sandbox.' };
            update(); return false;
        }
        function stopRelay() {
            clearTimeout(relayTimer); relayTimer = null;
            transfer?.reset();
            relayFrame?.remove(); relayFrame = null;
            find('[data-web-relay]').hidden = true;
            find('[data-web-recover]').hidden = true;
        }

        function checkPrivateWorkspaceAllowed() {
            if (typeof window.isPrivateUser === 'function' && !window.isPrivateUser()) {
                showChooser();
                message('Web browsing and network bridging are excluded to private workspaces. Please switch to your private profile to browse.');
                window.showDesktopToast?.('Browsing is restricted to private workspaces.');
                return false;
            }
            return true;
        }

        function openRelay() {
            if (busy || !validOwner() || !checkPrivateWorkspaceAllowed()) return;
            const provider = providers.find(p => p.id === selected);
            if (!provider?.embed) return;
            if (!('credentialless' in document.createElement('iframe'))) {
                showChooser(); message('In-window relay browsing currently requires Chrome or Edge with credentialless iframe support.'); update(); return;
            }
            if (relayOwners.has(provider.partition || provider.id) && relayOwners.get(provider.partition || provider.id) !== owner) {
                showChooser(); find('[data-web-fresh]').hidden = false;
                message('Reload PortfoliOS before using this provider with a different profile. This keeps the previous browsing session separate. Reloading may require reconnecting Drive.'); update(); return;
            }
            const target = address.value === 'puter://settings/proxy' ? address.value : normalizeAddress(address.value) || home;
            relayOwners.set(provider.partition || provider.id, owner); stopRelay(); saveChoice();
            const frame = document.createElement('iframe');
            frame.className = 'web-browser-relay-frame'; frame.title = provider.name + ' relay browser';
            frame.credentialless = true; frame.referrerPolicy = 'no-referrer';
            frame.sandbox = 'allow-scripts allow-same-origin allow-forms allow-downloads allow-popups';
            frame.allow = 'autoplay; fullscreen; clipboard-write';
            const url = new URL(provider.embed, location.origin);
            if (provider.id === 'scramjet') url.searchParams.set('goto', target);
            if (provider.id === 'browserjs') {
                url.searchParams.set('workspace', owner);
                if (options.mobile) url.searchParams.set('mobile', '1');
                url.searchParams.set('v', window.PortfolioLoadingManifest?.release || '1');
                if (target !== home) url.searchParams.set('openUrl', target);
            }
            activeProvider = provider.id;
            root.classList.remove('is-settings');
            frame.src = url.href; relayFrame = frame;
            find('[data-web-relay]').replaceChildren(frame);
            find('[data-web-relay]').hidden = false;
            find('[data-web-chooser]').hidden = true; find('[data-web-handoff]').hidden = true; find('[data-web-remote]').hidden = true;
            find('[data-web-fresh]').hidden = true;
            message('Loading ' + provider.name + '…'); update();
            relayTimer = setTimeout(() => { if (relayFrame === frame) { message('The browser is taking longer to load. You can retry or choose a different connection.'); find('[data-web-recover]').hidden = false; } }, 20000);
            frame.addEventListener('load', () => { if (validOwner() && relayFrame === frame) { clearTimeout(relayTimer); message(''); } }, { signal });
        }
        function showChooser(preserve = false) {
            if (!preserve) stopRelay();
            find('[data-web-relay]').hidden = true;
            root.classList.add('is-settings');
            find('[data-web-return]').hidden = !relayFrame;
            find('[data-web-fresh]').hidden = true;
            find('[data-web-chooser]').hidden = false; find('[data-web-handoff]').hidden = true; find('[data-web-remote]').hidden = true;
            if (preserve && relayFrame) find('[data-web-return]').focus({ preventScroll: true });
        }
        function handoff(provider) {
            if (!checkPrivateWorkspaceAllowed()) return;
            saveChoice(); find('[data-web-chooser]').hidden = true; find('[data-web-handoff]').hidden = false;
            find('[data-web-handoff-title]').textContent = `Browse with ${provider.name}`;
            find('[data-web-reopen]').href = provider.url;
            const target = normalizeAddress(address.value);
            find('[data-web-destination]').textContent = target || 'Enter an address above, or on the provider’s page.';
            find('[data-web-copy]').disabled = !target;
            message(`Use ${provider.name} in its own tab to browse through its servers.`);
        }
        async function stop(reason = '') {
            generation++; stopRelay();
            const current = lease; lease = null; clearInterval(timer); timer = null;
            find('[data-web-viewport]').replaceChildren();
            if (current) {
                try { await api('stop', { lease: current.lease }, true); }
                catch { if (!disposed) message('Disconnected locally. The remote session will end at its enforced timeout.'); }
            }
            if (!disposed) { showChooser(); update(); if (reason) message(reason); }
        }
        async function start() {
            message('Hosted browser sessions are disabled. Use the local Native Relay.');
        }

        root.addEventListener('click', event => {
            const choice = event.target.closest('[data-web-provider]');
            if (choice && !busy) { selected = choice.dataset.webProvider; message(''); update(); }
            if (event.target.closest('[data-web-launch], [data-web-reopen]')) {
                const provider = providers.find(p => p.id === selected); if (provider?.url) handoff(provider);
            }
            if (event.target.closest('[data-web-return]')) returnToBrowser();
            if (event.target.closest('[data-web-recover]')) { showChooser(true); void refreshStatus(); }
            if (event.target.closest('[data-web-native]')) {
                void stop().then(() => { selected = 'browserjs'; address.value = 'puter://settings/proxy'; openRelay(); });
            }
            if (event.target.closest('[data-web-embedded-start]')) openRelay();
            if (event.target.closest('[data-web-fresh]')) location.reload();
            if (event.target.closest('[data-web-start]')) void start();
            if (event.target.closest('[data-web-stop]')) void stop('Remote browser ended.');
            if (event.target.closest('[data-web-copy]')) {
                const target = normalizeAddress(address.value);
                if (target && navigator.clipboard) void navigator.clipboard.writeText(target).then(() => message('Address copied. Paste it into the provider’s address field.')).catch(() => message('Select and copy the address shown below.'));
                else message('Select and copy the address shown below.');
            }
            const bookmark = event.target.closest('[data-web-bookmark]'); if (bookmark) navigate(bookmark.dataset.webBookmark);
        }, { signal });
        root.addEventListener('submit', event => {
            if (!event.target.matches('[data-web-address-form]')) return;
            event.preventDefault();
            const target = normalizeAddress(address.value);
            if (!target) { message('Enter a valid HTTP or HTTPS website address.'); return; }
            address.value = target;
            if (providers.find(p => p.id === selected)?.embed) openRelay();
            else if (selected === 'hyperbeam') void start();
            else { const provider = providers.find(p => p.id === selected); if (provider) handoff(provider); else { showChooser(); message('Choose a browsing service to continue.'); } }
        }, { signal });
        remember.addEventListener('change', saveChoice, { signal });
        function returnToBrowser() {
            if (!relayFrame) return;
            selected = activeProvider; root.classList.remove('is-settings');
            find('[data-web-chooser]').hidden = true; find('[data-web-handoff]').hidden = true;
            find('[data-web-relay]').hidden = false; message(''); update(); relayFrame.focus();
        }
        root.addEventListener('keydown', event => {
            if (event.key === 'Escape' && root.classList.contains('is-settings') && relayFrame) { event.preventDefault(); returnToBrowser(); }
        }, { signal });
        window.addEventListener('message', event => {
            if (!validOwner()) return;
            if (event.origin === location.origin && event.source === relayFrame?.contentWindow && activeProvider === 'browserjs' && event.data?.source === 'portfolios-browser') {
                const data = event.data;
                if (data.type === 'tabs-result') return transfer?.result(data);
                if (data.type === 'ready') transfer?.ready(data);
                if (!['ready', 'configure', 'options'].includes(data.type) || typeof data.requestId !== 'string') return;
                let error = null;
                if (data.type === 'configure') {
                    const value = data.config;
                    const endpoint = value?.mode === 'custom' ? normalizeProxyEndpoint(value.endpoint) : '';
                    if (!['relay','custom'].includes(value?.mode) || (value.mode === 'custom' && !endpoint)) error = 'Automatic relay discovery is disabled. Choose Native Relay or your own secure Wisp endpoint.';
                    else {
                        connection = { mode: value.mode, endpoint: value.mode === 'custom' ? endpoint : '', remember: value.remember === true };
                        try {
                            if (connection.remember) localStorage.setItem(connectionKey(owner), JSON.stringify({ mode: connection.mode, endpoint }));
                            else localStorage.removeItem(connectionKey(owner));
                            void window.savePreferencesToFilesystem?.();
                        } catch { error = 'The connection could not be remembered on this device.'; }
                    }
                }
                relayFrame.contentWindow.postMessage({ source: 'portfolios-browser-host', requestId: data.requestId, config: connection, error }, location.origin);
                if (data.type === 'options') { showChooser(true); void refreshStatus(); update(); }
                return;
            }
            const frame = find('.web-browser-remote-frame');
            if (event.origin !== location.origin || event.source !== frame?.contentWindow || event.data?.source !== 'portfolios-remote') return;
            if (event.data.type === 'ended') void stop('Remote session ended. Choose a service to continue.');
            if (event.data.type === 'error') void stop('The remote connection failed. Choose a service to continue.');
        }, { signal });
        window.addEventListener('pagehide', () => { void stop(); }, { signal });
        document.addEventListener('visibilitychange', () => { if (document.hidden && (lease || busy)) void stop('Remote browsing ended while the page was in the background.'); }, { signal });
        function navigate(value) {
            if (!checkPrivateWorkspaceAllowed()) return;
            if (lease) { message('Use the remote browser’s address bar, or end its session before choosing another destination.'); return; }
            const target = normalizeAddress(value); if (!target) return;
            const chosen = bookmarks.find(b => normalizeAddress(b.url) === target);
            if (chosen && profile() === owner && window.isPrivateUser?.(owner)) {
                window.Storage.local.set(bookmarkKey, chosen.id);
                renderBookmarks(chosen.id);
            }
            address.value = target;
            if (selected === 'browserjs') { openRelay(); return; }
            showChooser();
            update(); address.focus({ preventScroll: true });
        }
        // Only catalog IDs travel. Never persist arbitrary addresses or reconnect a remote session.
        const bookmarkKey = "bl4ut0_" + owner + "_LastBrowserBookmark";
        const bookmarks = (window.browserBookmarks || []).filter(b => normalizeAddress(b.url) && (!window.isVisibleForCurrentUser || window.isVisibleForCurrentUser(b.systemId)));
        function renderBookmarks(last) {
            find('[data-web-bookmarks]').innerHTML = bookmarks.map(b =>
                `<button type="button" data-web-bookmark="${esc(b.url)}">${b.id === last ? 'Resume: ' : ''}${esc(b.label)}</button>`
            ).join('');
        }
        renderBookmarks(window.isPrivateUser?.(owner) ? window.Storage.local.get(bookmarkKey) : null);
        const controller = {
            navigate, stop, openSettings: () => { showChooser(true); update(); void refreshStatus(); }, refreshStatus: () => selected === 'hyperbeam' ? refreshStatus() : Promise.resolve(), pause: reason => (lease || busy) ? stop(reason) : Promise.resolve(), get disposed() { return disposed; },
            snapshot: () => ({ address: normalizeAddress(address.value) || '', provider: selected }),
            restore: saved => {
                const previousAddress = address.value;
                if (saved?.address) address.value = normalizeAddress(saved.address) || home;
                if (providers.some(p => p.id === saved?.provider && !p.url) && saved.provider !== selected) {
                    selected = saved.provider; showChooser();
                    if (providers.find(p => p.id === selected)?.embed) openRelay();
                } else if (selected === 'scramjet' && address.value !== previousAddress) openRelay();
                update();
            },
            back: () => { if (relayFrame) return false; if (!lease && !find('[data-web-chooser]').hidden) return false; void stop(); return true; },
            destroy: async () => { disposed = true; controllers.delete(controller); aborter.abort(); await stop(); }, owner, root, mobile: !!options.mobile
        };
        controllers.add(controller); update();
        if (providers.find(p => p.id === selected)?.embed) openRelay();
        else void refreshStatus();
        return controller;
    }
    window.EventBus?.on('view:changed', view => { for (const controller of controllers) if (view !== (controller.mobile ? 'mobile' : 'desktop')) void controller.pause('Remote browsing ended when changing experiences.'); });
    window.EventBus?.on('user:changed', () => { for (const controller of [...controllers]) void controller.destroy(); });
    window.BrowserWorkspace = { render, mount, normalizeAddress, providers, preferenceKey, connectionKey, normalizeProxyEndpoint, openSettings: () => { for (const controller of controllers) if (!controller.disposed && controller.root.getClientRects().length) { controller.openSettings(); return; } } };
})();
