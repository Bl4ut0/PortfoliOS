/**
 * PortfoliOS: Google Drive Cloud Sync (GDriveSync)
 * Handles OAuth2 login, file sync manifest, and bi-directional file synchronization.
 */
async function safeJson(response, fallback = {}) {
    if (!response) return fallback;
    try {
        if (typeof response.json === 'function') {
            const data = await response.json();
            return data ?? fallback;
        }
    } catch {
        return fallback;
    }
    return fallback;
}

window.GDriveSync = {
    token: null,
    tokenUserId: null,
    accountSessions: {},
    tokenExpiresAt: 0,
    parentFolderId: null,
    rootFolderId: null,
    scopeFolderIds: {},
    googleProfile: null,
    defaultClientId: "271385155591-4g949illm5c7ke55rf9aupcko53iju53.apps.googleusercontent.com",
    productionOrigin: "https://os.bl4ut0.dev",
    rootFolderName: "PortfoliOS",
    scopes: "openid email profile https://www.googleapis.com/auth/drive.file",
    authFileName: "google-drive.json",
    gsiLoadPromise: null,
    pendingReconnectReason: null,
    pendingSyncTimer: null,
    authInProgress: false,

    getAuthRecordPath(userId = this.getCurrentSyncScope().userId) {
        return `/home/${userId}/.auth/${this.authFileName}`;
    },

    async readAuthRecord() {
        if (!window.SystemFS) return null;
        const record = await window.SystemFS.readFile(this.getAuthRecordPath());
        if (!record?.data) return null;
        const text = window.readFilesystemRecordText
            ? await window.readFilesystemRecordText(record)
            : (record.data instanceof Blob ? await record.data.text() : String(record.data));
        try {
            const parsed = JSON.parse(text);
            return parsed && typeof parsed === "object" ? parsed : null;
        } catch (error) {
            console.warn("PortfoliOS: Cloud auth record could not be parsed.", error);
            return null;
        }
    },

    async persistAuthRecord() {
        if (!window.SystemFS) return;
        const scope = this.getCurrentSyncScope();
        const authDir = `/home/${scope.userId}/.auth`;
        const record = {
            provider: "google-drive",
            requiresReconnect: true,
            sessionMode: "memory-only",
            reason: "Cloud Sync uses a memory-only access token. Sign in again to resume syncing.",
            clientId: this.defaultClientId,
            profile: this.googleProfile || this.getSavedGoogleProfile(),
            scopeId: scope.id,
            updatedAt: Date.now()
        };
        const json = JSON.stringify(record, null, 2);
        await window.SystemFS.ensureDirectory(authDir, {
            silent: true,
            metadata: { sync: false, kind: "auth-directory" }
        });
        await window.SystemFS.writeFile(
            this.getAuthRecordPath(scope.userId),
            this.authFileName,
            authDir,
            json,
            json.length,
            "application/json",
            false,
            { silent: true, metadata: { sync: false, kind: "oauth-session" } }
        );
    },

    async persistReconnectRecord(reason) {
        if (!window.SystemFS) return;
        const scope = this.getCurrentSyncScope();
        const authDir = `/home/${scope.userId}/.auth`;
        const record = {
            provider: "google-drive",
            requiresReconnect: true,
            reason,
            clientId: this.defaultClientId,
            profile: this.googleProfile || this.getSavedGoogleProfile(),
            scopeId: scope.id,
            updatedAt: Date.now()
        };
        const json = JSON.stringify(record, null, 2);
        await window.SystemFS.ensureDirectory(authDir, {
            silent: true,
            metadata: { sync: false, kind: "auth-directory" }
        });
        await window.SystemFS.writeFile(
            this.getAuthRecordPath(scope.userId),
            this.authFileName,
            authDir,
            json,
            json.length,
            "application/json",
            false,
            { silent: true, metadata: { sync: false, kind: "oauth-session" } }
        );
    },

    emitAuthChanged(status, detail = {}) {
        if (window.EventBus) {
            window.EventBus.emit("gdrive:auth-changed", {
                status,
                profile: this.googleProfile,
                expiresAt: this.tokenExpiresAt,
                ...detail
            });
        }
    },

    clearBrowserSession() {
        this.token = null;
        this.tokenUserId = null;
        this.tokenExpiresAt = 0;
        this.parentFolderId = null;
        this.rootFolderId = null;
        this.scopeFolderIds = {};
        if (window.Storage) {
            window.Storage.local.remove("bl4ut0_gdrive_token");
            window.Storage.local.remove("bl4ut0_gdrive_token_expiry");
        }
        if (window.state) window.state.gdriveConnected = false;
    },

    async restoreSession({ promptOnInvalid = true } = {}) {
        const restoringUserId = window.state?.currentUserId;
        let record = null;
        try {
            record = await this.readAuthRecord();
        } catch (error) {
            console.warn("PortfoliOS: SystemFS cloud session lookup failed.", error);
        }

        if (window.state?.currentUserId !== restoringUserId) return { status: "superseded" };
        if (this.getToken()) return { status: "restored" };

        // Remove the previous browser-persistent token. A raw bearer token must
        // never survive the browser session in localStorage or SystemFS.
        const legacyToken = window.Storage?.local.get("bl4ut0_gdrive_token");
        this.clearBrowserSession();
        if (legacyToken) {
            this.googleProfile = record?.profile || this.getSavedGoogleProfile();
            await this.persistReconnectRecord("For your protection, Cloud Sync now uses a memory-only session. Sign in again to continue.");
            record = await this.readAuthRecord();
        }

        if (record?.requiresReconnect || record?.sessionMode === "memory-only") {
            this.googleProfile = record.profile || this.getSavedGoogleProfile();
            this.pendingReconnectReason = record.reason || "Google Drive needs you to sign in again.";
            this.emitAuthChanged("invalid", { reason: record.reason });
            if (promptOnInvalid) this.showReconnectPrompt(this.pendingReconnectReason);
            return { status: "invalid" };
        }

        this.emitAuthChanged("disconnected");
        return { status: "disconnected" };
    },

    async validateSession({ promptOnInvalid = true } = {}) {
        const token = this.getToken();
        if (!token) return { valid: false, reason: "missing" };
        try {
            await this.fetchGoogleProfile();
            await this.persistAuthRecord();
            this.emitAuthChanged("connected");
            return { valid: true, profile: this.googleProfile };
        } catch (error) {
            const message = String(error?.message || error);
            const invalid = /\b(401|403)\b/.test(message);
            if (!invalid) {
                this.emitAuthChanged("offline", { reason: message });
                return { valid: null, reason: "network" };
            }
            await this.invalidateSession("Google Drive rejected the saved session.");
            if (promptOnInvalid) this.showReconnectPrompt("Google Drive needs you to sign in again.");
            return { valid: false, reason: "invalid" };
        }
    },

    async invalidateSession(reason = "Google Drive needs you to sign in again.") {
        if (this.pendingSyncTimer !== null) {
            window.clearTimeout(this.pendingSyncTimer);
            this.pendingSyncTimer = null;
        }
        this.dirtyLivePaths = new Set();
        const profile = this.googleProfile || this.getSavedGoogleProfile();
        this.clearBrowserSession();
        this.googleProfile = profile;
        this.pendingReconnectReason = reason;
        await this.persistReconnectRecord(reason);
        this.emitAuthChanged("invalid", { reason });
    },

    closeReconnectPrompt() {
        document.getElementById("gdrive-reconnect-prompt")?.remove();
    },

    canPresentReconnectPrompt() {
        if (this.getToken()) return false;
        const userId = window.state?.currentUserId;
        if (!(userId === "private" || /^private_[a-zA-Z0-9_-]+$/.test(userId || ""))) return false;
        if (document.getElementById("session-chooser")) return false;
        const view = window.state?.view || document.body?.dataset?.view;
        const bootScreen = document.getElementById("boot-screen");
        const experienceChosen = window.state?.systemStarted === true || bootScreen?.classList.contains("hidden") === true;
        return experienceChosen && ["desktop", "mobile"].includes(view);
    },

    presentPendingReconnectPrompt() {
        if (!this.pendingReconnectReason || !this.canPresentReconnectPrompt()) return false;
        return this.showReconnectPrompt(this.pendingReconnectReason);
    },

    showReconnectPrompt(reason = "Your saved Google Drive session is no longer valid.") {
        if (this.getToken()) {
            this.closeReconnectPrompt();
            return false;
        }
        this.pendingReconnectReason = reason;
        if (!this.canPresentReconnectPrompt()) return false;
        if (document.getElementById("gdrive-reconnect-prompt")) return false;
        const profile = this.googleProfile || this.getSavedGoogleProfile();
        const account = profile?.email || profile?.name || "your Google account";
        const prompt = document.createElement("aside");
        prompt.id = "gdrive-reconnect-prompt";
        prompt.className = "gdrive-reconnect-prompt";
        prompt.setAttribute("role", "dialog");
        prompt.setAttribute("aria-modal", "true");
        prompt.setAttribute("aria-labelledby", "gdrive-reconnect-title");
        prompt.innerHTML = `
            <div class="gdrive-reconnect-icon"><i class="fa-brands fa-google-drive"></i></div>
            <div class="gdrive-reconnect-copy">
                <span>Cloud Sync paused</span>
                <h2 id="gdrive-reconnect-title">Sign in again to keep progress synced</h2>
                <p>${window.escapeHtml ? window.escapeHtml(reason) : reason}</p>
                <small>Reconnect ${window.escapeHtml ? window.escapeHtml(account) : account} to resume syncing your SystemFS files and saved progress.</small>
                <small class="gdrive-reconnect-error" data-gdrive-reconnect-error hidden></small>
            </div>
            <div class="gdrive-reconnect-actions">
                <button type="button" data-gdrive-reconnect-later>Not now</button>
                <button type="button" class="primary" data-gdrive-reconnect-now>
                    <i class="fa-brands fa-google"></i> Sign in again
                </button>
            </div>
        `;
        prompt.addEventListener("click", async (event) => {
            if (event.target.closest("[data-gdrive-reconnect-later]")) {
                this.pendingReconnectReason = null;
                this.closeReconnectPrompt();
                return;
            }
            const reconnect = event.target.closest("[data-gdrive-reconnect-now]");
            if (!reconnect) return;
            const errorMessage = prompt.querySelector("[data-gdrive-reconnect-error]");
            errorMessage.hidden = true;
            reconnect.disabled = true;
            reconnect.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Connecting...';
            try {
                const clientId = this.defaultClientId;
                await this.loadGsiLibrary();
                await this.login(clientId);
                this.pendingReconnectReason = null;
                this.closeReconnectPrompt();
                window.showDesktopToast?.("Google Drive reconnected. Syncing progress...");
                window.triggerGDriveSync?.();
            } catch (error) {
                reconnect.disabled = false;
                reconnect.innerHTML = '<i class="fa-brands fa-google"></i> Sign in again';
                const message = error?.message || "Google Drive sign-in was not completed.";
                errorMessage.textContent = message;
                errorMessage.hidden = false;
                window.showDesktopToast?.(message);
            }
        });
        document.body.appendChild(prompt);
        this.loadGsiLibrary().catch((error) => {
            const errorMessage = prompt.querySelector("[data-gdrive-reconnect-error]");
            if (!errorMessage) return;
            errorMessage.textContent = error?.message || "Google sign-in could not be prepared.";
            errorMessage.hidden = false;
        });
    },

    getOAuthStatus() {
        const origin = window.location?.origin || this.productionOrigin;
        return {
            origin,
            productionOrigin: this.productionOrigin,
            returnMode: "Google Identity Services token callback",
            usesRedirectUri: false,
            folder: this.getCurrentFolderLabel()
        };
    },

    sanitizeFolderName(value, fallback = "Profile") {
        return String(value || fallback)
            .replace(/[\\/:*?"<>|]/g, "-")
            .replace(/[\u0000-\u001f]/g, "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 80) || fallback;
    },

    slugify(value, fallback = "profile") {
        return String(value || fallback)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 48) || fallback;
    },

    escapeDriveQueryValue(value) {
        return String(value || "")
            .replace(/\\/g, "\\\\")
            .replace(/'/g, "\\'");
    },

    getCurrentSyncScope() {
        const userId = window.state?.currentUserId || "bl4ut0";
        if (window.isPrivateUser ? window.isPrivateUser(userId) : userId === "private") {
            const profile = window.getSavedPrivateProfile ? window.getSavedPrivateProfile() : null;
            const displayName = this.sanitizeFolderName(profile?.name || profile?.email || "Private User", "Private User");
            const slug = this.slugify(displayName, "private-user");
            return {
                id: profile?.sub ? `google-${profile.sub}` : `private-${slug}`,
                userId,
                label: displayName,
                folderName: profile?.sub ? `Private - ${profile.sub}` : `Private - ${displayName}`
            };
        }

        return {
            id: "owner-bl4ut0",
            userId: "bl4ut0",
            label: "Bl4ut0",
            folderName: "Owner - Bl4ut0"
        };
    },

    getCurrentFolderLabel() {
        const scope = this.getCurrentSyncScope();
        return `${this.rootFolderName}/${scope.folderName}`;
    },

    getSavedGoogleProfile() {
        if (window.isPrivateUser?.()) return window.getSavedPrivateProfile?.() || null;
        try {
            const raw = window.Storage
                ? window.Storage.local.get("bl4ut0_gdrive_profile")
                : window.localStorage.getItem("bl4ut0_gdrive_profile");
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            return parsed && (parsed.name || parsed.email || parsed.picture) ? parsed : null;
        } catch (error) {
            return null;
        }
    },

    async fetchGoogleProfile() {
        const token = this.getToken();
        if (!token) return null;

        if (window.CloudAuth && typeof window.CloudAuth.get === "function" && window.CloudAuth.get("google")) {
            const profile = await window.CloudAuth.get("google").fetchProfile(token);
            this.googleProfile = {
                name: profile.name || "",
                email: profile.email || "",
                picture: profile.picture || "",
                sub: profile.sub || profile.id || ""
            };
            if (window.Storage) {
                window.Storage.local.set("bl4ut0_gdrive_profile", JSON.stringify(this.googleProfile));
            } else {
                window.localStorage.setItem("bl4ut0_gdrive_profile", JSON.stringify(this.googleProfile));
            }
            this.emitAuthChanged("profile-updated");
            return this.googleProfile;
        }

        const response = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
            headers: { "Authorization": `Bearer ${token}` }
        });
        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Failed to load Google profile: ${response.status} - ${errText}`);
        }
        const profile = await safeJson(response, {});
        this.googleProfile = {
            name: profile.name || "",
            email: profile.email || "",
            picture: profile.picture || "",
            sub: profile.sub || ""
        };
        if (window.Storage) {
            window.Storage.local.set("bl4ut0_gdrive_profile", JSON.stringify(this.googleProfile));
        } else {
            window.localStorage.setItem("bl4ut0_gdrive_profile", JSON.stringify(this.googleProfile));
        }
        this.emitAuthChanged("profile-updated");
        return this.googleProfile;
    },

    async getGoogleProfile() {
        if (this.googleProfile) return this.googleProfile;
        const saved = this.getSavedGoogleProfile();
        if (saved) {
            this.googleProfile = saved;
            return saved;
        }
        try {
            return await this.fetchGoogleProfile();
        } catch (error) {
            console.warn("PortfoliOS: Google profile lookup failed.", error);
            return null;
        }
    },

    getScopedStorageKey(base, scope = this.getCurrentSyncScope()) {
        return `bl4ut0_${base}_${scope.id}`;
    },

    clearScopedSyncState(scopePrefix = "") {
        const matchesScope = (scopeId) => !scopePrefix || scopeId === scopePrefix || scopeId.startsWith(`${scopePrefix}-`);
        Object.keys(this.scopeFolderIds || {}).forEach((scopeId) => {
            if (matchesScope(scopeId)) delete this.scopeFolderIds[scopeId];
        });

        const shouldRemoveKey = (key) => {
            if (!key) return false;
            if (!scopePrefix) {
                return key === "bl4ut0_sync_manifest"
                    || key === "bl4ut0_last_sync_time"
                    || key.startsWith("bl4ut0_sync_manifest_")
                    || key.startsWith("bl4ut0_last_sync_time_");
            }
            return key.startsWith(`bl4ut0_sync_manifest_${scopePrefix}`)
                || key.startsWith(`bl4ut0_last_sync_time_${scopePrefix}`);
        };

        [window.localStorage, window.sessionStorage].forEach((storage) => {
            try {
                const keys = [];
                for (let i = 0; i < storage.length; i += 1) {
                    const key = storage.key(i);
                    if (shouldRemoveKey(key)) keys.push(key);
                }
                keys.forEach((key) => storage.removeItem(key));
            } catch (error) {}
        });
    },

    async findFolderByName(token, name, parentId = "") {
        const parentClause = parentId ? ` and '${parentId}' in parents` : "";
        const params = new URLSearchParams({
            q: `name='${this.escapeDriveQueryValue(name)}' and mimeType='application/vnd.google-apps.folder' and trashed=false${parentClause}`,
            fields: "files(id,name)"
        });
        const response = await fetch(`https://www.googleapis.com/drive/v3/files?${params}`, {
            headers: { "Authorization": `Bearer ${token}` }
        });
        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Failed to search Drive folder: ${response.status} - ${errText}`);
        }
        const result = await safeJson(response, {});
        return result.files && result.files.length > 0 ? result.files[0] : null;
    },

    async createDriveFolder(token, name, parentId = "") {
        const metadata = {
            name,
            mimeType: "application/vnd.google-apps.folder"
        };
        if (parentId) metadata.parents = [parentId];

        const response = await (window.PrivateSessions?.drive.bind(window.PrivateSessions) || fetch)("https://www.googleapis.com/drive/v3/files", {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${token}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(metadata)
        });
        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Failed to create Drive folder: ${response.status} - ${errText}`);
        }
        return await safeJson(response, {});
    },
    
    async getOrCreateParentFolder(token) {
        if (this.rootFolderId) return this.rootFolderId;

        const existing = await this.findFolderByName(token, this.rootFolderName);
        if (existing) {
            this.rootFolderId = existing.id;
            this.parentFolderId = existing.id;
            return this.rootFolderId;
        }

        const created = await this.createDriveFolder(token, this.rootFolderName);
        this.rootFolderId = created.id;
        this.parentFolderId = created.id;
        return this.rootFolderId;
    },

    async getOrCreateSyncFolder(token) {
        const scope = this.getCurrentSyncScope();
        if (this.scopeFolderIds[scope.id]) return this.scopeFolderIds[scope.id];

        const rootFolderId = await this.getOrCreateParentFolder(token);
        const existing = await this.findFolderByName(token, scope.folderName, rootFolderId);
        if (existing) {
            this.scopeFolderIds[scope.id] = existing.id;
            return existing.id;
        }

        const created = await this.createDriveFolder(token, scope.folderName, rootFolderId);
        this.scopeFolderIds[scope.id] = created.id;
        return created.id;
    },
    
    loadGsiLibrary() {
        if (window.crossOriginIsolated) return Promise.resolve();
        if (window.google?.accounts?.oauth2?.initTokenClient) return Promise.resolve();
        if (this.gsiLoadPromise) return this.gsiLoadPromise;
        this.gsiLoadPromise = new Promise((resolve, reject) => {
            const existing = document.getElementById("google-gsi-client");
            if (existing) {
                existing.addEventListener("load", () => resolve(), { once: true });
                existing.addEventListener("error", () => reject(new Error("Failed to load Google Identity Services library.")), { once: true });
                return;
            }
            const script = document.createElement("script");
            script.id = "google-gsi-client";
            script.src = "https://accounts.google.com/gsi/client";
            script.onload = () => resolve();
            script.onerror = () => reject(new Error("Failed to load Google Identity Services library."));
            document.head.appendChild(script);
        }).catch((error) => {
            this.gsiLoadPromise = null;
            throw error;
        });
        return this.gsiLoadPromise;
    },

    getLoginError(error) {
        const type = error?.type || error?.error;
        if (type === "popup_failed_to_open") {
            return new Error("Google sign-in was blocked. Allow popups for this site, then try again.");
        }
        if (type === "popup_closed") {
            return new Error("Google sign-in was closed before it finished. Please try again.");
        }
        const detail = error?.error_description || error?.message;
        return new Error(detail || "Google sign-in could not be completed. Please try again.");
    },
    
    async acceptLoginResponse(response, clientId, { expectedSub = null } = {}) {
        this.authInProgress = true;
        try {
        if (!response?.access_token) throw new Error("Google did not return an access token.");
        await window.PrivateSessions?.release({allowOffline:true});
        this.rememberLiveSession();
        this.clearBrowserSession();
        this.token = response.access_token;
        this.tokenExpiresAt = Date.now() + (Number(response.expires_in || 3600) * 1000);
        if (window.state) {
            window.state.gdriveConnected = true;
        }
        // Never activate a workspace from stale cached identity.
        this.googleProfile = null;
        const profile = await this.fetchGoogleProfile();
        if (!profile?.sub || !profile?.email) throw new Error("Google did not return an account identity.");
        if (expectedSub && profile.sub !== expectedSub) throw new Error("Choose the Google account matching this saved profile, or use Sign in with another account.");
        await window.activateGooglePrivateProfile?.(profile);
        this.tokenUserId = window.state?.currentUserId || "private";
        this.rememberLiveSession();
        this.pendingReconnectReason = null;
        await this.persistAuthRecord();
        this.closeReconnectPrompt();
        this.emitAuthChanged("connected");

        return this.token;
        } finally { this.authInProgress = false; }
    },

    loginThroughBroker(clientId, { timeoutMs = 90_000, selectAccount = false, expectedSub = null } = {}) {
        return new Promise((resolve, reject) => {
            if (!clientId) return reject(new Error("Google Client ID is required."));
            if (this.syncInProgress || this.profileSwitchInProgress) return reject(new Error("Wait for the current Drive backup to finish before switching accounts."));
            if (!window.BroadcastChannel || !window.crypto?.randomUUID) return reject(new Error("This browser cannot open an isolated Google sign-in. Use a current browser."));
            const nonce = window.crypto.randomUUID();
            const channel = new window.BroadcastChannel("portfolios-google-" + nonce);
            let settled = false;
            let accepting = false;
            const timeout = window.setTimeout(() => finish(reject, new Error("Google sign-in timed out. Close the sign-in window and try again.")), timeoutMs);
            const finish = (handler, value) => {
                if (settled) return;
                settled = true;
                window.clearTimeout(timeout);
                try { channel.close(); } catch (_) {}
                handler(value);
            };
            channel.onmessage = async event => {
                const message = event.data;
                if (settled || accepting || message?.nonce !== nonce || message.type !== "google-auth-result") return;
                if (message.error) {
                    finish(reject, this.getLoginError(message.error));
                    return;
                }
                if (message.response?.access_token) {
                    accepting = true;
                    try {
                        await this.acceptLoginResponse(message.response, clientId, { expectedSub });
                        finish(resolve, this.token);
                    } catch (error) {
                        this.clearBrowserSession();
                        finish(reject, error);
                    }
                }
            };
            const currentTheme = window.state?.themeId || (window.Storage ? window.Storage.local.get("bl4ut0_last_theme") : "dark") || "dark";
            const currentPrimary = window.state?.themePrimary || (window.Storage ? window.Storage.local.get("bl4ut0_last_theme_primary") : "") || "";
            const currentAccent = window.state?.themeAccent || (window.Storage ? window.Storage.local.get("bl4ut0_last_theme_accent") : "") || "";
            const params = new URLSearchParams({
                nonce,
                clientId,
                scope: this.scopes,
                prompt: selectAccount ? "select_account" : "",
                hint: selectAccount ? "" : (this.getSavedGoogleProfile()?.email || ""),
                auto: "1",
                theme: currentTheme,
                ...(currentPrimary ? { primary: currentPrimary } : {}),
                ...(currentAccent ? { accent: currentAccent } : {})
            });
            const popup = window.open("/auth/google.php#" + params, "portfolios-google-signin", "popup,width=520,height=650");
            if (!popup) finish(reject, new Error("Google sign-in was blocked. Allow popups for this site, then try again."));
        });
    },

    login(clientId, { timeoutMs = 60_000, selectAccount = false, expectedSub = null } = {}) {
        if (window.crossOriginIsolated) return this.loginThroughBroker(clientId, { timeoutMs, selectAccount, expectedSub });
        return new Promise((resolve, reject) => {
            if (this.syncInProgress || this.profileSwitchInProgress) return reject(new Error("Wait for the current Drive backup to finish before switching accounts."));
            if (!clientId) return reject(new Error("Google Client ID is required."));
            if (!window.google?.accounts?.oauth2?.initTokenClient) {
                return reject(new Error("Google sign-in is not ready. Check your connection and try again."));
            }

            let settled = false;
            let accepting = false;
            let timeoutId = null;
            const finish = (handler, value) => {
                if (settled) return;
                settled = true;
                if (timeoutId !== null) window.clearTimeout(timeoutId);
                handler(value);
            };
            const fail = (error) => {
                if (settled || accepting) return;
                finish(reject, this.getLoginError(error));
            };

            try {
                const client = window.google.accounts.oauth2.initTokenClient({
                    client_id: clientId,
                    scope: this.scopes,
                    include_granted_scopes: true,
                    callback: async (response) => {
                        if (settled || accepting) return;
                        if (response?.error) {
                            fail(response);
                            return;
                        }
                        if (response?.access_token) {
                            accepting = true;
                            try {
                                await this.acceptLoginResponse(response, clientId, { expectedSub });
                                finish(resolve, this.token);
                            } catch (error) {
                                const profile = this.googleProfile;
                                this.clearBrowserSession();
                                this.googleProfile = profile;
                                finish(reject, new Error(`Google signed in, but the session could not be saved: ${error?.message || error}`));
                            }
                        }
                    },
                    error_callback: (error) => {
                        if (settled || accepting) return;
                        if (error?.type === "popup_closed") {
                            const graceMs = Math.min(500, Math.max(10, Math.floor((Number(timeoutMs) || 60_000) / 4)));
                            window.setTimeout(() => {
                                if (!settled && !accepting) fail(error);
                            }, graceMs);
                            return;
                        }
                        fail(error);
                    }
                });
                timeoutId = window.setTimeout(() => {
                    fail(new Error("Google sign-in timed out. Close any open sign-in window and try again."));
                }, Math.max(1, Number(timeoutMs) || 60_000));
                client.requestAccessToken({ prompt: selectAccount ? "select_account" : "", hint: selectAccount ? "" : (this.getSavedGoogleProfile()?.email || "") });
            } catch (error) {
                fail(error);
            }
        });
    },
    
    scheduleAutomaticSync(event = null) {
        const userId = window.state?.currentUserId;
        if (!window.state?.sessionChosen || !window.state?.workspaceStarted) return;
        if (this.profileSwitchInProgress || !window.isPrivateUser?.(userId) || !this.getToken() || (window.PrivateSessions?.required() && !window.PrivateSessions.owned)) return;
        if (event?.path) {
            this.dirtyLivePaths = this.dirtyLivePaths || new Set();
            this.dirtyLivePaths.add(event.path);
        }
        if (this.pendingSyncTimer !== null) window.clearTimeout(this.pendingSyncTimer);
        // Fast responsive live sync: 350ms debounce keeps Drive continuously up to date as files are edited
        this.pendingSyncTimer = window.setTimeout(async () => {
            this.pendingSyncTimer = null;
            const currentUserId = window.state?.currentUserId;
            if (!window.state?.sessionChosen || !window.state?.workspaceStarted) return;
            if (this.profileSwitchInProgress || currentUserId !== userId || !this.getToken() || (window.PrivateSessions?.required() && !window.PrivateSessions.owned)) return;
            if (this.syncInProgress || this.authInProgress) {
                // An active sync is already in flight. Queued dirtyLivePaths will be processed when it finishes.
                return;
            }
            const paths = this.dirtyLivePaths && this.dirtyLivePaths.size ? Array.from(this.dirtyLivePaths) : null;
            this.dirtyLivePaths = new Set();
            try {
                await window.triggerGDriveSync?.({ silent: true, live: true, paths });
            } catch (err) {
                console.warn("Live sync error:", err);
            }
        }, 350);
    },

    rememberLiveSession() {
        const isPrivate = window.isPrivateUser ? window.isPrivateUser(this.tokenUserId) : (this.tokenUserId && this.tokenUserId !== "bl4ut0");
        if (!isPrivate) return;
        if (this.token && this.tokenUserId && Date.now() < this.tokenExpiresAt) {
            this.accountSessions[this.tokenUserId] = { token: this.token, expiresAt: this.tokenExpiresAt, profile: this.googleProfile };
        }
    },

    getToken() {
        if (this.token && this.tokenExpiresAt && Date.now() < this.tokenExpiresAt) {
            if (window.state) window.state.gdriveConnected = true;
            return this.token;
        }
        if (window.state) {
            window.state.gdriveConnected = false;
        }
        return null;
    },
    
    async logout() {
        if(window.PrivateSessions?.required() && window.PrivateSessions.owned){await window.PrivateSessions.flushLocal();await window.PrivateSessions.release({allowOffline:true});}
        delete this.accountSessions[window.state?.currentUserId];
        const authPath = this.getAuthRecordPath();
        const scopeId = this.getCurrentSyncScope().id;
        const token = this.token;
        this.clearBrowserSession();
        this.googleProfile = null;
        if (window.Storage) {
            window.Storage.local.remove("bl4ut0_gdrive_profile");
        }
        try {
            if (window.SystemFS) await window.SystemFS.deleteFile(authPath, { silent: true });
        } catch (error) {}
        if (token) {
            try {
                fetch("https://oauth2.googleapis.com/revoke", {
                    method: "POST",
                    headers: { "Content-Type": "application/x-www-form-urlencoded" },
                    body: "token=" + encodeURIComponent(token)
                }).catch(() => {});
            } catch (error) {}
        }
        try {
            window.google?.accounts?.oauth2?.revoke?.(token, () => {});
        } catch (error) {}
        this.clearScopedSyncState(scopeId);
        this.closeReconnectPrompt();
        this.emitAuthChanged("disconnected");
        if(window.PrivateSessions?.required() && window.state?.sessionChosen)window.PrivateSessions.lock("Google was disconnected. Local files are retained; reconnect to reopen this private workspace.");
    },
    
    async fetchRemoteFiles() {
        const token = this.getToken();
        if (!token) throw new Error("Not authenticated with Google Drive");
        const syncFolderId = await this.getOrCreateSyncFolder(token);
        const files = [];
        let pageToken = null;
        do {
            const params = new URLSearchParams({
                q: `'${syncFolderId}' in parents and trashed=false`,
                fields: "nextPageToken,files(id,name,mimeType,modifiedTime,version,appProperties,size)",
                pageSize: "1000"
            });
            if (pageToken) params.set("pageToken", pageToken);
            const url = `https://www.googleapis.com/drive/v3/files?${params}`;
            const response = await fetch(url, {
                headers: { "Authorization": `Bearer ${token}` }
            });
            if (!response.ok) {
                const errText = await response.text();
                throw new Error(`Google Drive API error: ${response.status} - ${errText}`);
            }
            const result = await safeJson(response, {});
            if (result.files) files.push(...result.files);
            pageToken = result.nextPageToken || null;
        } while (pageToken);

        return files.filter(f => f.appProperties && f.appProperties.path).map(f => {
            let path = f.appProperties.path;
            path = window.SystemFS?.normalizePath
                ? window.SystemFS.normalizePath(path)
                : (path.startsWith("/") ? path : "/" + path);
            f.appProperties.path = path;
            return f;
        });
    },
    
    async downloadFile(fileId) {
        const token = this.getToken();
        if (!token) throw new Error("Not authenticated");
        const url = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;
        const response = await fetch(url, {
            headers: { "Authorization": `Bearer ${token}` }
        });
        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Download failed: ${response.status} - ${errText}`);
        }
        return await response.blob();
    },
    
    async uploadFile(path, name, mimeType, data, fileHash = "") {
        const token = this.getToken();
        if (!token) throw new Error("Not authenticated");
 
        const syncFolderId = await this.getOrCreateSyncFolder(token);
        const scope = this.getCurrentSyncScope();

        const metadata = {
            name: name,
            mimeType: mimeType,
            parents: [syncFolderId],
            appProperties: { path: path, scope: scope.id, hash: fileHash || "" }
        };

        const boundary = "foo_bar_baz_boundary";
        const delimiter = `\r\n--${boundary}\r\n`;
        const closeDelimiter = `\r\n--${boundary}--\r\n`;

        let contentBlob = data;
        if (!(contentBlob instanceof Blob)) {
            contentBlob = new Blob([contentBlob || ""], { type: mimeType });
        }

        if(window.PrivateSessions?.required() && contentBlob.size>4*1024*1024)return window.PrivateSessions.upload(metadata,contentBlob);

        const metadataBlob = new Blob([
            delimiter +
            'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
            JSON.stringify(metadata) +
            delimiter +
            `Content-Type: ${mimeType}\r\n\r\n`
        ], { type: "text/plain" });

        const endBlob = new Blob([closeDelimiter], { type: "text/plain" });
        const bodyBlob = new Blob([metadataBlob, contentBlob, endBlob], { type: `multipart/related; boundary=${boundary}` });

        const url = "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart" + (window.PrivateSessions?.required() ? "&fields=id,version" : "");
        const response = await (window.PrivateSessions?.drive.bind(window.PrivateSessions) || fetch)(url, {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${token}`,
                "Content-Type": `multipart/related; boundary=${boundary}`
            },
            body: bodyBlob
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Upload failed: ${response.status} - ${errText}`);
        }
        return await safeJson(response, {});
    },
    
    async createRemoteFolder(path, name) {
        const token = this.getToken();
        if (!token) throw new Error("Not authenticated");
 
        const syncFolderId = await this.getOrCreateSyncFolder(token);
        const scope = this.getCurrentSyncScope();

        const metadata = {
            name: name,
            mimeType: "application/vnd.google-apps.folder",
            parents: [syncFolderId],
            appProperties: { path: path, scope: scope.id }
        };

        const url = "https://www.googleapis.com/drive/v3/files";
        const response = await (window.PrivateSessions?.drive.bind(window.PrivateSessions) || fetch)(url, {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${token}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(metadata)
        });

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Folder creation failed: ${response.status} - ${errText}`);
        }
        return await safeJson(response, {});
    },
    
    async updateFile(fileId, mimeType, data, path = "", fileHash = "") {
        const token = this.getToken();
        if (!token) throw new Error("Not authenticated");

        let contentBlob = data;
        if (!(contentBlob instanceof Blob)) {
            contentBlob = new Blob([contentBlob || ""], { type: mimeType });
        }

        if(window.PrivateSessions?.required() && contentBlob.size>4*1024*1024)return window.PrivateSessions.upload({ appProperties: { ...(path?{path}:{}) , ...(fileHash?{hash:fileHash}:{}) } },contentBlob,fileId);

        const url = `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media` + (window.PrivateSessions?.required() ? "&fields=id,version" : "");
        const request = {
            method: "PATCH",
            headers: {
                "Authorization": `Bearer ${token}`,
                "Content-Type": mimeType
            },
            body: contentBlob
        };
        // Replacing file contents is safe to retry. Creation requests are excluded
        // because an uncertain POST can create duplicates.
        const maxRetries = 3;
        let response;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            let retryReason;
            try {
                response = await (window.PrivateSessions?.drive.bind(window.PrivateSessions) || fetch)(url, request);
                if (response.ok || ![429, 500, 502, 503, 504].includes(response.status) || attempt === maxRetries) break;
                retryReason = 'HTTP ' + response.status;
                await response.text().catch(() => {});
            } catch (error) {
                if (error.name !== 'TypeError' || attempt === maxRetries) throw error;
                retryReason = 'a network error';
            }
            const delay = (2 ** attempt) * 1000 + Math.floor(Math.random() * 1000);
            console.warn('PortfoliOS: Drive file update returned ' + retryReason + '; retry ' + (attempt + 1) + '/' + maxRetries + ' in ' + delay + 'ms.');
            await new Promise(resolve => window.setTimeout(resolve, delay));
        }

        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Update failed: ${response.status} - ${errText}`);
        }
        return await safeJson(response, {});
    },
    
    async deleteFile(fileId) {
        const token = this.getToken();
        if (!token) throw new Error("Not authenticated");

        const url = `https://www.googleapis.com/drive/v3/files/${fileId}`;
        const response = await (window.PrivateSessions?.drive.bind(window.PrivateSessions) || fetch)(url, {
            method: "DELETE",
            headers: { "Authorization": `Bearer ${token}` }
        });

        if (!response.ok && response.status !== 404) {
            const errText = await response.text();
            throw new Error(`Delete failed: ${response.status} - ${errText}`);
        }
    },
    
    async sync(onProgress, { allowProfileSwitch = false, ...options } = {}) {
        if (!window.isPrivateUser?.(window.state?.currentUserId)) {
            throw new Error("Cloud Sync is reserved for private workspaces. The public portfolio profile does not sync to Google Drive.");
        }
        if (this.profileSwitchInProgress && !allowProfileSwitch) throw new Error("A profile switch is in progress. Try backup again afterward.");
        if (this.authInProgress) throw new Error("Google sign-in is still completing.");
        if (this.syncInProgress) throw new Error("A Drive backup is already running.");
        this.syncInProgress = true;
        const syncOwner=window.state.currentUserId;
        const coordinate=window.WorkspaceSessions ? operation=>window.WorkspaceSessions.withLock('drive',syncOwner,operation,{ifAvailable:true}) : operation=>operation();
        try {
        return await coordinate(async () => {
        if (!window.SecurityKernel?.importFile || !window.SecurityKernel?.scanExisting) {
            throw new Error("Security Center is unavailable; Cloud Sync is blocked to protect your files.");
        }
        await window.PrivateSessions?.assert();
        if (window.PrivateSessions?.required()) return window.WorkspaceRecovery.sync(this, onProgress, { allowProfileSwitch, ...options });
        const scope = this.getCurrentSyncScope();
        const remoteFiles = await this.fetchRemoteFiles();
        const localFiles = await window.SystemFS.getAllFiles();

        const remoteMap = new Map();
        remoteFiles.forEach(f => remoteMap.set(f.appProperties.path, f));

        const localMap = new Map();
        localFiles.forEach(f => localMap.set(f.path, f));

        const allPaths = new Set([...remoteMap.keys(), ...localMap.keys()]);
        const isPathSyncable = (p) => {
            const local = localMap.get(p);
            if (local?.metadata?.sync === false) return false;
            // Allow client-side AES-256-GCM encrypted Zero-Knowledge Vault envelope to sync across devices
            if (p === "/documents/vault.enc" || p === "/vault.enc") return true;
            if (["/apps", "/ROMs", "/etc"].some(root => p === root || p.startsWith(`${root}/`))) return false;
            const parts = p.split("/");
            if (parts.some(part => part.startsWith("."))) return false;
            if (p === "/home" || p.startsWith("/home/")) {
                const homeRoot = `/home/${scope.userId}`;
                return p === homeRoot || p.startsWith(`${homeRoot}/`);
            }
            return true;
        };
        const sortedPaths = Array.from(allPaths)
            .filter(isPathSyncable)
            .sort();
        let processed = 0;
        const total = sortedPaths.length;

        const manifestKey = this.getScopedStorageKey("sync_manifest", scope);
        const lastSyncKey = this.getScopedStorageKey("last_sync_time", scope);
        const sigKey = this.getScopedStorageKey("sync_signatures", scope);
        const manifestStr = window.Storage ? window.Storage.local.get(manifestKey) : null;
        const lastSyncTime = window.Storage ? window.Storage.local.get(lastSyncKey) : null;
        const sigStr = window.Storage ? window.Storage.local.get(sigKey) : null;
        const isFirstSync = !manifestStr || !lastSyncTime;
        let manifest = new Set();
        try { if (manifestStr && manifestStr.trim()) manifest = new Set(JSON.parse(manifestStr)); } catch {}
        let syncSignatures = {};
        try { if (sigStr && sigStr.trim()) syncSignatures = JSON.parse(sigStr); } catch {}

        const getParentPath = (p) => {
            const parts = p.split("/");
            parts.pop();
            return parts.join("/") || "/";
        };

        // Freshly generated Desktop defaults must not replace a saved cloud desktop.
        const desktopLayoutPath = '/Desktop/desktop-layout.json';
        const restoreDesktop = isFirstSync && remoteMap.has(desktopLayoutPath) && localMap.get(desktopLayoutPath)?.metadata?.kind === 'desktop-layout-default';
        const failedPaths = [], acknowledgedPaths = new Set();
        for (const path of sortedPaths) {
            let local = isFirstSync && path === `/home/${scope.userId}/settings.json` && remoteMap.has(path) ? null : localMap.get(path);
            const remote = remoteMap.get(path);

            if (onProgress) onProgress(processed, total, path);

            try {
                if (restoreDesktop && (path === desktopLayoutPath || (path.startsWith('/Desktop/') && local?.metadata?.kind === 'desktop-default-shortcut'))) {
                    if (!remote && local?.metadata?.kind === 'desktop-default-shortcut') {
                        await window.SystemFS.deleteFile(path);
                        processed++;
                        continue;
                    }
                    local = null;
                }
                if (local && !remote) {
                    let shortcut = path.startsWith('/Desktop/') ? await window.resolveDesktopShortcut?.(local) : null;
                    // Native Mobile backups share these files without loading Desktop.
                    if(!shortcut && path.startsWith('/Desktop/') && path.endsWith('.portfolios-link.json') && local.size<=4096) {
                        try {const value=JSON.parse(await window.readFilesystemRecordText(local));if(value.type==='portfolios-app-shortcut' && window.appById?.(value.appId))shortcut=value;}catch{}
                    }
                    const retainedWorkspaceFile = path === '/Desktop/desktop-layout.json' || path === `/home/${scope.userId}/settings.json` || shortcut && window.isAppInstalled?.(shortcut.appId);
                    // Absence alone is not a safe deletion signal for a folder
                    // containing newly installed files, or an active app shortcut.
                    if (isFirstSync || !manifest.has(path) || local.isDirectory || retainedWorkspaceFile) {
                        if (local.isDirectory) {
                            await this.createRemoteFolder(path, local.name);
                        } else {
                            const checked = await window.SecurityKernel.scanExisting(local, "cloud-upload");
                            if (checked.status !== "accepted") {
                                throw new Error(`Cloud upload blocked for ${path}.`);
                            } else {
                                await this.uploadFile(path, checked.record.name, checked.record.type, checked.record.data);
                            }
                        }
                    } else {
                        if (local.isDirectory) {
                            await window.SystemFS.deleteFileRecursive(path);
                        } else {
                            await window.SystemFS.deleteFile(path);
                        }
                    }
                } else if (remote && !local) {
                    if (isFirstSync || !manifest.has(path)) {
                        if (remote.mimeType === "application/vnd.google-apps.folder") {
                            await window.SystemFS.writeFile(path, remote.name, getParentPath(path), null, 0, "directory", true);
                        } else {
                            const fileBlob = await this.downloadFile(remote.id);
                            await window.SecurityKernel.importFile({
                                path, name: remote.name, parent: getParentPath(path), data: fileBlob,
                                size: fileBlob.size, type: remote.mimeType, source: "cloud-download", options: { lastModified: new Date(remote.modifiedTime).getTime() }
                            });
                        }
                    } else {
                        await this.deleteFile(remote.id);
                    }
                } else if (local && remote) {
                    if (!local.isDirectory) {
                        const localTime = local.lastModified;
                        const remoteTime = new Date(remote.modifiedTime).getTime();
                        const localHash = local.metadata?.security?.hash || "";
                        const remoteHash = remote.appProperties?.hash || "";

                        // If confirmation hashes match, file content is already identical:
                        if (localHash && remoteHash && localHash === remoteHash) {
                            acknowledgedPaths.add(path);
                            processed++;
                            continue;
                        }

                        // Has the local file changed since last sync?
                        const prevSig = syncSignatures[path];
                        const localChanged = !prevSig || prevSig.hash !== localHash || prevSig.size !== local.size;
                        const remoteChanged = !prevSig || prevSig.remoteVersion !== remote.version;

                        if (localChanged && (!remoteChanged || localTime >= remoteTime)) {
                            const checked = await window.SecurityKernel.scanExisting(local, "cloud-upload");
                            if (checked.status !== "accepted") throw new Error(`Cloud upload blocked for ${path}.`);
                            const hash = checked.scan?.hash || localHash;
                            await this.updateFile(remote.id, checked.record.type, checked.record.data, path, hash);
                            syncSignatures[path] = { hash, size: local.size, mtime: localTime, remoteId: remote.id, remoteVersion: remote.version };
                        } else if (remoteChanged && (!localChanged || remoteTime > localTime)) {
                            const fileBlob = await this.downloadFile(remote.id);
                            const imported = await window.SecurityKernel.importFile({
                                path, name: remote.name, parent: getParentPath(path), data: fileBlob,
                                size: fileBlob.size, type: remote.mimeType, source: "cloud-download",
                                options: { lastModified: remoteTime }
                            });
                            const hash = imported.scan?.hash || remoteHash;
                            syncSignatures[path] = { hash, size: fileBlob.size, mtime: remoteTime, remoteId: remote.id, remoteVersion: remote.version };
                        }
                    }
                }
                acknowledgedPaths.add(path);
            } catch (err) {
                failedPaths.push(path);
                console.error(`Failed to sync ${path}:`, err);
                if (/\b(401|403)\b/.test(String(err?.message || err))) throw err;
            }

            processed++;
        }

        if (failedPaths.length) throw new Error(`Backup incomplete: ${failedPaths.length} file(s) failed. Retry to finish syncing.`);
        const finalLocalFiles = await window.SystemFS.getAllFiles();
        // Files created after the initial snapshot were never transferred.
        // Do not acknowledge them: a later backup would mistake their absence
        // in Drive for a remote deletion and remove the local installation.
        const finalPaths = finalLocalFiles.map(f => f.path).filter(path => acknowledgedPaths.has(path) && isPathSyncable(path));
        
        if (window.Storage) {
            window.Storage.local.set(manifestKey, JSON.stringify(finalPaths));
            window.Storage.local.set(lastSyncKey, String(Date.now()));
            window.Storage.local.set(sigKey, JSON.stringify(syncSignatures));
        }

        if (onProgress) onProgress(total, total, "Complete");
        
        if (window.EventBus) {
            window.EventBus.emit("fs:changed", { action: "sync", paths: finalPaths });
        }
        });
        } finally {
            this.syncInProgress = false;
            if (this.dirtyLivePaths && this.dirtyLivePaths.size > 0 && this.getToken() && window.state?.sessionChosen && (!window.PrivateSessions?.required() || window.PrivateSessions.owned)) {
                this.scheduleAutomaticSync();
            }
        }
    }
};

