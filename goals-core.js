/* --- Goals board state and persistence --- */

const Goals = (() => {
    const STORAGE_KEY = 'dashboard.goals';
    const VERSION = 1;
    const LISTS = [
        { id: 'material', title: 'Material' },
        { id: 'informational', title: 'Informational' },
        { id: 'personal', title: 'Personal' },
        { id: 'obligations', title: 'Obligations' },
    ];
    const LIST_IDS = new Set(LISTS.map(list => list.id));
    const SECTIONS = new Set(['inProgress', 'planTo']);

    let state = defaultState();
    let idCounter = 0;

    function defaultState() {
        return {
            version: VERSION,
            lists: Object.fromEntries(LISTS.map(({ id }) => [id, {
                inProgress: [],
                planTo: [],
            }])),
            archive: [],
        };
    }

    function createId() {
        idCounter++;
        return `g${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    }

    function normalizeCard(raw) {
        if (typeof raw === 'string') raw = { text: raw };
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        if (typeof raw.text !== 'string' || !raw.text.trim()) return null;
        return {
            id: typeof raw.id === 'string' && raw.id ? raw.id : createId(),
            text: raw.text,
        };
    }

    function normalizeState(input) {
        if (!input || typeof input !== 'object' || input.version !== VERSION)
            throw new Error('bad Firebase goals data');

        const normalized = defaultState();
        const sourceLists = input.lists && typeof input.lists === 'object'
            ? input.lists : {};
        for (const { id } of LISTS) {
            const source = sourceLists[id] && typeof sourceLists[id] === 'object'
                ? sourceLists[id] : {};
            for (const section of SECTIONS) {
                normalized.lists[id][section] = Array.isArray(source[section])
                    ? source[section].map(normalizeCard).filter(Boolean)
                    : [];
            }
        }

        if (Array.isArray(input.archive)) {
            normalized.archive = input.archive.map(item => {
                if (!item || typeof item !== 'object' || !LIST_IDS.has(item.list)) return null;
                const card = normalizeCard(item);
                const archivedAt = typeof item.archivedAt === 'number'
                    ? item.archivedAt : Date.parse(item.archivedAt);
                if (!card || !Number.isFinite(archivedAt)) return null;
                return { ...card, list: item.list, archivedAt };
            }).filter(Boolean);
        }
        return normalized;
    }

    function persist(markUnsynced = true) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch (error) {
            console.warn('[goals] could not save local state', error);
        }
        if (markUnsynced) Calendar.markFirebaseUnsynced();
    }

    function load() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                state = normalizeState(JSON.parse(raw));
                return;
            }
        } catch (error) {
            console.warn('[goals] could not load local state', error);
        }
        state = defaultState();
    }

    function addCard(listId, section, text) {
        if (!LIST_IDS.has(listId) || !SECTIONS.has(section))
            throw new Error('Invalid goals list or section');
        if (typeof text !== 'string' || !text.trim()) return false;
        state.lists[listId][section].push({ id: createId(), text: text.trim() });
        persist();
        return true;
    }

    function moveCard(cardId, fromList, fromSection, toList, toSection) {
        if (!LIST_IDS.has(fromList) || !LIST_IDS.has(toList) ||
            !SECTIONS.has(fromSection) || !SECTIONS.has(toSection)) return false;
        if (fromList === toList && fromSection === toSection) return false;
        const source = state.lists[fromList][fromSection];
        const index = source.findIndex(card => card.id === cardId);
        if (index < 0) return false;
        const [card] = source.splice(index, 1);
        state.lists[toList][toSection].push(card);
        persist();
        return true;
    }

    function archiveCard(cardId, listId, section) {
        if (!LIST_IDS.has(listId) || !SECTIONS.has(section)) return false;
        const cards = state.lists[listId][section];
        const index = cards.findIndex(card => card.id === cardId);
        if (index < 0) return false;
        const [card] = cards.splice(index, 1);
        state.archive.push({ ...card, list: listId, archivedAt: Date.now() });
        persist();
        return true;
    }

    function restoreCard(cardId, listId) {
        if (!LIST_IDS.has(listId)) return false;
        const index = state.archive.findIndex(item =>
            item.id === cardId && item.list === listId
        );
        if (index < 0) return false;
        const [card] = state.archive.splice(index, 1);
        state.lists[listId].planTo.push({ id: card.id, text: card.text });
        persist();
        return true;
    }

    function replaceState(nextState) {
        state = normalizeState(nextState);
        persist(false);
    }

    function isEmpty() {
        return state.archive.length === 0 && LISTS.every(({ id }) =>
            state.lists[id].inProgress.length === 0 &&
            state.lists[id].planTo.length === 0
        );
    }

    return {
        LISTS,
        init: load,
        getState: () => JSON.parse(JSON.stringify(state)),
        normalizeState,
        replaceState,
        addCard,
        moveCard,
        archiveCard,
        restoreCard,
        isEmpty,
    };
})();
