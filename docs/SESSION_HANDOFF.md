# Private session handoff and recovery

Build 2026.10.11.16 adds one active Google workspace per account across Desktop and Mobile. This replaces concurrent Google workspace editing with a controlled handoff; local-only fixture profiles and the disposable public profile do not use this service.

## Entry and handoff

Google identity is verified server-side through the Google userinfo endpoint. A remembered profile name is never the authority. The server atomically persists an account lease under a stable filesystem lock. The active session renews every 15 seconds; ownership expires after 180 seconds without a successful renewal. An expired owner still requires an explicitly warned force takeover, because silence does not establish that its work was saved.

A second session requests **Save other session & take over** and waits. The owner locks interaction, flushes supported Desktop editor lifecycle hooks and strict Mobile pause/save hooks, closes tasks, saves preferences, completes Drive reconciliation, then releases ownership to the waiting session. Failed saves, installs in progress, scanner errors and failed backups block normal handoff. Retry remains available. An unsynced switch to public cannot release ownership to a waiting takeover.

The destination reconciles its retained local state and the latest cloud checkpoint before mounting the workspace. Failure leaves sign-in gated, including repeated attempts. Same-tab reload retains a non-credential session identifier; a lifetime browser Web Lock prevents a duplicated tab from reusing that identifier. Google bearer credentials remain memory-only and must be reconnected after reload.

Force takeover is a separate action with a warning. It cannot save an unreachable device. The old session loses cloud write authority, locks when it next checks ownership, and attempts supported local saves. When that device next signs in and acquires ownership, its retained changes are snapshotted before reconciliation. Inactive devices do not automatically upload recovery payloads.

## Serialized cloud writes

`core/private-session.php` holds the account lock while forwarding a permitted Drive mutation. Session identifier and generation must match before every mutation; a queued old-generation request is rejected. This covers workspace writes, snapshot creation, folders, updates, deletes and final upload chunks. Reads stay client-to-Google. The gateway forwards only constrained Google Drive file URLs, never arbitrary hosts, and rejects other origins.

Uploads stream through PHP. Files over 4 MiB use resumable uploads with 4 MiB chunks; each chunk checks ownership independently. The current recovery policy limits individual files to 256 MiB. A partial upload or uncertain network outcome is not success and cannot release a graceful handoff. Atomic server locking cannot cancel an upstream Google operation that continues after a transport timeout; reconciliation and retained snapshots remain necessary.

## Merge rules

The canonical hidden Drive checkpoint `/.portfolios-sync-state.json` records confirmed content hashes, explicit deletion tombstones and Drive versions. Each browser retains its own last confirmed baseline separately from preferences. Matching Drive versions avoid downloading unchanged contents; matching local file revisions avoid rehashing unchanged data.

- Equal content needs no file transfer.
- One-sided edits transfer automatically.
- Divergent documents preserve the local version in a recovery snapshot and `/Recovered Sessions/<snapshot>/...`; the current cloud version becomes the normal workspace file. No text or binary document merge is invented.
- Preferences merge independently by key against their baseline. Independent app install choices survive. Same-key conflicts keep the current cloud value and retain the old settings file for review. New live edits arriving during reconciliation are retained locally for the next pass, with guards against stale snapshot import and queued-save overwrite; explicit null resets remain values.
- SystemFS records deletion intent in the same IndexedDB transaction as deletion. Only an intent matching the locally confirmed file revision can delete an unchanged remote file. Missing local storage without that proof restores the cloud copy instead of deleting it.
- Edit-versus-delete conflicts preserve the edited version. A cloud tombstone removes an unchanged stale copy; changed stale content is preserved separately. Deliberate recreation after a confirmed tombstone can upload normally.
- Expected-record and expected-absence checks protect imports/deletes from local writes that occur during scanning or downloading.