if (window.EventBus) {
    window.EventBus.on("user:changed", async (user = {}) => {
        window.clearTimeout(window.GDriveSync.pendingSyncTimer);
        window.GDriveSync.pendingSyncTimer = null;
        if (user.preserveGoogleSession && window.GDriveSync.getToken()) return;
        window.GDriveSync.rememberLiveSession();
        window.GDriveSync.closeReconnectPrompt();
        window.GDriveSync.clearBrowserSession();
        if (user.id === "bl4ut0") {
            window.GDriveSync.pendingReconnectReason = null;
            window.GDriveSync.googleProfile = null;
            return;
        }
        const cached = window.GDriveSync.accountSessions[user.id];
        window.GDriveSync.googleProfile = window.getSavedPrivateProfile?.(user.id) || null;
        if (cached && Date.now() < cached.expiresAt) {
            window.GDriveSync.token = cached.token;
            window.GDriveSync.tokenExpiresAt = cached.expiresAt;
            window.GDriveSync.tokenUserId = user.id;
            window.GDriveSync.googleProfile = cached.profile;
            window.GDriveSync.pendingReconnectReason = null;
            window.GDriveSync.emitAuthChanged("connected");
            return;
        }
        const restored = await window.GDriveSync.restoreSession({ promptOnInvalid: true });
        if (restored.status === "restored") {
            const result = await window.GDriveSync.validateSession({ promptOnInvalid: true });
            if (result.valid) window.triggerGDriveSync?.({ silent: true });
        }
    });
}

if (window.EventBus) {
    window.EventBus.on("view:changed", (view) => {
        const targetView = view === "cli" ? "desktop" : view;
        if (targetView === "quick") {
            window.GDriveSync.closeReconnectPrompt();
            return;
        }
        // Experience selection finishes immediately after switchView returns.
        // Deferring one task lets the boot selector mark the system as started.
        window.setTimeout(() => window.GDriveSync.presentPendingReconnectPrompt(), 0);
    });
}

document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || window.GDriveSync.getToken()) return;
    window.GDriveSync.restoreSession({ promptOnInvalid: false }).then((restored) => {
        if (restored.status === "restored") {
            window.GDriveSync.validateSession({ promptOnInvalid: true });
        }
    });
});

if (window.EventBus) {
    window.EventBus.on("fs:changed", event => {
        if (event?.action !== "sync") window.GDriveSync.scheduleAutomaticSync(event);
    });
    window.EventBus.on("preferences:saved", () => window.GDriveSync.scheduleAutomaticSync());
}
