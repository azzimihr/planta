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

    async function exportState() {
        const { database } = await ensure();
        await requireUser();
        const state = Calendar.normalizeState(Calendar.getState());
        Calendar.replaceState(state);
        Calendar.save();
        const calendarState = JSON.parse(JSON.stringify(Calendar.getState()));
        const goalsState = Goals.getState();
        const revision = Calendar.getSaveRevision();
        await Promise.all([
            database.ref('calendar').set(calendarState),
            database.ref('goals').set(goalsState),
        ]);
        Calendar.markFirebaseSynced(revision);
    }

    async function importState() {
        const { database } = await ensure();
        await requireUser();
        const [calendarSnapshot, goalsSnapshot] = await Promise.all([
            database.ref('calendar').once('value'),
            database.ref('goals').once('value'),
        ]);
        const incoming = calendarSnapshot.val();
        if (!incoming || incoming.version !== Calendar.VERSION)
            throw new Error('bad Firebase calendar data');
        const normalized = Calendar.normalizeState(incoming);
        const normalizedGoals = goalsSnapshot.exists()
            ? Goals.normalizeState(goalsSnapshot.val())
            : null;
        Calendar.replaceState(normalized);
        Calendar.save();
        if (normalizedGoals) Goals.replaceState(normalizedGoals);
        const revision = Calendar.getSaveRevision();
        if (normalizedGoals || Goals.isEmpty()) Calendar.markFirebaseSynced(revision);
        Calendar.render.render();
        GoalsUI.render();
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

    return { connect, restoreConnection, exportState, importState, disconnect };
})();
