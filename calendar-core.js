/* --- Calendar core: parsers, formatters, state, persistence, helpers --- */

const Calendar = (() => {
    const STORAGE_KEY = 'dashboard.calendar';
    const FIREBASE_UNSYNCED_KEY = 'dashboard.firebase.unsynced';
    const SYNC_META_KEY = 'dashboard.firebase.meta';
    const VERSION = 1;

    const DEFAULT_STATE = () => ({
        version: VERSION,
        distances: {},
        templates: {},
        weekly: [],
        dated: [],
        overrides: {},
        lengthOverrides: {},
        accents: {},
        privileged: [],
        view: {
            startHour: 4,
            endHour: 22,
            visibleDays: [1, 2, 3, 4, 5, 6, 7]
        },
    });

    let state = DEFAULT_STATE();
    let nextId = 1;
    let weekStart = null;
    let firebaseUnsynced = null;
    let saveRevision = 0;
    let syncMeta = null;
    // Session-only undo/redo history: never stored in state or synced.
    let undoEntry = null;
    let redoEntry = null;
    let lastCommitted = null;
    let lastCommittedJson = null;
    // Session-only year override for dates that would otherwise infer the year.
    let yearOverride = null;

    function getYearOverride() {
        return yearOverride;
    }

    function setYearOverride(year) {
        yearOverride = Number.isInteger(year) ? year : null;
        return yearOverride;
    }

    function inferredYear() {
        return yearOverride ?? new Date().getFullYear();
    }

    function readSyncMeta() {
        if (syncMeta === null) {
            try {
                const raw = localStorage.getItem(SYNC_META_KEY);
                const parsed = raw ? JSON.parse(raw) : null;
                syncMeta = parsed && typeof parsed === 'object' ? parsed : {};
            } catch (e) {
                console.warn('[calendar] sync meta load failed', e);
                syncMeta = {};
            }
        }
        return syncMeta;
    }

    function setSyncMeta(partial) {
        syncMeta = { ...readSyncMeta(), ...(partial || {}) };
        try {
            localStorage.setItem(SYNC_META_KEY, JSON.stringify(syncMeta));
        } catch (e) {
            console.warn('[calendar] sync meta save failed', e);
        }
        return syncMeta;
    }

    function setFirebaseUnsynced(unsynced) {
        firebaseUnsynced = unsynced;
        try {
            if (unsynced) localStorage.setItem(FIREBASE_UNSYNCED_KEY, 'true');
            else localStorage.removeItem(FIREBASE_UNSYNCED_KEY);
        } catch (e) {
            console.warn('[calendar] sync status save failed', e);
        }
        window.dispatchEvent(new Event('calendar-sync-state-change'));
    }

    function hasUnsyncedChanges() {
        if (firebaseUnsynced !== null) return firebaseUnsynced;
        try {
            firebaseUnsynced = localStorage.getItem(FIREBASE_UNSYNCED_KEY) === 'true';
        } catch (e) {
            console.warn('[calendar] sync status load failed', e);
            firebaseUnsynced = false;
        }
        return firebaseUnsynced;
    }

    function markFirebaseSynced(revision) {
        if (revision === saveRevision) setFirebaseUnsynced(false);
    }

    function markFirebaseUnsynced() {
        saveRevision++;
        setSyncMeta({ modifiedAt: Date.now() });
        setFirebaseUnsynced(true);
    }

    class ParseError extends Error {}

    // Leading-dot decimals like '.45' are shorthand for '0.45'.
    const RE_TIME  = /^(2[0-4]|1[0-9]|[1-9]|0|[a-f])?(?:\.([0-9]{1,2}))?([ap])?$/;
    const RE_DURATION = /^([0-9]{1,2}|[a-f])?(?:\.([0-9]{1,2}))?$/i;
    const RE_DIST  = /^(\d{1,2})?(?:\.([0-9]{1,2}))?$/;
    const RE_DAYS  = /^w(\d(?:,\d)*)$/;
    const RE_COLOR = /^[0-9a-f]{3}$/;
    const RE_LOC   = /^[a-z0-9_]{1,20}$/i;
    const RE_NAME  = /^[a-z0-9_.#]{1,20}$/i;
    const RE_ITEM  = /^[a-z0-9_]{1,30}$/i;
    const RE_VIEW  = /^(\d{1,2})-(\d{1,2})$/;

    function randomColor() {
        const chars = '456789abcdef';
        let hex = '#';
        for (let i = 0; i < 3; i++) hex += chars[Math.floor(Math.random() * chars.length)];
        return hex;
    }

    const MONTH_LETTERS = { a: 10, b: 11, c: 12 };

    function pad2(n) {
        return String(n).padStart(2, '0');
    }

    function makeISO(year, month, day) {
        const d = new Date(year, month - 1, day);
        if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day)
            throw new ParseError(`invalid date: '${year}-${pad2(month)}-${pad2(day)}'`);
        return `${year}-${pad2(month)}-${pad2(day)}`;
    }

    function parseDateBody(s) {
        // '.' alone means today.
        if (s === '.') {
            const now = new Date();
            return makeISO(now.getFullYear(), now.getMonth() + 1, now.getDate());
        }
        // '+' tomorrow, '+N' N days from today.
        if (/^\+\d*$/.test(s)) {
            const offset = s.length > 1 ? parseInt(s.slice(1), 10) : 1;
            const d = new Date();
            d.setDate(d.getDate() + offset);
            return makeISO(d.getFullYear(), d.getMonth() + 1, d.getDate());
        }
        // A single 1-7 means the first Mon-Sun in the next 7 days, excluding today.
        if (/^[1-7]$/.test(s)) {
            const d = new Date();
            const target = Number(s) % 7; // 1=Mon ... 7=Sun(0)
            let diff = (target - d.getDay() + 7) % 7;
            if (diff === 0) diff = 7;
            d.setDate(d.getDate() + diff);
            return makeISO(d.getFullYear(), d.getMonth() + 1, d.getDate());
        }
        // New date form: <day><month> with month 1-9 or a/b/c (Oct/Nov/Dec).
        // e.g. 127 = 12 Jul, 1a = 1 Oct, 44 = 4 Apr, 9c = 9 Dec.
        const compact = /^(\d{1,2})([1-9a-c])$/i.exec(s);
        if (compact) {
            const day = parseInt(compact[1], 10);
            const key = compact[2].toLowerCase();
            const month = key in MONTH_LETTERS ? MONTH_LETTERS[key] : parseInt(key, 10);
            return makeISO(inferredYear(), month, day);
        }
        // Legacy date form: DDMM / DDMMYY.
        const legacy = /^(\d{2})(\d{2})(\d{2})?$/.exec(s);
        if (legacy) {
            const day = parseInt(legacy[1], 10), month = parseInt(legacy[2], 10);
            const year = legacy[3] ? 2000 + parseInt(legacy[3], 10) : inferredYear();
            return makeISO(year, month, day);
        }
        throw new ParseError(`invalid date: '${s}'`);
    }

    function parseDate(s) {
        return parseDateBody(s[0] === 'd' ? s.slice(1) : s);
    }

    function parseYearlyDate(s) {
        const m = /^y(\d{2})(\d{2})$/i.exec(s);
        if (!m) throw new ParseError(`invalid yearly date: '${s}'`);
        const day = parseInt(m[1], 10), month = parseInt(m[2], 10);
        const d = new Date(2000, month - 1, day);
        if (d.getFullYear() !== 2000 || d.getMonth() !== month - 1 || d.getDate() !== day)
            throw new ParseError(`invalid yearly date: '${s}'`);
        return `2000-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
    }

    function parseMonthlyDay(s) {
        const m = /^m(\d{1,2})$/i.exec(s);
        if (!m) throw new ParseError(`invalid monthly selector: '${s}'`);
        const day = Number(m[1]);
        if (day < 1 || day > 31) throw new ParseError(`invalid monthly day: '${s}'`);
        return day;
    }

    function parseTime(s) {
        const m = RE_TIME.exec(s);
        if (!m || (m[1] === undefined && m[2] === undefined))
            throw new ParseError(`invalid time: '${s}'`);

        let h;
        const hs = m[1] ?? '0';
        const letterHours = { a: 10, b: 11, c: 12, d: 13, e: 14, f: 15 };
        if (hs in letterHours) h = letterHours[hs];
        else h = parseInt(hs, 10);

        let min = 0;
        if (m[2] !== undefined) {
            if (m[2].length === 1) {
                const d = parseInt(m[2], 10);
                if (d > 5) throw new ParseError(`invalid minute: '${s}'`);
                min = d * 10;
            } else {
                min = parseInt(m[2], 10);
                if (min > 59 || min % 5 !== 0) throw new ParseError(`invalid minute: '${s}'`);
            }
        }

        const suffix = m[3];
        let hour24;
        if (suffix) {
            if (h >= 13) throw new ParseError(`cannot use am/pm with hour ${h}: '${s}'`);
            if (suffix === 'a') hour24 = (h === 12) ? 0  : h;
            else                hour24 = (h === 12) ? 12 : h + 12;
        } else {
            if (h === 0)                 hour24 = 0;
            else if (h >= 7 && h <= 12) hour24 = h;
            else if (h >= 1 && h <= 6)  hour24 = h + 12;
            else if (h >= 13 && h <= 24) hour24 = h; // explicit 24-hour times
            else                        throw new ParseError(`cannot deduce am/pm for hour ${h}`);
        }
        if (hour24 === 24) {
            if (min !== 0) throw new ParseError(`invalid time: '${s}'`);
        } else if (hour24 > 23) {
            throw new ParseError(`invalid time: '${s}'`);
        }
        return hour24 * 60 + min;
    }

    function parseRange(s) {
        if (s.includes('+')) {
            const parts = s.split('+');
            if (parts.length !== 2) throw new ParseError(`invalid range: '${s}'`);
            const start = parseTime(parts[0]);
            const end = start + parseDuration(parts[1]);
            if (end > 24 * 60)
                throw new ParseError(`range exceeds midnight: '${s}'`);
            return [start, end];
        }
        const parts = s.split('-');
        if (parts.length !== 2) throw new ParseError(`invalid range: '${s}'`);
        const start = parseTime(parts[0]);
        const end   = parseTime(parts[1]);
        if (end <= start) throw new ParseError(`end must be after start: '${s}'`);
        return [start, end];
    }

    function parseDuration(s) {
        const m = RE_DURATION.exec(s);
        if (!m || (m[1] === undefined && m[2] === undefined))
            throw new ParseError(`invalid duration: '${s}'`);

        const hourText = (m[1] ?? '0').toLowerCase();
        const hours = /^[a-f]$/.test(hourText)
            ? 10 + hourText.charCodeAt(0) - 'a'.charCodeAt(0)
            : parseInt(hourText, 10);
        if (hours > 23) throw new ParseError(`invalid duration: '${s}'`);

        let minutes = 0;
        if (m[2] !== undefined) {
            if (m[2].length === 1) {
                const digit = parseInt(m[2], 10);
                if (digit > 5) throw new ParseError(`invalid duration: '${s}'`);
                minutes = digit * 10;
            } else {
                minutes = parseInt(m[2], 10);
                if (minutes > 59 || minutes % 5 !== 0)
                    throw new ParseError(`invalid duration: '${s}'`);
            }
        }

        const total = hours * 60 + minutes;
        if (total <= 0 || total >= 24 * 60)
            throw new ParseError(`invalid duration: '${s}'`);
        return total;
    }

    function parseDistance(s) {
        const m = RE_DIST.exec(s);
        if (!m || (m[1] === undefined && m[2] === undefined))
            throw new ParseError(`invalid distance: '${s}'`);
        const h = m[1] === undefined ? 0 : parseInt(m[1], 10);
        let min = 0;
        if (m[2] !== undefined) {
            if (m[2].length === 1) {
                const d = parseInt(m[2], 10);
                if (d > 5) throw new ParseError(`invalid distance minute: '${s}'`);
                min = d * 10;
            } else {
                min = parseInt(m[2], 10);
                if (min > 59 || min % 5 !== 0) throw new ParseError(`invalid distance minute: '${s}'`);
            }
        }
        return h * 60 + min;
    }

    function parseDays(s) {
        const m = RE_DAYS.exec(s);
        if (!m) throw new ParseError(`invalid days: '${s}'`);
        const days = [...new Set(m[1].split(',').map(d => parseInt(d, 10)))].sort((a,b)=>a-b);
        for (const d of days) if (d < 1 || d > 7) throw new ParseError(`invalid weekday: ${d}`);
        return days;
    }

    function parseDaysOrDate(s) {
        const yearlyDate = /^(\d{4})-$/.exec(s);
        if (yearlyDate)
            return { type: 'yearly', value: parseYearlyDate(`y${yearlyDate[1]}`) };
        const monthlyDay = /^(\d{1,2})-$/.exec(s);
        if (monthlyDay)
            return { type: 'monthly', value: parseMonthlyDay(`m${monthlyDay[1]}`) };
        // Weekly selection is prefixed with '.' (e.g. .135).
        const weekly = /^\.([1-7]+)$/.exec(s);
        if (weekly) {
            const days = [...new Set(weekly[1].split('').map(d => parseInt(d, 10)))]
                .sort((a, b) => a - b);
            return { type: 'weekly', value: days };
        }
        // Everything else is a date token: '.', '+', '+N', single weekday,
        // new <day><month>, or legacy DDMM / DDMMYY.
        return { type: 'dated', value: parseDateBody(s) };
    }


    function parseColor(s) {
        if (!RE_COLOR.test(s)) throw new ParseError(`invalid color: '${s}'`);
        return '#' + s[0]+s[0] + s[1]+s[1] + s[2]+s[2];
    }
    function parseLocation(s) {
        if (!RE_LOC.test(s)) throw new ParseError(`invalid location: '${s}'`);
        return s;
    }
    function parseName(s) {
        if (!RE_NAME.test(s)) throw new ParseError(`invalid name: '${s}'`);
        return s;
    }
    function parseEventName(s) {
        if (s.includes('#'))
            throw new ParseError(`event names cannot contain '#': '${s}'`);
        return parseName(s);
    }
    function parseItem(s) {
        if (!RE_ITEM.test(s)) throw new ParseError(`invalid item: '${s}'`);
        return s;
    }
    function parseViewRange(s) {
        const m = RE_VIEW.exec(s);
        if (!m) throw new ParseError(`invalid view: '${s}'`);
        const start = parseInt(m[1], 10);
        const end   = parseInt(m[2], 10);
        if (start < 0 || start > 24 || end < 1 || end > 24 || end <= start)
            throw new ParseError(`invalid view range: '${s}'`);
        return [start, end];
    }

    function parseVisibleDays(s) {
        if (/^[1-7]-[1-7]$/.test(s)) {
            const [a, b] = s.split('-').map(Number);
            const start = Math.min(a, b);
            const end = Math.max(a, b);
            const days = [];
            for (let i = start; i <= end; i++) days.push(i);
            return days;
        }
        if (/^[1-7]+$/.test(s)) {
            return [...new Set(s.split('').map(Number))].sort((a,b)=>a-b);
        }
        throw new ParseError(`invalid days format: '${s}'`);
    }

    function fmtTime(min) {
        return `${String(Math.floor(min/60)).padStart(2,'0')}:${String(min%60).padStart(2,'0')}`;
    }
    function fmtDateHuman(d, shortYear = false) {
        const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
        const year = shortYear ? String(d.getFullYear()).slice(-2) : d.getFullYear();
        return `${d.getDate()} ${months[d.getMonth()]} ${year}`;
    }
    function fmtDateISO(d) {
        return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    }

    function eventOccursOnDate(ev, dateISO) {
        const current = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
        if (!current) return false;
        if (ev.stopDate && dateISO >= ev.stopDate) return false;
        const year = Number(current[1]);
        const month = Number(current[2]);
        const day = Number(current[3]);

        if (ev.monthly) {
            if (!Number.isInteger(ev.monthDay) || ev.monthDay < 1 || ev.monthDay > 31) return false;
            const lastDay = new Date(year, month, 0).getDate();
            return day === Math.min(ev.monthDay, lastDay);
        }
        if (ev.days) {
            const weekday = new Date(year, month - 1, day).getDay() || 7;
            return ev.days.includes(weekday);
        }
        if (!ev.yearly) return ev.date === dateISO;

        const annual = /^\d{4}-(\d{2})-(\d{2})$/.exec(ev.date || '');
        if (!annual) return false;
        const annualMonth = Number(annual[1]);
        const annualDay = Number(annual[2]);
        if (month !== annualMonth) return false;
        if (annualMonth === 2 && annualDay === 29 &&
            !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)))
            return day === 28;
        return day === annualDay;
    }

    function distanceKey(a, b) { return [a, b].sort().join('|'); }
    function getDistance(a, b) {
        if (a === b) return 0;
        return state.distances[distanceKey(a, b)] || 0;
    }
    function findEvent(name) {
        return state.weekly.find(e => e.name === name)
            || state.dated.find(e => e.name === name)
            || null;
    }
    function getMondayOf(date) {
        const d = new Date(date);
        d.setHours(0,0,0,0);
        const dow = d.getDay();
        d.setDate(d.getDate() + (dow === 0 ? -6 : 1 - dow));
        return d;
    }
    function effectiveColor(ev) {
        if (ev.color) return ev.color;
        if (ev.template && state.templates[ev.template]) {
            return state.templates[ev.template].color || null;
        }
        return null;
    }
    function nextEventId() { return 'e' + (nextId++); }

    function ensureWeekStart() {
        if (!weekStart) weekStart = getMondayOf(new Date());
        return weekStart;
    }
    function setWeekStart(date) { weekStart = date; }

    function cloneState(source = state) {
        return JSON.parse(JSON.stringify(source));
    }

    function snapshotBaseline() {
        lastCommitted = cloneState();
        lastCommittedJson = JSON.stringify(lastCommitted);
    }

    function snapshotGoals() {
        if (typeof Goals === 'undefined' || !Goals || typeof Goals.getState !== 'function') return null;
        return Goals.getState();
    }

    function restoreGoals(snapshot) {
        if (!snapshot || typeof Goals === 'undefined' || !Goals || typeof Goals.replaceState !== 'function') return;
        Goals.replaceState(snapshot);
        if (typeof GoalsUI !== 'undefined' && GoalsUI && typeof GoalsUI.render === 'function') {
            GoalsUI.render();
        }
    }

    function applyHistorySnapshot(entry) {
        replaceState(cloneState(entry.calendar));
        if (entry.goals) restoreGoals(entry.goals);
        save();
        rerender();
    }

    function cloneEntry(entry) {
        return entry ? JSON.parse(JSON.stringify(entry)) : null;
    }

    // Snapshot everything a console transaction can touch, including the
    // in-memory undo/redo history so a rollback leaves no trace.
    function beginTransaction() {
        return {
            calendar: cloneState(),
            goals: snapshotGoals(),
            yearOverride,
            nextId,
            undoEntry: cloneEntry(undoEntry),
            redoEntry: cloneEntry(redoEntry),
            lastCommitted: lastCommitted ? cloneState(lastCommitted) : null,
            lastCommittedJson,
        };
    }

    // A successful transaction becomes one undo step, no matter how many
    // commands were joined with &&.
    function commitTransaction(tx) {
        if (!tx) return;
        const currentJson = JSON.stringify(state);
        const goalsNow = snapshotGoals();
        const calendarChanged = currentJson !== JSON.stringify(tx.calendar);
        const goalsChanged = JSON.stringify(goalsNow) !== JSON.stringify(tx.goals);
        if (!calendarChanged && !goalsChanged) {
            // Intermediate commands may have saved even though the net result
            // equals the start state; restore the untouched history.
            undoEntry = cloneEntry(tx.undoEntry);
            redoEntry = cloneEntry(tx.redoEntry);
            lastCommitted = tx.lastCommitted ? cloneState(tx.lastCommitted) : null;
            lastCommittedJson = tx.lastCommittedJson;
            return;
        }
        undoEntry = {
            calendar: cloneState(tx.calendar),
            goals: goalsChanged ? cloneEntry(tx.goals) : null,
        };
        redoEntry = null;
        if (calendarChanged) {
            lastCommitted = cloneState();
            lastCommittedJson = currentJson;
        }
    }

    // Restore the pre-transaction state and the exact undo/redo history that
    // existed before the transaction started.
    function rollbackTransaction(tx) {
        if (!tx) return;
        const calendarChanged = JSON.stringify(state) !== JSON.stringify(tx.calendar);
        const goalsNow = snapshotGoals();
        const goalsChanged = JSON.stringify(goalsNow) !== JSON.stringify(tx.goals);
        const yearChanged = yearOverride !== tx.yearOverride;
        if (calendarChanged) {
            // replaceState also refreshes derived state (privileged commands)
            // and a baseline that save() will not record as a new undo step.
            replaceState(cloneState(tx.calendar));
        }
        nextId = tx.nextId;
        if (goalsChanged) restoreGoals(cloneEntry(tx.goals));
        yearOverride = tx.yearOverride;
        if (calendarChanged) {
            save();
            rerender();
        } else if (yearChanged) {
            rerender();
        }
        undoEntry = cloneEntry(tx.undoEntry);
        redoEntry = cloneEntry(tx.redoEntry);
        lastCommitted = tx.lastCommitted ? cloneState(tx.lastCommitted) : null;
        lastCommittedJson = tx.lastCommittedJson;
    }

    // Capture the current state as the undo point for an external replacement
    // such as a local or Firebase import.
    function captureUndo(includeGoals = false) {
        undoEntry = {
            calendar: cloneState(),
            goals: includeGoals ? snapshotGoals() : null,
        };
        redoEntry = null;
    }

    function undo() {
        if (!undoEntry) throw new Error('nothing to undo');
        const entry = undoEntry;
        const current = {
            calendar: cloneState(),
            goals: entry.goals ? snapshotGoals() : null,
        };
        undoEntry = null;
        redoEntry = current;
        applyHistorySnapshot(entry);
    }

    function redo() {
        if (!redoEntry) throw new Error('nothing to redo');
        const entry = redoEntry;
        const current = {
            calendar: cloneState(),
            goals: entry.goals ? snapshotGoals() : null,
        };
        redoEntry = null;
        undoEntry = current;
        applyHistorySnapshot(entry);
    }

    function load() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.version === VERSION) {
                    replaceState(parsed);
                    return;
                }
            }
        } catch (e) { console.warn('[calendar] load failed', e); }
        state = DEFAULT_STATE();
        undoEntry = null;
        redoEntry = null;
        snapshotBaseline();
    }
    function save() {
        const currentJson = JSON.stringify(state);
        if (lastCommittedJson === null) {
            lastCommitted = JSON.parse(currentJson);
            lastCommittedJson = currentJson;
        } else if (currentJson !== lastCommittedJson) {
            undoEntry = { calendar: lastCommitted, goals: null };
            redoEntry = null;
            lastCommitted = JSON.parse(currentJson);
            lastCommittedJson = currentJson;
        }
        try {
            const current = localStorage.getItem(STORAGE_KEY);
            if (current) localStorage.setItem(STORAGE_KEY + '.bak', current);
            localStorage.setItem(STORAGE_KEY, currentJson);
        } catch (e) { console.warn('[calendar] save failed', e); }
        markFirebaseUnsynced();
    }
    function replaceState(newState) {
        state = normalizeState(newState);
        const ids = [...(state.weekly||[]), ...(state.dated||[])].map(e => e.id);
        nextId = ids.length ? Math.max(...ids.map(i => parseInt(i.slice(1), 10) || 0)) + 1 : 1;
        snapshotBaseline();
        window.dispatchEvent(new Event('calendar-state-replaced'));
    }

    function normalizeState(input) {
        const defaults = DEFAULT_STATE();
        const source = input && typeof input === 'object' ? input : {};
        const normalized = {
            ...defaults,
            ...source,
            distances: source.distances && typeof source.distances === 'object' && !Array.isArray(source.distances)
                ? source.distances : {},
            templates: source.templates && typeof source.templates === 'object' && !Array.isArray(source.templates)
                ? source.templates : {},
            weekly: Array.isArray(source.weekly) ? source.weekly : [],
            dated: Array.isArray(source.dated) ? source.dated : [],
            overrides: source.overrides && typeof source.overrides === 'object' && !Array.isArray(source.overrides)
                ? source.overrides : {},
            lengthOverrides: source.lengthOverrides && typeof source.lengthOverrides === 'object' && !Array.isArray(source.lengthOverrides)
                ? source.lengthOverrides : {},
            accents: source.accents && typeof source.accents === 'object' && !Array.isArray(source.accents)
                ? source.accents : {},
            privileged: Array.isArray(source.privileged)
                ? source.privileged.filter(name => typeof name === 'string')
                : [],
            view: { ...defaults.view, ...(source.view || {}) },
        };

        if (Array.isArray(source.templates)) {
            normalized.templates = {};
            for (const template of source.templates) {
                if (template && typeof template === 'object' && typeof template.name === 'string') {
                    normalized.templates[template.name] = template;
                }
            }
        }

        for (const template of Object.values(normalized.templates)) {
            if (!Array.isArray(template.items)) template.items = [];
            if (!Object.prototype.hasOwnProperty.call(template, 'color')) template.color = null;
            if (!Object.prototype.hasOwnProperty.call(template, 'duration')) template.duration = null;
            template.dnb = template.dnb === true;
        }
        for (const event of [...normalized.weekly, ...normalized.dated]) {
            // Templated events always take their color from the template.
            // Older data could still carry an explicit color from before that
            // rule existed; drop it so template color changes apply again.
            if (event.template) delete event.color;
            if (event.days) {
                if (Array.isArray(event.alarms)) {
                    event.alarms = Object.fromEntries(
                        event.alarms.map((enabled, index) => [String(index), enabled === true])
                            .filter(([, enabled]) => enabled)
                    );
                } else if (!event.alarms || typeof event.alarms !== 'object') {
                    event.alarms = {};
                }
            } else {
                event.alarm = event.alarm === true;
            }
        }
        normalized.version = VERSION;
        return normalized;
    }

    function rerender() {
        if (Calendar.render && typeof Calendar.render.render === 'function') {
            Calendar.render.render();
        }
    }

    return {
        VERSION, ParseError, DEFAULT_STATE, normalizeState,

        parseTime, parseRange, parseDuration, parseDistance,
        parseDays, parseDaysOrDate, parseDate, parseYearlyDate, parseMonthlyDay,
        parseColor, parseLocation, parseName, parseEventName, parseItem, parseViewRange,
        parseVisibleDays,

        fmtTime, fmtDateHuman, fmtDateISO,

        getState: () => state,
        replaceState, load, save,
        beginTransaction, commitTransaction, rollbackTransaction,
        captureUndo, undo, redo,
        hasUnsyncedChanges, getSaveRevision: () => saveRevision,
        markFirebaseUnsynced, markFirebaseSynced,
        getSyncMeta: readSyncMeta, setSyncMeta,
        nextEventId,

        getWeekStart: ensureWeekStart,
        setWeekStart,
        getMondayOf,

        getYearOverride, setYearOverride,

        distanceKey, getDistance, findEvent, effectiveColor, eventOccursOnDate,

        rerender, randomColor
    };
})();