Checkpoints and successful timestamps advance only after the merge completes. New files created outside that pass remain pending for a later pass. Interrupted operations retry against the last confirmed baseline. Folder presence is preserved conservatively; folder deletion and stable-identity atomic moves are not delivered by this framework.

## Recovery history

Before reconciliation changes files, the owner uploads an immutable delta under its private Drive folder's **Recovery Sessions** folder. It contains changed approved files, hashes, explicit deletion records, inferred move candidates and the base checkpoint. The manifest uploads last; folders without a manifest are incomplete snapshots. A delta is a recovery record, not a standalone full-system image. Prior snapshots are never pruned automatically.

**Settings → Accounts → Session recovery** (Desktop) or the shared account controls in Mobile lists local conflict copies and can load the newest 50 Drive snapshots on demand. Snapshot file contents must match their manifest hashes and pass SecurityKernel inspection. Restoring opens the existing SystemFS **Save As** dialog; it never applies recorded deletions or overwrites the active workspace implicitly.

## Host requirements and limits

Use PHP 8.1+ with cURL, outbound HTTPS to Google and a writable private directory outside the served site. `PORTFOLIOS_SESSION_DIR` may select that directory. The default is a private sibling of the document root, namespaced by installation path. Keep this persistent directory across releases/restarts; do not publish it or copy lease files into Git. The implementation assumes one PHP deployment or servers sharing this directory with reliable filesystem locking. Independent replicas with separate disks are not supported.

The server stores account hashes, session metadata and brief verified identity caches; it never stores Google bearer tokens or document contents. The identity cache uses irreversible token hashes and expires after 30 seconds, so token revocation may take up to that interval to be observed. Server state uses atomic replacement under a separate stable account lock.

Online verification is required to open or continue a Google workspace. Network/authentication failure locks interaction and retains local data; public entry remains available. This deliberately changes the earlier Google-profile offline continuation behavior. Public switching keeps private data. Offline local-only switching closes the private workspace without claiming that its server lease was released; a different device still requires the warned force action. An online waiting handoff cannot be released without a completed sync.

All devices must reload the new release: already-running older code writes directly to Drive and cannot be fenced retroactively. External Drive editors do not participate in the lease. Recovery cannot preserve edits never uploaded from an unreachable/lost device. Only SystemFS and integrated app save hooks are covered; engine-native IndexedDB databases, unsaved unsupported app internals and ROM caches are not certified. Desktop grid displacement and file/folder drag bugs are separate issues.

Duplicate cloud path records fail safely for manual review rather than choosing an arbitrary copy. Snapshot retention/pruning, persistent resumable retry queues, automatic conflict UI comparisons, folder deletion review and full engine-save coverage remain future work.

## Verification

- `npm test`: existing app, Google session, SecurityKernel and new pure merge contracts.
- `php scripts/check-session-lease.php`: actual server state machine, exclusive claims, handoff, generations, expiry, force and cancellation.
- `node scripts/check-session-gateway.js`: actual PHP binary streaming transport and HTTP coordinator, same-origin enforcement, independent verified accounts, required-save handoff, stale-write fencing and rejected upstream targets. A synthetic identity cache is seeded only in the local test server; production has no test-auth bypass.
- `node scripts/check-private-handoff-browser.js`: independent Chrome storage contexts, real Desktop/Mobile entry and SystemFS, retry gates, reload/duplicate-tab identities, confirmed handoff, failed-save retry, forced takeover, retained offline edits, native recovery Save As, missing-storage safety, explicit tombstones and bounded large uploads. Google and Drive network services are simulated.
- Existing installation retention, same-browser preference, staged loading and context-menu regressions remain relevant.

Browser checks accept `PORTFOLIOS_PLAYWRIGHT`; the PHP gateway check accepts `PORTFOLIOS_PHP` and requires its cURL extension. `PORTFOLIOS_TEST_URL` runs the browser scenario against deployed frontend assets while retaining isolated service fixtures. These checks do not certify a real signed-in Google roundtrip or every application's internal save engine.

