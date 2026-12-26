/* --- Firebase calendar import/export --- */

Calendar.firebase = (() => {
    const CONFIG_STORAGE_KEY = 'dashboard.firebase.config';
    let CONFIG = null;
    let app = null;
    let auth = null;
    let database = null;

    function validateConfig(config) {
        if (!config || typeof config !== 'object' || Array.isArray(config))
            throw new Error('Firebase config is invalid');
        if (!config.apiKey || !config.databaseURL || !config.projectId)
            throw new Error('Firebase config is incomplete');
        if (Object.values(config).some(value =>
            typeof value === 'string' && value.startsWith('REPLACE_WITH_')
        )) throw new Error('Firebase config is not set');
        return config;
    }

    function readCachedConfig() {
        const cached = localStorage.getItem(CONFIG_STORAGE_KEY);
        return cached ? validateConfig(JSON.parse(cached)) : null;
    }

    function loadLocalConfigFile() {
        return new Promise((resolve, reject) => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = 'application/json,.json';
            input.addEventListener('change', () => {
                const file = input.files && input.files[0];
                if (!file) {
                    reject(new Error('Firebase config selection cancelled'));
                    return;
                }
                const reader = new FileReader();
                reader.onload = () => {
                    try {
                        resolve(validateConfig(JSON.parse(reader.result)));
                    } catch (error) {
                        reject(error instanceof SyntaxError
                            ? new Error('Firebase config is invalid JSON')
                            : error);
                    }
                };
                reader.onerror = () => reject(new Error('Could not read Firebase config'));
                reader.readAsText(file);
            }, { once: true });
            input.click();
        });
    }

    async function initialize(config) {
        if (!window.firebase) throw new Error('Firebase SDK failed to load');
        CONFIG = config;
        if (!app) {
            app = firebase.initializeApp(config);
            auth = firebase.auth();
            database = firebase.database();
            await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);
        }
        return { auth, database };
    }

    async function discardApp() {
        const activeApp = app;
        app = null;
        auth = null;
        database = null;
        CONFIG = null;
        if (activeApp) await activeApp.delete();
    }

    async function ensure() {
        if (!CONFIG) {
            CONFIG = readCachedConfig();
            if (!CONFIG) throw new Error('Connect to Firebase first.');
        }
        return initialize(CONFIG);
    }

    async function connect() {
        const config = await loadLocalConfigFile();
        const email = window.prompt('Firebase email');
        if (!email || !email.trim()) return false;
        const password = window.prompt('Firebase password');
        if (!password) return false;

        if (app) await discardApp();
        const { auth } = await initialize(config);
        await auth.signInWithEmailAndPassword(email.trim(), password);
        try {
            localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
        } catch (error) {
            await auth.signOut();
            await discardApp();
            throw new Error(`Firebase connected, but its config could not be saved: ${error.message}`);
        }
        return true;
    }

    function waitForAuthState(auth) {
        return new Promise((resolve, reject) => {
            let unsubscribe = () => {};
            unsubscribe = auth.onAuthStateChanged(user => {
                unsubscribe();
                resolve(user);
            }, error => {
                unsubscribe();
                reject(error);
            });
        });
    }

    async function restoreConnection() {
        const config = readCachedConfig();
        if (!config) return false;
        const { auth } = await initialize(config);
        return Boolean(await waitForAuthState(auth));
    }

    async function requireUser() {
        const { auth } = await ensure();
        const user = await waitForAuthState(auth);
        if (!user) throw new Error('Firebase is not connected. Click connect first.');
        return user;
    }

    // Reject if a Firebase operation neither succeeds nor fails within 5s.
    // The underlying request is not cancelled; this only stops the UI waiting.
    function withTimeout(promise, ms, label) {
        let timer;
        const timeout = new Promise((resolve, reject) => {
            timer = setTimeout(() => {
                reject(new Error(`${label} timed out after ${ms / 1000}s.`));
            }, ms);
        });
        return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
    }

    async function doExportState() {
        const { database } = await ensure();
        await requireUser();
        // Capture the real last-edit time before the export's own save() bumps it.
        const previous = Calendar.getSyncMeta();
        const state = Calendar.normalizeState(Calendar.getState());
        Calendar.replaceState(state);
        Calendar.save();
        const calendarState = JSON.parse(JSON.stringify(Calendar.getState()));
        const goalsState = Goals.getState();
        const revision = Calendar.getSaveRevision();
        // One timestamp pair for the whole calendar+goals package. "modifiedAt"
        // is when the local data last changed; "savedAt" is when it was pushed.
        const now = Date.now();
        const meta = {
            modifiedAt: Number.isFinite(previous.modifiedAt) ? previous.modifiedAt : now,
            savedAt: now,
        };
        await Promise.all([
            database.ref('calendar').set(calendarState),
            database.ref('goals').set(goalsState),
            database.ref('meta').set(meta),
        ]);
        Calendar.setSyncMeta(meta);
        Calendar.markFirebaseSynced(revision);
    }

    async function doImportState() {
        const { database } = await ensure();
        await requireUser();
        const [calendarSnapshot, goalsSnapshot, metaSnapshot] = await Promise.all([
            database.ref('calendar').once('value'),
            database.ref('goals').once('value'),
            database.ref('meta').once('value'),
        ]);
        const incoming = calendarSnapshot.val();
        if (!incoming || incoming.version !== Calendar.VERSION)
            throw new Error('bad Firebase calendar data');
        const normalized = Calendar.normalizeState(incoming);
        const normalizedGoals = goalsSnapshot.exists()
            ? Goals.normalizeState(goalsSnapshot.val())
            : null;
        Calendar.captureUndo(true);
        Calendar.replaceState(normalized);
        Calendar.save();
        if (normalizedGoals) Goals.replaceState(normalizedGoals);
        const revision = Calendar.getSaveRevision();
        if (normalizedGoals || Goals.isEmpty()) Calendar.markFirebaseSynced(revision);
        // Importing counts as "saved": snapshot the remote modification time so
        // the next startup check sees both sides as in sync.
        const remoteMeta = metaSnapshot.val() || {};
        Calendar.setSyncMeta({
            modifiedAt: Number.isFinite(remoteMeta.modifiedAt) ? remoteMeta.modifiedAt : Date.now(),
            savedAt: Date.now(),
        });
        Calendar.render.render();
        GoalsUI.render();
    }

    function exportState() {
        return withTimeout(doExportState(), 5000, 'Firebase export');
    }

    function importState() {
        return withTimeout(doImportState(), 5000, 'Firebase import');
    }

    function formatStamp(value) {
        if (!Number.isFinite(value)) return 'never';
        try {
            return new Date(value).toLocaleString();
        } catch (error) {
            return 'unknown';
        }
    }

    // Runs once after the cached connection is restored on page load.
    // Compares the combined calendar+goals package against Firebase and asks
    // whether to import newer remote data or export unsaved local changes.
    async function startupCheck() {
        const { database } = await ensure();
        const user = await waitForAuthState(auth);
        if (!user) return;

        const snapshot = await withTimeout(
            database.ref('meta').once('value'),
            5000,
            'Firebase startup check'
        );
        const remote = snapshot.val() || {};
        const local = Calendar.getSyncMeta();

        const localModified = Number.isFinite(local.modifiedAt) ? local.modifiedAt : null;
        const localSaved = Number.isFinite(local.savedAt) ? local.savedAt : null;
        const remoteModified = Number.isFinite(remote.modifiedAt) ? remote.modifiedAt : null;
        const remoteSaved = Number.isFinite(remote.savedAt) ? remote.savedAt : null;

        const remoteBlock =
            `Firebase modified: ${formatStamp(remoteModified)}\n` +
            `Firebase saved:    ${formatStamp(remoteSaved)}`;
        const localBlock =
            `Local modified: ${formatStamp(localModified)}\n` +
            `Local saved:    ${formatStamp(localSaved)}`;

        const remoteNewer = remoteModified !== null
            && (localModified === null || remoteModified > localModified);
        const localUnsaved = Calendar.hasUnsyncedChanges();

        if (remoteNewer) {
            const warning = localUnsaved
                ? '\n\nWarning: this discards unsaved local changes.'
                : '';
            const importNow = window.confirm(
                `${remoteBlock}\n▼\n${localBlock}` +
                `\n\nINCOMING CHANGES. Import?${warning}`
            );
            if (importNow) await importState();
            return;
        }

        if (localUnsaved) {
            const exportNow = window.confirm(
                `${remoteBlock}\n▲\n${localBlock}` +
                `\n\nUNSAVED CHANGES. Export?`
            );
            if (exportNow) await exportState();
        }
    }

    function isConnected() {
        return Boolean(auth && auth.currentUser);
    }

    async function disconnect() {
        if (!auth) {
            const config = readCachedConfig();
            if (!config) throw new Error('Firebase config is unavailable; connect again first.');
            await initialize(config);
        }
        await auth.signOut();
        localStorage.removeItem(CONFIG_STORAGE_KEY);
        await discardApp();
    }

    return { connect, restoreConnection, exportState, importState, startupCheck, isConnected, disconnect };
})();
