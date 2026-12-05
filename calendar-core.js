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

    const RE_TIME  = /^(1[0-2]|[1-9]|[a-f])(?:\.([0-9]{1,2}))?([ap])?$/;
    const RE_DURATION = /^([0-9]{1,2}|[a-f])(?:\.([0-9]{1,2}))?$/i;
    const RE_DIST  = /^(\d{1,2})(?:\.([0-9]{1,2}))?$/;
    const RE_DAYS  = /^w(\d(?:,\d)*)$/;
    const RE_DATE  = /^d(\d{2})(\d{2})(\d{2})?$/;
    const RE_COLOR = /^[0-9a-f]{3}$/;
    const RE_LOC   = /^[a-z0-9_]{1,20}$/i;
    const RE_NAME  = /^[a-z0-9_.#]{1,20}$/i;
    const RE_ITEM  = /^[a-z0-9_]{1,30}$/i;
    const RE_VIEW  = /^(\d{1,2})-(\d{1,2})$/;
    const RE_COMPACT = /^[0-9]+$/;

    function randomColor() {
        const chars = '456789abcdef';
        let hex = '#';
        for (let i = 0; i < 3; i++) hex += chars[Math.floor(Math.random() * chars.length)];
        return hex;
    }

    function parseDate(s) {
        const m = RE_DATE.exec(s);
        if (!m) throw new ParseError(`invalid date: '${s}'`);
        const day = parseInt(m[1], 10), month = parseInt(m[2], 10);
        let year = m[3] ? 2000 + parseInt(m[3], 10) : new Date().getFullYear();
        const d = new Date(year, month - 1, day);
        if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day)
            throw new ParseError(`invalid date: '${s}'`);
        return `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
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
        if (!m) throw new ParseError(`invalid time: '${s}'`);

        let h;
        const hs = m[1];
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
            if (suffix === 'a') hour24 = (h === 12) ? 0  : h;
            else                hour24 = (h === 12) ? 12 : h + 12;
        } else {
            if (h >= 7 && h <= 12)      hour24 = h;
            else if (h >= 1 && h <= 6)  hour24 = h + 12;
            else if (h >= 13 && h <= 15) hour24 = h; // d/e/f: explicit 24-hour times
            else                        throw new ParseError(`cannot deduce am/pm for hour ${h}`);
        }
        if (hour24 > 23) throw new ParseError(`invalid time: '${s}'`);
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
        if (!m) throw new ParseError(`invalid duration: '${s}'`);

        const hourText = m[1].toLowerCase();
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
        if (!m) throw new ParseError(`invalid distance: '${s}'`);
        const h = parseInt(m[1], 10);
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
        if (!RE_COMPACT.test(s)) throw new ParseError(`invalid day/date selector: '${s}'`);
        const allWeekday = /^[1-7]+$/.test(s);
        let sorted = true;
        for (let i = 1; i < s.length; i++) {
            if (s[i] < s[i-1]) { sorted = false; break; }
        }
        if (allWeekday && sorted) {
            const days = [...new Set(s.split('').map(d => parseInt(d, 10)))].sort((a,b)=>a-b);
            return { type: 'weekly', value: days };
        }
        if (s.length === 6 || s.length === 4) {
            return { type: 'dated', value: parseDate('d' + s) };
        }
        throw new ParseError(`invalid day/date selector: '${s}'`);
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
    }
    function save() {
        try {
            const current = localStorage.getItem(STORAGE_KEY);
            if (current) localStorage.setItem(STORAGE_KEY + '.bak', current);
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch (e) { console.warn('[calendar] save failed', e); }
        markFirebaseUnsynced();
    }
    function replaceState(newState) {
        state = normalizeState(newState);
        const ids = [...(state.weekly||[]), ...(state.dated||[])].map(e => e.id);
        nextId = ids.length ? Math.max(...ids.map(i => parseInt(i.slice(1), 10) || 0)) + 1 : 1;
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
        parseColor, parseLocation, parseName, parseItem, parseViewRange,
        parseVisibleDays,

        fmtTime, fmtDateHuman, fmtDateISO,

        getState: () => state,
        replaceState, load, save,
        hasUnsyncedChanges, getSaveRevision: () => saveRevision,
        markFirebaseUnsynced, markFirebaseSynced,
        getSyncMeta: readSyncMeta, setSyncMeta,
        nextEventId,

        getWeekStart: ensureWeekStart,
        setWeekStart,
        getMondayOf,

        distanceKey, getDistance, findEvent, effectiveColor, eventOccursOnDate,

        rerender, randomColor
    };
})();