API references: [Google userinfo](https://developers.google.com/identity/openid-connect/openid-connect#obtainuserinfo), [Drive file versions](https://developers.google.com/workspace/drive/api/reference/rest/v3/files), [Drive multipart and resumable uploads](https://developers.google.com/workspace/drive/api/guides/manage-uploads).

## Refresh identity (2026-10-12)

Session IDs persist per tab in sessionStorage. Saved identities wait up to 1.2 seconds for the previous document's Web Lock to clear before being classified as a live duplicate. Concurrent tabs still receive distinct IDs.

The server lets the current identity resume an expired lease, advances its epoch to fence old writes, and preserves any waiting handoff. Different identities retain the confirmed-save takeover requirement. Refresh does not clear session or backup state.

Validated: repeated refreshes, delayed lock release, duplicated sessionStorage, expired same-owner resumption, waiting handoff retention, full Desktop/Mobile handoff and actual PHP gateway regressions. Real-account production reload behavior still needs user verification.

## Automatic editor recovery in 2026.12.30.1

During automatic profile switching the shared GenOffice editor writes a separate Draft-<uuid> file under /documents/Recovery for dirty documents, sheets, slides and Markdown. Open the copy from Files with the matching editor and use Save As to choose its permanent name. The original stays unchanged. Recovery uses the existing editor payload format. It does not convert imported files or restore a running window. Retry attempts can leave multiple copies.

A failed draft write or unsupported dirty mode blocks handoff. An adapter may register a synchronous verifyBeforeClose check during beforeClose. The host reruns that check after all editors finish preparing and skips a duplicate interactive close prompt only for those checked editors. Other apps retain their existing close behavior. Interactive GenOffice close still asks before discarding changes.

The synthetic private handoff test covers GenDocs quota failure, retained window, successful transfer to a clean mobile context and exact draft content. Sheets, slides and Markdown still need individual cross-device reopen tests. The Drive login regression suite now has a completion deadline. New profiles default to dark with no custom accent when they have no scoped theme.

## Desktop editor handoff in 2026.12.30.2

This release supersedes the close sequence above. During automatic handoff, prepareProfileSwitch first asks every open app to save. Editors without a final verifier receive a second automatic check before teardown. Registered synchronous verifiers run after those asynchronous checks. A veto leaves windows open. A blocked desktop owner can choose **Return to editing** after the server confirms the same session and epoch, save or close the affected editor, then choose **Retry workspace handoff**. Forced takeover can still strand work on the old computer.

- GenOffice captures focused spreadsheet cells and formula input. The synthetic Drive handoff test forces a quota failure, returns to editing, retries and reads all four draft formats in a fresh mobile context. This verifies transferred contents, not mobile editor fidelity.
- Loop Studio and PDFCraft recheck the save queue and editor state before close. Code OSS uses a second save-all flush. Run check-editor-handoff.js for late changes and the individual browser suites for actual editors.
- VectorCraft and DesignCraft can only attest to the active document. After editing, save every document and close the editor manually before retrying. check-craft-close-browser.js uses simulated frame messages.
- ROM Player requests a correlated emulator snapshot and waits for the SystemFS write. Failure blocks automatic close. Manual close permits explicit discard. check-handoff-close.js uses the runtime listener with a synthetic emulator. ROM binaries and battery saves are separate from snapshot confirmation.

Remaining coverage includes native Craft projects with linked assets, real game engines, live provider accounts and resuming windows on a fresh Desktop. The server fixture and browser contexts do not establish physical-device parity.

## App continuity in 2026.12.30.3

- Craft checks for new activity and pending writes after flushing. LightCraft waits for queued library imports. Split native Chrome runs covered PSD save/reopen, library restoration, FilmCraft and EffectCraft snapshots and clean VectorCraft and DesignCraft launches. The five-engine run began before the final adapter edits. Separate checks exercised the late veto and immediate LightCraft import. External linked media, SolidCraft and multi-document project fidelity need additional fixtures.
- Automatic handoff checks existing save exports in Quake, Diablo, Duke3D, DOOM and OpenRCT2. Save gameplay in the engine first. A failed export should hold the workspace open. These checks do not transfer live processes, shared engine databases or UT99 state.
- The private CLI restores a valid non-hidden SystemFS working directory under /documents or the current home, falling back to home. No new command or process history is transferred. Linux displays system information. The browser marks a matching catalog bookmark for manual resume. This does not export arbitrary tabs, cookies or URLs.
- Music Mini resumes an available private /music track on play. Previous unscoped selections are ignored. IPTV users must reconnect legacy sessions. A matching source can preselect a channel without autoplay. Plex retains server-side progress and Webamp object URLs are temporary.
- Run scripts/check-workspace-continuity.js in disposable Chrome, and check-game-handoff.js and check-media-handoff.js with Node. Game/media tests use synthetic fixtures. Profile reload and preferences serialization do not certify two physical devices or real cloud accounts.

## Storage coverage and app recovery in 2026.12.30.4

Open Settings > Cloud Sync > Local storage and Drive coverage > Check local files in a private desktop workspace. The read-only scan groups visible SystemFS files by folder. Matched means the local revision matches a nondeleted entry with a hash in the last local Drive checkpoint. Unconfirmed means eligible without a confirmed matching revision. Excluded follows the regular recovery eligibility rules. Counts do not establish current remote availability, separate vault backup, browser database coverage or pending deletion status. No network request or content hashing is needed for this scan.

Webamp stores a private SystemFS path for the last eligible selection from Files or Music Mini. Reopening resolves a fresh local URL without autoplay. A dropped device file, playlist, playback offset or external stream is not carried over.

UT99 restores supported .usa slots into /Save before game startup and exports available slots to /Saved Games/UT99 on close. The aggregate limit is 64 MiB. OpenRCT2 uses restorable names for park saves when file metadata does not travel. The fixture validates payload restoration, not whether a particular game build generates a slot. SolidCraft reports its missing engine and checks common external geometry dependencies. Native CAD save/reopen still requires a compatible runtime.

Run scripts/check-storage-coverage.js, scripts/check-game-restore.js, scripts/check-solidcraft-browser.js and scripts/check-webamp-continuity.js with Node and Playwright. The tests use disposable or synthetic storage. Full browser tab restoration requires a supported tab export and restore protocol in the independent Browser.JS engine.

## App storage and private preferences in 2026.12.30.5

In Desktop Settings > Cloud Sync > Local storage and Drive coverage, choose App storage area. This groups SystemFS records by conventional paths. Shared folders are deliberately unattributed. File counts describe exports, not a guarantee that a project can reopen. Profile preference counts refer to local keys, not individual cloud confirmations. The separate IndexedDB count spans the current site and browser partition across accounts. It excludes SystemFS, reveals no database names and does not inspect engine records. Unsupported browsers report that enumeration is unavailable.

Office now saves up to eight recent file references per private profile. The old global list is ignored because its owner cannot be established. Reopen a document to add it. Webamp checkpoints up to 100 eligible SystemFS paths, selected index and playback offset. At capacity a new selection starts a new queue. Resuming requires Play. The old single-track reference remains a fallback. Device drops, transient URLs and external playlists do not transfer.

Portal connection settings support up to 20 explicitly saved HTTPS origins in private preferences. Open a saved site individually in a native browser tab. Paths, query strings, credentials and fragments are rejected. Browser.JS v1 has no live tab exchange protocol. The engine retains its device-local session.

SolidCraft checks more external references before accepting a single file. A compatible integrated runtime is still required. See apps/solidcraft/README.md. Run check-storage-coverage.js, check-browser-continuity.js, check-webamp-continuity.js and check-solidcraft-browser.js under scripts with Playwright. These use local fixtures. Actual account sync and native CAD reopen remain unverified.
