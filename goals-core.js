/* --- Goals board state and persistence --- */

const Goals = (() => {
    const STORAGE_KEY = 'dashboard.goals';
    const VERSION = 5;
    const LISTS = [
        { id: 'material', title: 'Material' },
        { id: 'informational', title: 'Informational' },
        { id: 'personal', title: 'Personal' },
        { id: 'obligations', title: 'Obligations' },
        { id: 'technical', title: 'Technical' },
        { id: 'habit', title: 'Habit' },
        { id: 'small-tasks', title: 'Small tasks' },
        { id: 'recurring-buys', title: 'Recurring buys' },
    ];
    const LIST_IDS = new Set(LISTS.map(list => list.id));
    const LEDGER_LIST_ORDER = [
        'obligations', 'material', 'personal', 'informational',
        'technical', 'habit', 'small-tasks', 'recurring-buys',
    ];
    let state = defaultState();
    let idCounter = 0;

    function defaultState() {
        return {
            version: VERSION,
            lists: Object.fromEntries(LISTS.map(({ id }) => [id, { cards: [] }])),
            ledger: { inProgress: [] },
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

    function getCardListMap(lists = state.lists) {
        const cardListById = new Map();
        for (const { id } of LISTS) {
            for (const card of lists[id].cards) cardListById.set(card.id, id);
        }
        return cardListById;
    }

    function normalizeState(input) {
        if (!input || typeof input !== 'object' || ![1, 2, 3, 4, VERSION].includes(input.version))
            throw new Error('bad Firebase goals data');

        const normalized = defaultState();
        const legacyProgressIds = new Set();
        const sourceLists = input.lists && typeof input.lists === 'object'
            ? input.lists : {};
        for (const { id } of LISTS) {
            const source = sourceLists[id] && typeof sourceLists[id] === 'object'
                ? sourceLists[id] : {};
            if (input.version === 1) {
                const inProgress = Array.isArray(source.inProgress)
                    ? source.inProgress.map(normalizeCard).filter(Boolean) : [];
                const planTo = Array.isArray(source.planTo)
                    ? source.planTo.map(normalizeCard).filter(Boolean) : [];
                normalized.lists[id].cards = [...inProgress, ...planTo];
                for (const card of inProgress) legacyProgressIds.add(card.id);
            } else {
                normalized.lists[id].cards = Array.isArray(source.cards)
                    ? source.cards.map(normalizeCard).filter(Boolean)
                    : [];
            }
        }

        const allCardIds = LISTS.flatMap(({ id }) =>
            normalized.lists[id].cards.map(card => card.id)
        );
        const activeIds = new Set(allCardIds);
        if (input.version === VERSION && input.ledger && typeof input.ledger === 'object') {
            const seenIds = new Set();
            normalized.ledger.inProgress = Array.isArray(input.ledger.inProgress)
                ? input.ledger.inProgress.filter(id => {
                    if (typeof id !== 'string' || !activeIds.has(id) || seenIds.has(id)) return false;
                    seenIds.add(id);
                    return true;
                })
                : [];
        } else if (input.version === 4 && input.ledger && typeof input.ledger === 'object') {
            const seenIds = new Set();
            const order = Array.isArray(input.ledger.order)
                ? input.ledger.order.filter(id => {
                    if (typeof id !== 'string' || !activeIds.has(id) || seenIds.has(id)) return false;
                    seenIds.add(id);
                    return true;
                })
                : [];
            const progressCount = Number.isInteger(input.ledger.separator)
                ? Math.max(0, Math.min(order.length, input.ledger.separator))
                : order.length;
            normalized.ledger.inProgress = order.slice(0, progressCount);
        } else if (input.version === 3 && input.ledger && typeof input.ledger === 'object') {
            const seenIds = new Set();
            const order = Array.isArray(input.ledger.order)
                ? input.ledger.order.filter(id => {
                    if (typeof id !== 'string' || !activeIds.has(id) || seenIds.has(id)) return false;
                    seenIds.add(id);
                    return true;
                })
                : [];
            for (const id of allCardIds) {
                if (!seenIds.has(id)) order.push(id);
            }
            const separator = Number.isInteger(input.ledger.separator)
                ? input.ledger.separator : Math.floor(order.length / 2);
            normalized.ledger.inProgress = order.slice(
                0,
                Math.max(0, Math.min(order.length, separator))
            );
        } else if (input.version === 1) {
            normalized.ledger.inProgress = allCardIds.filter(id =>
                legacyProgressIds.has(id)
            );
        } else {
            // Version 2 predates the ledger, and a missing ledger means nothing
            // was in progress. Never invent progress by splitting cards in half.
            normalized.ledger.inProgress = [];
        }

        if (Array.isArray(input.archive)) {
            normalized.archive = input.archive.map(item => {
                if (!item || typeof item !== 'object' || !LIST_IDS.has(item.list)) return null;
                const card = normalizeCard(item);
                const archivedAt = typeof item.archivedAt === 'number'
                    ? item.archivedAt : Date.parse(item.archivedAt);
                if (!card || !Number.isFinite(archivedAt)) return null;
                const normalizedItem = { ...card, list: item.list, archivedAt };
                if (typeof item.wasInProgress === 'boolean')
                    normalizedItem.wasInProgress = item.wasInProgress;
                return normalizedItem;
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
                const stored = JSON.parse(raw);
                state = normalizeState(stored);
                if (stored.version !== VERSION) persist(false);
                return;
            }
        } catch (error) {
            console.warn('[goals] could not load local state', error);
        }
        state = defaultState();
    }

    function addCard(listId, text) {
        if (!LIST_IDS.has(listId))
            throw new Error('Invalid goals list');
        if (typeof text !== 'string' || !text.trim()) return false;
        const card = { id: createId(), text: text.trim() };
        state.lists[listId].cards.push(card);
        persist();
        return true;
    }

    function findCardLocation(cardId) {
        for (const { id } of LISTS) {
            const index = state.lists[id].cards.findIndex(card => card.id === cardId);
            if (index >= 0) return { listId: id, index };
        }
        return null;
    }

    function deleteCard(cardId, listId) {
        if (!LIST_IDS.has(listId)) return false;
        const cards = state.lists[listId].cards;
        const index = cards.findIndex(card => card.id === cardId);
        if (index < 0) return false;
        cards.splice(index, 1);
        state.ledger.inProgress = state.ledger.inProgress.filter(id => id !== cardId);
        persist();
        return true;
    }

    function renameCard(cardId, text) {
        if (typeof text !== 'string' || !text.trim()) return false;
        const location = findCardLocation(cardId);
        if (!location) return false;
        state.lists[location.listId].cards[location.index].text = text.trim();
        persist();
        return true;
    }

    function moveCard(cardId, toList) {
        if (!LIST_IDS.has(toList)) return false;
        const location = findCardLocation(cardId);
        if (!location || location.listId === toList) return false;
        const [card] = state.lists[location.listId].cards.splice(location.index, 1);
        state.lists[toList].cards.push(card);
        persist();
        return true;
    }

    function setCardProgress(cardId, inProgress) {
        const listId = getCardListMap().get(cardId);
        if (!listId) return false;
        const index = state.ledger.inProgress.indexOf(cardId);
        if (inProgress && index < 0) {
            state.ledger.inProgress.push(cardId);
        } else if (!inProgress && index >= 0) {
            state.ledger.inProgress.splice(index, 1);
            const cards = state.lists[listId].cards;
            const cardIndex = cards.findIndex(card => card.id === cardId);
            const [card] = cards.splice(cardIndex, 1);
            cards.push(card);
        } else {
            return false;
        }
        persist();
        return true;
    }

    function archiveCard(cardId, listId) {
        if (!LIST_IDS.has(listId)) return false;
        const cards = state.lists[listId].cards;
        const index = cards.findIndex(card => card.id === cardId);
        if (index < 0) return false;
        const [card] = cards.splice(index, 1);
        const wasInProgress = state.ledger.inProgress.includes(cardId);
        state.ledger.inProgress = state.ledger.inProgress.filter(id => id !== cardId);
        state.archive.push({ ...card, list: listId, archivedAt: Date.now(), wasInProgress });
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
        state.lists[listId].cards.push({ id: card.id, text: card.text });
        if (card.wasInProgress) state.ledger.inProgress.push(card.id);
        persist();
        return true;
    }

    function deleteArchivedCard(cardId, listId) {
        if (!LIST_IDS.has(listId)) return false;
        const index = state.archive.findIndex(item =>
            item.id === cardId && item.list === listId
        );
        if (index < 0) return false;
        state.archive.splice(index, 1);
        persist();
        return true;
    }

    function replaceState(nextState) {
        state = normalizeState(nextState);
        persist(false);
    }

    function isEmpty() {
        return state.archive.length === 0 &&
            LISTS.every(({ id }) => state.lists[id].cards.length === 0);
    }

    return {
        LISTS,
        LEDGER_LIST_ORDER,
        init: load,
        getState: () => JSON.parse(JSON.stringify(state)),
        normalizeState,
        replaceState,
        addCard,
        deleteCard,
        renameCard,
        moveCard,
        setCardProgress,
        archiveCard,
        restoreCard,
        deleteArchivedCard,
        isEmpty,
    };
})();
