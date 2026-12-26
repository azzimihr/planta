/* --- Calendar commands: mutations and print --- */

Calendar.cmd = (() => {
    const {
        ParseError, parseLocation, parseDistance, parseName, parseEventName, parseDate, parseYearlyDate,
        parseDays, parseDaysOrDate, parseMonthlyDay, parseColor, parseItem, parseRange, parseViewRange,
        parseTime, parseDuration,
        fmtTime, fmtDateISO, getState, save, rerender, findEvent,
        getYearOverride, setYearOverride,
        distanceKey, effectiveColor, nextEventId, eventOccursOnDate,
    } = Calendar;

    function addDistance(args) {
        if (args.length !== 2)
            throw new ParseError(`usage: distance <locA>-<locB> <h.m>`);
        const [pair, distStr] = args;
        const state = getState();
        const parts = pair.split('-');
        if (parts.length !== 2) throw new ParseError(`invalid pair: '${pair}'`);
        const a = parseLocation(parts[0]);
        const b = parseLocation(parts[1]);
        if (a === b) throw new Error(`same-location distance is pointless: '${pair}'`);
        const minutes = parseDistance(distStr);
        const key = distanceKey(a, b);
        const was = state.distances[key];
        state.distances[key] = minutes;
        save(); rerender();
        const verb = was !== undefined ? 'updated' : 'set';
        window.devConsole.print(`${verb}: ${a} ↔ ${b} = ${fmtTime(minutes)}`);
    }

    function addTemplate(args) {
        const state = getState();
        if (args.length !== 4) throw new ParseError(`usage: template <name> <location> <color> <duration>`);
        const name = parseName(args[0]);
        const location = parseLocation(args[1]);
        const color = parseColor(args[2]);
        const duration = parseDuration(args[3]);
        if (state.templates[name]) throw new Error(`template already exists: ${name}`);
        state.templates[name] = { location, color, duration, items: [] };
        save();
    }

    function parseAddRange(rangeStr, eventName) {
        if (!rangeStr.includes('-') && !rangeStr.includes('+')) {
            const [start, end] = parseRange(`${rangeStr}+0.05`);
            window.devConsole.print(
                `warning: no range given for '${eventName}', using 5 minutes.`
            );
            return [start, end];
        }
        return parseRange(rangeStr);
    }

    function nextNumberedEventName(state, requestedName) {
        const suffixMatch = /^(.*)#([1-9]\d*)$/.exec(requestedName);
        const prefix = `${suffixMatch ? suffixMatch[1] : requestedName}#`;
        let nextNumber = 1;
        for (const ev of [...state.weekly, ...state.dated]) {
            if (typeof ev.name !== 'string' || !ev.name.startsWith(prefix)) continue;
            const suffix = ev.name.slice(prefix.length);
            if (!/^[1-9]\d*$/.test(suffix)) continue;
            const number = Number(suffix);
            if (Number.isSafeInteger(number)) nextNumber = Math.max(nextNumber, number + 1);
        }
        let name = `${prefix}${nextNumber}`;
        while (findEvent(name)) name = `${prefix}${++nextNumber}`;
        if (name.length > 20)
            throw new ParseError(`generated event name exceeds 20 characters: '${name}'`);
        return name;
    }

    function withFreeEventName(requestedName, commit) {
        if (!findEvent(requestedName)) {
            commit(requestedName);
            return;
        }
        const suggested = nextNumberedEventName(getState(), requestedName);
        window.devConsole.prompt(
            `event name already used: ${requestedName}\nuse ${suggested} instead? y/n`,
            (yes) => {
                if (!yes) {
                    window.devConsole.print('cancelled.');
                    return;
                }
                const name = findEvent(suggested)
                    ? nextNumberedEventName(getState(), requestedName)
                    : suggested;
                commit(name);
            }
        );
    }

    function scheduleNewEvent(requestedName, create) {
        withFreeEventName(requestedName, (finalName) => {
            const { list, event } = create(finalName);
            const state = getState();
            if (list === 'weekly') state.weekly.push(event);
            else state.dated.push(event);
            save(); rerender();
        });
    }

    function addEvent(args) {
        const state = getState();
        if (args.length < 3 || args.length > 5)
                throw new ParseError(`usage: add <selector> <range> <location> [name] [color]`);
        const [selector, rangeStr, locStr, nameStr, colorStr] = args;
        const location = parseLocation(locStr);
        const requestedName = nameStr ? parseEventName(nameStr) : nextLocationEventName(state, location);
        const color = colorStr ? parseColor(colorStr) : Calendar.randomColor();
        const [start, end] = parseAddRange(rangeStr, requestedName);
        const base = { start, end, location, color };
        let list;

        if (selector.startsWith('w')) {
            base.days = parseDays(selector);
            list = 'weekly';
        } else if (selector.startsWith('d')) {
            base.date = parseDate(selector);
            list = 'dated';
        } else if (selector.startsWith('y')) {
            base.date = parseYearlyDate(selector);
            base.yearly = true;
            list = 'dated';
        } else if (selector.startsWith('m')) {
            base.monthDay = parseMonthlyDay(selector);
            base.monthly = true;
            list = 'dated';
        } else {
            // New compact selectors: .<weekdays>, <day><month>, '.', '+N',
            // single weekday, legacy DDMM/DDMMYY.
            const parsed = parseDaysOrDate(selector);
            if (parsed.type === 'weekly') {
                base.days = parsed.value;
                list = 'weekly';
            } else {
                if (parsed.type === 'yearly') {
                    base.date = parsed.value;
                    base.yearly = true;
                } else if (parsed.type === 'monthly') {
                    base.monthDay = parsed.value;
                    base.monthly = true;
                } else {
                    base.date = parsed.value;
                }
                list = 'dated';
            }
        }

        scheduleNewEvent(requestedName, finalName => ({
            list,
            event: { id: nextEventId(), name: finalName, ...base },
        }));
    }

    function parseTemplatedTime(timeArg, template, templateName) {
        let start;
        let duration;
        let hasRange = false;
        if (timeArg.includes('-') || timeArg.includes('+')) {
            const [rangeStart, rangeEnd] = parseRange(timeArg);
            start = rangeStart;
            duration = rangeEnd - rangeStart;
            hasRange = true;
        } else {
            start = parseTime(timeArg);
            duration = template.duration;
        }
        if (!Number.isFinite(duration))
            throw new Error(`template has no duration: ${templateName}; provide a time range`);
        if (start + duration > 24 * 60)
            throw new ParseError(`event exceeds midnight: '${timeArg}'`);
        return { start, duration, hasRange };
    }

    function nextTemplateEventName(state, templateName) {
        const prefix = `${templateName}#`;
        let nextNumber = 1;
        for (const ev of [...state.weekly, ...state.dated]) {
            if (ev.template !== templateName || !ev.name.startsWith(prefix)) continue;
            const suffix = ev.name.slice(prefix.length);
            if (!/^[1-9]\d*$/.test(suffix)) continue;
            const number = Number(suffix);
            if (Number.isSafeInteger(number)) nextNumber = Math.max(nextNumber, number + 1);
        }

        while (findEvent(`${prefix}${nextNumber}`)) nextNumber++;
        const name = `${prefix}${nextNumber}`;
        if (name.length > 20)
            throw new ParseError(`generated event name exceeds 20 characters: '${name}'`);
        return name;
    }

    function nextLocationEventName(state, location) {
        const prefix = `${location}#`;
        let nextNumber = 1;
        for (const ev of [...state.weekly, ...state.dated]) {
            if (ev.location !== location || !ev.name.startsWith(prefix)) continue;
            const suffix = ev.name.slice(prefix.length);
            if (!/^[1-9]\d*$/.test(suffix)) continue;
            const number = Number(suffix);
            if (Number.isSafeInteger(number)) nextNumber = Math.max(nextNumber, number + 1);
        }

        while (findEvent(`${prefix}${nextNumber}`)) nextNumber++;
        const name = `${prefix}${nextNumber}`;
        if (name.length > 20)
            throw new ParseError(`generated event name exceeds 20 characters: '${name}'`);
        return name;
    }

    function addTemplated(args) {
        const state = getState();
        if (args.length < 3 || args.length > 4)
            throw new ParseError(`usage: addt <selector> <start|range> <template> [name]`);
        const [selector, timeArg, tmplName, nameStr] = args;
        const t = state.templates[tmplName];
        if (!t) throw new Error(`template not found: ${tmplName}`);
        const { start, duration, hasRange } = parseTemplatedTime(timeArg, t, tmplName);
        const requestedName = nameStr ? parseEventName(nameStr) : nextTemplateEventName(state, tmplName);
        const base = { start, template: tmplName };
        if (hasRange) base.duration = duration;
        let list;

        if (selector.startsWith('w')) {
            base.days = parseDays(selector);
            list = 'weekly';
        } else if (selector.startsWith('d')) {
            base.date = parseDate(selector);
            list = 'dated';
        } else if (selector.startsWith('y')) {
            base.date = parseYearlyDate(selector);
            base.yearly = true;
            list = 'dated';
        } else if (selector.startsWith('m')) {
            base.monthDay = parseMonthlyDay(selector);
            base.monthly = true;
            list = 'dated';
        } else {
            const parsed = parseDaysOrDate(selector);
            if (parsed.type === 'weekly') {
                base.days = parsed.value;
                list = 'weekly';
            } else {
                if (parsed.type === 'yearly') {
                    base.date = parsed.value;
                    base.yearly = true;
                } else if (parsed.type === 'monthly') {
                    base.monthDay = parsed.value;
                    base.monthly = true;
                } else {
                    base.date = parsed.value;
                }
                list = 'dated';
            }
        }

        scheduleNewEvent(requestedName, finalName => ({
            list,
            event: { id: nextEventId(), name: finalName, ...base },
        }));
    }

    function addTemplatedCompact(args) {
        const state = getState();
        if (args.length < 3 || args.length > 4)
            throw new ParseError(`usage: t <selector> <start|range> <template> [name]`);
        const [compact, timeArg, tmplName, nameStr] = args;
        const t = state.templates[tmplName];
        if (!t) throw new Error(`template not found: ${tmplName}`);
        const { start, duration, hasRange } = parseTemplatedTime(timeArg, t, tmplName);
        const requestedName = nameStr ? parseEventName(nameStr) : nextTemplateEventName(state, tmplName);
        const parsed = parseDaysOrDate(compact);
        const base = { start, template: tmplName };
        if (hasRange) base.duration = duration;
        let list = 'dated';
        if (parsed.type === 'weekly') {
            base.days = parsed.value;
            list = 'weekly';
        } else {
            if (parsed.type === 'yearly') {
                base.date = parsed.value;
                base.yearly = true;
            } else if (parsed.type === 'monthly') {
                base.monthDay = parsed.value;
                base.monthly = true;
            } else {
                base.date = parsed.value;
            }
        }

        scheduleNewEvent(requestedName, finalName => ({
            list,
            event: { id: nextEventId(), name: finalName, ...base },
        }));
    }

    function addCompact(args) {
        const state = getState();
        if (args.length < 3 || args.length > 5)
            throw new ParseError(`usage: a <selector> <range> <location> [name] [color]`);
        const [compact, rangeStr, locStr, nameStr, colorStr] = args;
        const location = parseLocation(locStr);
        const requestedName = nameStr ? parseEventName(nameStr) : nextLocationEventName(state, location);
        const color = colorStr ? parseColor(colorStr) : Calendar.randomColor();
        const [start, end] = parseAddRange(rangeStr, requestedName);
        const parsed = parseDaysOrDate(compact);
        const base = { start, end, location, color };
        let list = 'dated';

        if (parsed.type === 'weekly') {
            base.days = parsed.value;
            list = 'weekly';
        } else {
            if (parsed.type === 'yearly') {
                base.date = parsed.value;
                base.yearly = true;
            } else if (parsed.type === 'monthly') {
                base.monthDay = parsed.value;
                base.monthly = true;
            } else {
                base.date = parsed.value;
            }
        }

        scheduleNewEvent(requestedName, finalName => ({
            list,
            event: { id: nextEventId(), name: finalName, ...base },
        }));
    }

    function setYear(args) {
        if (args.length > 1) throw new ParseError('usage: year [y]');
        if (args.length === 0) {
            const override = getYearOverride();
            const current = new Date().getFullYear();
            window.devConsole.print(override === null
                ? `year: ${current} (no override)`
                : `year override: ${override} (session only)`);
            return;
        }
        const raw = args[0];
        if (!/^(?:\d{2}|\d{4})$/.test(raw)) throw new ParseError(`invalid year: '${raw}'`);
        const year = raw.length === 2 ? 2000 + parseInt(raw, 10) : parseInt(raw, 10);
        setYearOverride(year);
        window.devConsole.print(`year override: ${year} (until refresh)`);
    }

    function setDays(str) {
        const state = getState();
        if (!str) str = '1-7';
        state.view.visibleDays = Calendar.parseVisibleDays(str);
        save(); rerender();
    }

    /* item <template> a b -c
     * Valid ops apply silently. Conflicts trigger a y/n prompt. */
    function item(args) {
        const state = getState();
        if (args.length < 2) throw new ParseError(`usage: item <template> item1 item2 -item3`);
        const tmplName = args[0];
        const t = state.templates[tmplName];
        if (!t) throw new Error(`template not found: ${tmplName}`);
        if (!Array.isArray(t.items)) t.items = [];

        const ops = args.slice(1).map(arg => {
            const remove = arg.startsWith('-');
            const item = parseItem(remove ? arg.slice(1) : arg);
            return { op: remove ? 'remove' : 'add', item };
        });

        const working = new Set(t.items);
        const report = [];
        let hasConflict = false;

        for (const { op, item } of ops) {
            if (op === 'add') {
                if (working.has(item)) {
                    report.push(`  + ${item.padEnd(18)} already present, will skip`);
                    hasConflict = true;
                } else {
                    working.add(item);
                    report.push(`  + ${item.padEnd(18)} will add`);
                }
            } else {
                if (!working.has(item)) {
                    report.push(`  - ${item.padEnd(18)} not present, will skip`);
                    hasConflict = true;
                } else {
                    working.delete(item);
                    report.push(`  - ${item.padEnd(18)} will remove`);
                }
            }
        }

        const finalItems = [...working].sort();

        if (!hasConflict) {
            t.items = finalItems;
            save(); rerender();
            window.devConsole.print(`items updated.`);
            return;
        }

        window.devConsole.prompt(
            report.join('\n') + '\n\napply valid ops? y/n',
            (yes) => {
                if (!yes) { window.devConsole.print('cancelled.'); return; }
                t.items = finalItems;
                save(); rerender();
                window.devConsole.print('applied.');
            }
        );
    }

    function removeEventAccents(state, eventId) {
        if (!eventId || !state.accents) return;
        for (const date of Object.keys(state.accents)) {
            if (state.accents[date] === eventId) delete state.accents[date];
        }
    }

    function moveEvent(args) {
        if (args.length !== 2)
            throw new ParseError(`usage: mv <event> <new> | mv <event> <date>/[name]`);
        const [oldName, target] = args;
        const state = getState();
        const ev = findEvent(oldName);
        if (!ev) throw new Error(`event not found: ${oldName}`);

        // Legacy form: mv <event> <new> renames without changing the date.
        if (!target.includes('/')) {
            const newName = parseEventName(target);
            if (newName !== ev.name && findEvent(newName))
                throw new Error(`event name already used: ${newName}`);
            ev.name = newName;
            save(); rerender();
            return;
        }

        const slash = target.indexOf('/');
        if (target.indexOf('/', slash + 1) !== -1)
            throw new ParseError(`invalid move target: '${target}'`);
        const datePart = target.slice(0, slash);
        const namePart = target.slice(slash + 1);
        if (!datePart) throw new ParseError(`invalid move target: '${target}'`);
        if (!ev.date || ev.yearly || ev.monthly || ev.days)
            throw new Error(`mv changes the date only for single-day events: ${oldName}`);

        const newDate = parseDate(datePart);
        const newName = namePart ? parseEventName(namePart) : ev.name;
        if (newName !== ev.name && findEvent(newName))
            throw new Error(`event name already used: ${newName}`);

        ev.date = newDate;
        ev.name = newName;

        // The moved event leaves its old day's accent behind and becomes the
        // main event of its destination day, replacing any accent there.
        removeEventAccents(state, ev.id);
        if (!state.accents) state.accents = {};
        state.accents[newDate] = ev.id;
        save(); rerender();
    }

    function setAccent(args) {
        if (args.length === 0)
            throw new ParseError(`usage: accent <event>`);
        const name = args[0];
        if (args.length > 1)
            throw new ParseError(`usage: accent <event>`);
        const ev = findEvent(name);
        if (!ev) throw new Error(`event not found: ${name}`);
        if (!ev.date || ev.yearly || ev.monthly || ev.days)
            throw new Error(`accent applies only to single-day events: ${name}`);
        const state = getState();
        if (!state.accents) state.accents = {};
        if (state.accents[ev.date] === ev.id) {
            // Accenting the day's current main event again clears the accent.
            delete state.accents[ev.date];
        } else {
            state.accents[ev.date] = ev.id;
        }
        save(); rerender();
    }

    function effectiveEventLocation(ev, state) {
        const template = ev.template && state.templates[ev.template];
        return template ? template.location : ev.location;
    }

    function setGo(args) {
        if (args.length !== 2)
            throw new ParseError(`usage: go <event> <location>`);
        const [name, locArg] = args;
        const state = getState();
        const ev = findEvent(name);
        if (!ev) throw new Error(`event not found: ${name}`);
        const destination = parseLocation(locArg);
        if (destination === effectiveEventLocation(ev, state))
            throw new Error(`event already takes place at ${destination}: ${name}`);
        ev.go = destination;
        save(); rerender();
    }

    function mergeEvents(args) {
        if (args.length < 2)
            throw new ParseError(`usage: merge <event1> <event2> [...]`);
        const state = getState();
        const events = [];
        const seenIds = new Set();
        for (const name of args) {
            const ev = findEvent(name);
            if (!ev) throw new Error(`event not found: ${name}`);
            if (!Array.isArray(ev.days))
                throw new Error(`merge works only on weekly events: ${name}`);
            if (seenIds.has(ev.id))
                throw new Error(`duplicate event: ${name}`);
            seenIds.add(ev.id);
            events.push(ev);
        }

        const first = events[0];
        const dayNames = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
        const fmtDays = days => days.length
            ? [...new Set(days)].sort((a, b) => a - b).map(d => dayNames[d] || d).join(', ')
            : '(none)';
        const fmtOverride = value => {
            if (value && typeof value === 'object' && Number.isFinite(value.start) && Number.isFinite(value.end))
                return `${fmtTime(value.start)}–${fmtTime(value.end)}`;
            return Number.isFinite(value) ? fmtTime(value) : String(value);
        };
        const labels = {
            template: 'template',
            start: 'start',
            duration: 'duration',
            end: 'end',
            stopDate: 'stop date',
            location: 'location',
            go: 'go',
            color: 'color',
            dnb: 'do-not-disturb',
        };
        const values = {
            template: ev => ev.template || '(none)',
            start: ev => fmtTime(ev.start),
            duration: ev => Number.isFinite(ev.duration) ? fmtTime(ev.duration) : '(template default)',
            end: ev => fmtTime(ev.end),
            stopDate: ev => ev.stopDate || '(none)',
            location: ev => effectiveEventLocation(ev, state) || '(none)',
            go: ev => ev.go || '(none)',
            color: ev => ev.color || '(none)',
            dnb: ev => ev.dnb === true ? 'on' : 'off',
        };

        const mergedDays = new Set(first.days);
        const daySource = new Map(first.days.map(d => [d, first.name]));
        const problems = [];
        for (let i = 1; i < events.length; i++) {
            const ev = events[i];
            const sameTemplate = (first.template || null) === (ev.template || null);
            const fields = ['template', 'start'];
            // Duration/end are only comparable when both events resolve to the
            // same shape (template-backed vs template-backed, or plain vs plain).
            if (sameTemplate) fields.push(first.template ? 'duration' : 'end');
            fields.push('stopDate', 'location', 'go', 'color', 'dnb');
            const matches = [];
            const differs = [];
            for (const field of fields) {
                const same = field === 'template'
                    ? (first.template || null) === (ev.template || null)
                    : field === 'start' ? first.start === ev.start
                    : field === 'duration' ? (first.duration ?? null) === (ev.duration ?? null)
                    : field === 'end' ? first.end === ev.end
                    : field === 'stopDate' ? (first.stopDate ?? null) === (ev.stopDate ?? null)
                    : field === 'location'
                        ? effectiveEventLocation(first, state) === effectiveEventLocation(ev, state)
                    : field === 'go' ? (first.go ?? null) === (ev.go ?? null)
                    : field === 'color' ? (first.color ?? null) === (ev.color ?? null)
                    : (first.dnb === true) === (ev.dnb === true);
                if (same) matches.push(labels[field]);
                else differs.push(`${labels[field]} (${values[field](first)} vs ${values[field](ev)})`);
            }
            const overlaps = [];
            for (const day of ev.days) {
                if (mergedDays.has(day)) overlaps.push(`${fmtDays([day])} with ${daySource.get(day)}`);
                else { mergedDays.add(day); daySource.set(day, ev.name); }
            }
            if (overlaps.length) {
                differs.push(`weekdays (${overlaps.join(', ')}; ${first.name}: ${fmtDays(first.days)} vs ${ev.name}: ${fmtDays(ev.days)})`);
            } else {
                matches.push('weekdays');
            }
            if (differs.length) {
                problems.push(`${first.name} vs ${ev.name}:\n  matches: ${matches.length ? matches.join(', ') : '(none)'}\n  differs: ${differs.join(', ')}`);
            }
        }

        const keepId = first.id;
        const removedById = new Map(events.slice(1).map(ev => [ev.id, ev]));
        const removeIds = new Set(removedById.keys());
        const nameById = new Map(events.map(ev => [ev.id, ev.name]));

        // A merged day can only have one set of overrides for the kept event.
        // Removed events only carry overrides for dates where they actually
        // occurred; stale entries for non-occurring dates are discarded.
        const lengthMoves = [];
        const lengthDrops = [];
        const overrideProblems = [];
        for (const date of Object.keys(state.lengthOverrides || {})) {
            const dayMap = state.lengthOverrides[date];
            if (!dayMap || typeof dayMap !== 'object' || Array.isArray(dayMap)) continue;
            const present = [];
            if (Object.prototype.hasOwnProperty.call(dayMap, keepId)) present.push(keepId);
            for (const [id, ev] of removedById) {
                if (!Object.prototype.hasOwnProperty.call(dayMap, id)) continue;
                if (eventOccursOnDate(ev, date)) present.push(id);
                else lengthDrops.push({ date, id });
            }
            if (present.length > 1) {
                overrideProblems.push(`  ${date}: ${present.map(id => `${nameById.get(id)} ${fmtOverride(dayMap[id])}`).join(', ')}`);
            } else if (present.length === 1 && present[0] !== keepId) {
                lengthMoves.push({ date, fromId: present[0] });
            }
        }

        if (problems.length || overrideProblems.length) {
            const lines = [];
            if (problems.length) lines.push('cannot merge events:', ...problems);
            if (overrideProblems.length) {
                lines.push('cannot merge: conflicting length overrides on the same date:',
                    ...overrideProblems);
            }
            throw new Error(lines.join('\n'));
        }

        const mergedAlarms = {};
        for (const ev of events) {
            for (const day of ev.days) {
                if (ev.alarms && ev.alarms[day] === true) mergedAlarms[day] = true;
            }
        }

        // Validation complete; apply the merge.
        first.days = [...mergedDays].sort((a, b) => a - b);
        if (Object.keys(mergedAlarms).length > 0) first.alarms = mergedAlarms;
        else delete first.alarms;

        if (state.overrides) {
            for (const date of Object.keys(state.overrides)) {
                const ids = state.overrides[date];
                if (!Array.isArray(ids)) continue;
                const mapped = [];
                const seen = new Set();
                let changed = false;
                for (const id of ids) {
                    let next = id;
                    if (removeIds.has(id)) {
                        // Only carry an override when the removed event really
                        // occurred on that date before the merge.
                        if (!eventOccursOnDate(removedById.get(id), date)) {
                            changed = true;
                            continue;
                        }
                        next = keepId;
                        changed = true;
                    }
                    if (seen.has(next)) { changed = true; continue; }
                    seen.add(next);
                    mapped.push(next);
                }
                if (mapped.length === 0) delete state.overrides[date];
                else if (changed) state.overrides[date] = mapped;
            }
        }

        if (state.lengthOverrides) {
            for (const { date, id } of lengthDrops) {
                const dayMap = state.lengthOverrides[date];
                if (!dayMap) continue;
                delete dayMap[id];
                if (Object.keys(dayMap).length === 0) delete state.lengthOverrides[date];
            }
            for (const { date, fromId } of lengthMoves) {
                const dayMap = state.lengthOverrides[date];
                dayMap[keepId] = dayMap[fromId];
                delete dayMap[fromId];
            }
        }

        for (const ev of [...state.weekly, ...state.dated]) {
            if (removeIds.has(ev.detachedFrom)) ev.detachedFrom = keepId;
        }

        state.weekly = state.weekly.filter(ev => !removeIds.has(ev.id));
        save(); rerender();
    }

    function deleteEvent(args) {
        if (args.length !== 1) throw new ParseError(`usage: rm <event>`);
        const [name] = args;
        const state = getState();
        const wi = state.weekly.findIndex(e => e.name === name);
        if (wi >= 0) {
            const eventId = state.weekly[wi].id;
            state.weekly.splice(wi, 1);
            removeLengthOverrides(state, eventId);
            removeEventAccents(state, eventId);
            save(); rerender(); return;
        }
        const di = state.dated.findIndex(e => e.name === name);
        if (di >= 0) {
            const eventId = state.dated[di].id;
            state.dated.splice(di, 1);
            removeLengthOverrides(state, eventId);
            removeEventAccents(state, eventId);
            save(); rerender(); return;
        }
        throw new Error(`event not found: ${name}`);
    }

    function removeLengthOverrides(state, eventId) {
        if (!eventId || !state.lengthOverrides) return;
        for (const date of Object.keys(state.lengthOverrides)) {
            delete state.lengthOverrides[date][eventId];
            if (Object.keys(state.lengthOverrides[date]).length === 0)
                delete state.lengthOverrides[date];
        }
    }

    function renameTemplate(args) {
        if (args.length !== 2)
            throw new ParseError(`usage: mvt <template> <new>`);
        const [oldName, newNameArg] = args;
        const state = getState();
        const template = state.templates[oldName];
        if (!template) throw new Error(`template not found: ${oldName}`);
        const newName = parseName(newNameArg);
        if (newName === oldName) return;
        if (state.templates[newName]) throw new Error(`template already exists: ${newName}`);

        delete state.templates[oldName];
        state.templates[newName] = template;
        if (Object.prototype.hasOwnProperty.call(template, 'name')) template.name = newName;

        for (const ev of [...state.weekly, ...state.dated]) {
            if (ev.template === oldName) ev.template = newName;
        }

        // Keep privilege with the renamed template only; drop any stale entry
        // that happened to use the destination name.
        if (Array.isArray(state.privileged)) {
            const wasPrivileged = state.privileged.includes(oldName);
            const next = state.privileged.filter(entry => entry !== oldName && entry !== newName);
            if (wasPrivileged) next.push(newName);
            state.privileged = next;
        }

        save(); rerender();
    }

    function locationInUse(state, location) {
        if (Object.values(state.templates || {}).some(t => t && t.location === location))
            return true;
        if ([...state.weekly, ...state.dated].some(ev => ev.location === location || ev.go === location))
            return true;
        return Object.keys(state.distances || {}).some(key => key.split('|').includes(location));
    }

    function renameLocation(args) {
        if (args.length !== 2)
            throw new ParseError(`usage: mvloc <old> <new>`);
        const [oldArg, newArg] = args;
        const oldName = parseLocation(oldArg);
        const newName = parseLocation(newArg);
        const state = getState();
        if (!locationInUse(state, oldName)) throw new Error(`location not found: ${oldName}`);
        if (oldName === newName) return;
        if (locationInUse(state, newName)) throw new Error(`location already exists: ${newName}`);

        for (const template of Object.values(state.templates || {})) {
            if (template && template.location === oldName) template.location = newName;
        }
        for (const ev of [...state.weekly, ...state.dated]) {
            if (ev.location === oldName) ev.location = newName;
            if (ev.go === oldName) ev.go = newName;
        }
        if (state.distances) {
            const next = {};
            for (const [key, minutes] of Object.entries(state.distances)) {
                const [a, b] = key.split('|');
                const renamedA = a === oldName ? newName : a;
                const renamedB = b === oldName ? newName : b;
                next[distanceKey(renamedA, renamedB)] = minutes;
            }
            state.distances = next;
        }

        save(); rerender();
    }

    function deleteTemplate(args) {
        if (args.length !== 1) throw new ParseError(`usage: del <template>`);
        const [name] = args;
        const state = getState();
        if (!state.templates[name]) throw new Error(`template not found: ${name}`);
        for (const ev of [...state.weekly, ...state.dated]) {
            if (ev.template === name) {
                ev.location = state.templates[name].location;
                ev.color = state.templates[name].color;
                ev.duration = ev.duration ?? state.templates[name].duration;
                if (state.templates[name].dnb === true) ev.dnb = true;
                if (Number.isFinite(ev.duration)) ev.end = ev.start + ev.duration;
                delete ev.template;
            }
        }

        delete state.templates[name];
        state.privileged = (state.privileged || []).filter(entry => entry !== name);
        save();
    }

    function parseLengthValue(lengthArg) {
        if (lengthArg.includes('-') || lengthArg.includes('+')) {
            const [start, end] = parseRange(lengthArg);
            return { start, end };
        }
        return { duration: parseDuration(lengthArg) };
    }

    function applyLengthToEvent(ev, spec, lengthArg) {
        if (Number.isFinite(spec.start)) {
            ev.start = spec.start;
            if (ev.template) ev.duration = spec.end - spec.start;
            else ev.end = spec.end;
            return;
        }
        if (ev.start + spec.duration > 24 * 60)
            throw new ParseError(`event exceeds midnight: '${lengthArg}'`);
        if (ev.template) ev.duration = spec.duration;
        else ev.end = ev.start + spec.duration;
    }

    function setLength(args) {
        if (args.length < 2 || args.length > 3)
            throw new ParseError(`usage: len <event> <range|duration> [date]`);
        const state = getState();
        const [eventName, lengthArg, dateArg] = args;
        const ev = findEvent(eventName);
        if (!ev) throw new Error(`event not found: ${eventName}`);

        const spec = parseLengthValue(lengthArg);
        let date = null;
        if (dateArg !== undefined) {
            date = parseDate('d' + dateArg);
            if (!eventOccursOnDate(ev, date))
                throw new Error(`event does not occur on ${date}: ${eventName}`);
        }

        // A single-dated event on the requested date has nothing to override,
        // so edit the event itself in that case too.
        const singleDated = date !== null && !ev.days && !ev.yearly && !ev.monthly &&
            ev.date === date;
        if (date === null || singleDated) {
            applyLengthToEvent(ev, spec, lengthArg);
            save(); rerender();
            return;
        }

        const existing = state.lengthOverrides?.[date]?.[ev.id];
        let override;
        if (Number.isFinite(spec.start)) {
            override = { start: spec.start, end: spec.end };
        } else {
            // A duration extends the occurrence from its current start, which may
            // already have been moved by a range override on this date.
            const start = existing && Number.isFinite(existing.start)
                ? existing.start
                : ev.start;
            if (start + spec.duration > 24 * 60)
                throw new ParseError(`event exceeds midnight: '${lengthArg}'`);
            override = start === ev.start
                ? spec.duration
                : { start, end: start + spec.duration };
        }
        if (!state.lengthOverrides) state.lengthOverrides = {};
        if (!state.lengthOverrides[date]) state.lengthOverrides[date] = {};
        state.lengthOverrides[date][ev.id] = override;
        save(); rerender();
    }

    function setTemplateLength(args) {
        if (args.length !== 2) throw new ParseError(`usage: tlen <template> <duration>`);
        const state = getState();
        const [name, durationArg] = args;
        const template = state.templates[name];
        if (!template) throw new Error(`template not found: ${name}`);
        template.duration = parseDuration(durationArg);
        save(); rerender();
    }

    function nextDetachedName(state, sourceName) {
        const match = /^(.*?)#(\d+)$/.exec(sourceName);
        const base = match ? match[1] : sourceName;
        let next = match ? parseInt(match[2], 10) + 1 : 1;
        let name = `${base}#${next}`;
        while (findEvent(name)) {
            next++;
            name = `${base}#${next}`;
        }
        if (name.length > 20)
            throw new ParseError(`generated event name exceeds 20 characters: '${name}'`);
        return name;
    }

    function resolvedOccurrence(ev, date) {
        const state = getState();
        const template = ev.template && state.templates[ev.template];
        let start = ev.start;
        let end = template ? ev.start + (ev.duration ?? template.duration) : ev.end;
        const override = state.lengthOverrides?.[date]?.[ev.id];
        if (typeof override === 'number') {
            end = start + override;
        } else if (override &&
            Number.isFinite(override.start) && Number.isFinite(override.end)) {
            start = override.start;
            end = override.end;
        }
        return { start, end };
    }

    function detachEvent(args) {
        if (args.length < 2 || args.length > 3)
            throw new ParseError(`usage: detach <event> <date> [name]`);
        const state = getState();
        const [eventName, dateArg, nameStr] = args;
        const ev = findEvent(eventName);
        if (!ev) throw new Error(`event not found: ${eventName}`);
        if (!ev.days && !ev.yearly && !ev.monthly)
            throw new Error(`event is not recurring: ${eventName}`);
        const date = parseDate('d' + dateArg);
        if (!eventOccursOnDate(ev, date))
            throw new Error(`event does not occur on ${date}: ${eventName}`);

        const requestedName = nameStr ? parseEventName(nameStr) : nextDetachedName(state, ev.name);

        const template = ev.template && state.templates[ev.template];
        const location = template ? template.location : ev.location;
        const { start, end } = resolvedOccurrence(ev, date);
        const base = {
            date,
            start,
            end,
            location,
            color: Calendar.randomColor(),
            detachedFrom: ev.id,
        };
        if (ev.dnb === true || template?.dnb === true) base.dnb = true;
        if (ev.go) base.go = ev.go;
        const jsDay = new Date(`${date}T00:00:00`).getDay();
        const dow = jsDay === 0 ? 7 : jsDay;
        const alarmOn = ev.days ? ev.alarms?.[dow] === true : ev.alarm === true;
        if (alarmOn) base.alarm = true;

        withFreeEventName(requestedName, finalName => {
            const detached = { id: nextEventId(), name: finalName, ...base };
            if (!state.overrides) state.overrides = {};
            if (!Array.isArray(state.overrides[date])) state.overrides[date] = [];
            if (!state.overrides[date].includes(ev.id)) state.overrides[date].push(ev.id);
            state.dated.push(detached);
            save(); rerender();
        });
    }

    function reattachEvent(args) {
        if (args.length !== 1) throw new ParseError(`usage: reattach <event>`);
        const state = getState();
        const [eventName] = args;
        const ev = findEvent(eventName);
        if (!ev) throw new Error(`event not found: ${eventName}`);
        if (!ev.detachedFrom) throw new Error(`event was not detached: ${eventName}`);

        const source = [...state.weekly, ...state.dated]
            .find(candidate => candidate.id === ev.detachedFrom);
        if (!source) throw new Error(`original event no longer exists: ${eventName}`);

        // Un-hide the original recurring occurrence on this date.
        const hidden = state.overrides?.[ev.date];
        if (Array.isArray(hidden)) {
            const index = hidden.indexOf(source.id);
            if (index >= 0) hidden.splice(index, 1);
            if (hidden.length === 0) delete state.overrides[ev.date];
        }

        // Drop the detached event's own overrides and any disable entries.
        removeLengthOverrides(state, ev.id);
        if (state.overrides) {
            for (const date of Object.keys(state.overrides)) {
                const ids = state.overrides[date];
                if (!Array.isArray(ids)) continue;
                const index = ids.indexOf(ev.id);
                if (index >= 0) ids.splice(index, 1);
                if (ids.length === 0) delete state.overrides[date];
            }
        }

        state.dated = state.dated.filter(candidate => candidate.id !== ev.id);
        save(); rerender();
    }

    function toggleTemplateDnb(args) {
        if (args.length !== 1) throw new ParseError(`usage: dnb <template>`);
        const [name] = args;
        const state = getState();
        const t = state.templates[name];
        if (!t) throw new Error(`template not found: ${name}`);
        t.dnb = t.dnb !== true;
        save(); rerender();
        window.devConsole.print(`dnb ${t.dnb ? 'enabled' : 'disabled'}: ${name}`);
    }

    function toggleEventDnb(args) {
        if (args.length !== 1) throw new ParseError(`usage: dnbe <event>`);
        const [name] = args;
        const ev = findEvent(name);
        if (!ev) throw new Error(`event not found: ${name}`);
        if (ev.template) throw new Error(`event is templated: ${name}`);
        ev.dnb = ev.dnb !== true;
        save(); rerender();
        window.devConsole.print(`dnb ${ev.dnb ? 'enabled' : 'disabled'}: ${name}`);
    }

    function setEventColor(args) {
        if (args.length < 1 || args.length > 2)
            throw new ParseError(`usage: color <event> [rgb]`);
        const [eventName, colorArg] = args;
        const ev = findEvent(eventName);
        if (!ev) throw new Error(`event not found: ${eventName}`);
        if (ev.template) throw new Error(`event is templated: ${eventName}`);
        ev.color = colorArg === undefined ? Calendar.randomColor() : parseColor(colorArg);
        save(); rerender();
    }

    function stopEvent(args) {
        if (args.length < 1 || args.length > 2)
            throw new ParseError(`usage: stop <event> [DDMMYY]`);
        const [eventName, stopDateArg] = args;
        const ev = findEvent(eventName);
        if (!ev) throw new Error(`event not found: ${eventName}`);
        if (!ev.days && !ev.yearly && !ev.monthly)
            throw new Error(`event is not recurring weekly, monthly, or yearly: ${eventName}`);

        if (stopDateArg === undefined) {
            delete ev.stopDate;
        } else {
            if (!/^\d{6}$/.test(stopDateArg))
                throw new ParseError(`stop date must be DDMMYY: '${stopDateArg}'`);
            ev.stopDate = parseDate(`d${stopDateArg}`);
        }
        save(); rerender();
    }

    function setView(rangeStr) {
        const state = getState();
        const [start, end] = parseViewRange(rangeStr || '7-19');
        state.view.startHour = start;
        state.view.endHour = end;
        save(); rerender();
    }

    /* --- Print helpers --- */
    function fmtTable(headers, rows) {
        const all = [headers, ...rows];
        const widths = headers.map((_, i) =>
            Math.max(...all.map(r => String(r[i] ?? '').length))
        );
        const headerLine = headers.map((h, i) => h.padEnd(widths[i])).join('  ');
        const sepLine    = widths.map(w => '-'.repeat(w)).join('  ');
        const dataLines  = rows.map(r =>
            r.map((c, i) => String(c ?? '').padEnd(widths[i])).join('  ')
        );
        return [headerLine, sepLine, ...dataLines].join('\n');
    }

    function printEvent(name) {
        const state = getState();
        const ev = findEvent(name);
        if (!ev) throw new Error(`event not found: ${name}`);
        const template = ev.template && state.templates[ev.template];
        const duration = ev.duration ?? template?.duration ?? (ev.end - ev.start);
        const location = template?.location ?? ev.location;
        const isWeekly = !!ev.days;
        const isMonthly = !!ev.monthly;
        const isYearly = !!ev.yearly;
        const dayStr = isWeekly
            ? ev.days.map(d => 'w' + d).join(', ')
            : isYearly
                ? `y${ev.date.slice(8, 10)}${ev.date.slice(5, 7)}`
                : isMonthly
                    ? `m${ev.monthDay}`
                    : ev.date;

        let colorLine;
        if (ev.color) {
            colorLine = ev.color + (ev.template ? `  (explicit; template ${ev.template})` : '');
        } else if (ev.template && state.templates[ev.template]) {
            colorLine = (state.templates[ev.template].color || '(none)') + `  (from template ${ev.template})`;
        } else {
            colorLine = '(default)';
        }

        const lines = [
            `ev         ${ev.name}`,
            `  type       ${isWeekly ? 'weekly' : isMonthly ? 'monthly' : isYearly ? 'yearly' : 'dated'}`,
            `  ${isWeekly ? 'days       ' + dayStr : isMonthly ? 'month day  ' + dayStr : 'date       ' + dayStr}`,
            `  time       ${fmtTime(ev.start)} - ${fmtTime(ev.start + duration)}`,
            ...(ev.stopDate ? [`  stops      ${ev.stopDate}`] : []),
            `  location   ${location}`,
            ...(ev.go ? [`  go         ${ev.go}  (after event)`] : []),
            `  color      ${colorLine}`,
        ].join('\n');
        window.devConsole.print(lines);
    }

    function printTemplate(name) {
        const state = getState();
        const t = state.templates[name];
        if (!t) throw new Error(`template not found: ${name}`);
        const users = [...state.weekly, ...state.dated].filter(e => e.template === name).map(e => e.name);
        const items = (t.items || []).join(', ') || '(none)';
        const lines = [
            `template   ${name}`,
            `  location   ${t.location}`,
            `  color      ${t.color}`,
            `  duration   ${fmtTime(t.duration)}`,
            `  items      ${items}`,
            `  used by    ${users.length ? users.join(', ') : '(none)'}`,
        ].join('\n');
        window.devConsole.print(lines);
    }

    function printDistances() {
        const state = getState();
        const keys = Object.keys(state.distances).sort();
        if (!keys.length) { window.devConsole.print('(no distances defined)'); return; }
        const lines = keys.map(k => {
            const [a, b] = k.split('|');
            return `${a} ↔ ${b}   ${fmtTime(state.distances[k])}`;
        }).join('\n');
        window.devConsole.print(lines);
    }

    function printAllTemplates() {
        const state = getState();
        const names = Object.keys(state.templates).sort();
        if (!names.length) { window.devConsole.print('(no templates)'); return; }
        const rows = names.map(n => {
            const t = state.templates[n];
            return [
                n,
                t.location,
                t.color,
                Number.isFinite(t.duration) ? fmtTime(t.duration) : '(none)',
                (t.items || []).join(', ') || '(none)',
            ];
        });
        window.devConsole.print(fmtTable(['name', 'location', 'color', 'duration', 'items'], rows));
    }

    function printAllEvents() {
        const state = getState();
        const all = [
            ...state.weekly.map(e => ({ ...e, type: 'weekly' })),
            ...state.dated.map(e => ({ ...e, type: e.monthly ? 'monthly' : e.yearly ? 'yearly' : 'dated' })),
        ];
        if (!all.length) { window.devConsole.print('(no events)'); return; }
        all.sort((a, b) => a.name.localeCompare(b.name));
        const rows = all.map(e => {
            const template = e.template && state.templates[e.template];
            const end = template ? e.start + (e.duration ?? template.duration) : e.end;
            const location = template?.location ?? e.location;
            const when = e.days
                ? e.days.map(d => 'w' + d).join(',')
                : e.monthly
                    ? `m${e.monthDay}`
                    : e.yearly
                        ? `y${e.date.slice(8, 10)}${e.date.slice(5, 7)}`
                        : e.date;
            return [
                e.name,
                e.type,
                when,
                `${fmtTime(e.start)} - ${fmtTime(end)}`,
                location,
                effectiveColor(e) || '(default)',
            ];
        });
        window.devConsole.print(fmtTable(
            ['name', 'type', 'when', 'time', 'location', 'color'],
            rows
        ));
    }

    // Parse an override selector: comma-separated single date tokens and/or
    // inclusive day ranges. Tokens use the same compact forms as add ('.',
    // '+', '+N', weekday 1-7, <day><month>, legacy DDMM/DDMMYY). Every date
    // must be unique across the whole expression; validation is complete
    // before the caller mutates any state.
    function parseOverrideDates(arg) {
        const seen = new Set();
        const dates = [];
        for (const clause of arg.split(',')) {
            if (!clause) throw new ParseError(`invalid date selector: '${arg}'`);
            const parts = clause.split('-');
            if (parts.length > 2 || parts.some(p => !p))
                throw new ParseError(`invalid date range: '${clause}'`);
            const startISO = parseDate(parts[0]);
            const endISO = parts.length === 2 ? parseDate(parts[1]) : startISO;
            if (startISO > endISO)
                throw new Error(`start date must be before end date: '${clause}'`);

            const [sy, sm, sd] = startISO.split('-').map(Number);
            const [ey, em, ed] = endISO.split('-').map(Number);
            const end = new Date(ey, em - 1, ed);
            const curr = new Date(sy, sm - 1, sd);
            while (curr <= end) {
                const iso = fmtDateISO(curr);
                if (seen.has(iso)) throw new Error(`overlapping dates: ${iso}`);
                seen.add(iso);
                dates.push(iso);
                curr.setDate(curr.getDate() + 1);
            }
        }
        return dates;
    }

    function addOverride(args) {
        const state = getState();
        if (args.length === 0) throw new ParseError(`usage: or <date|range,...> [events...]`);

        const [dateArg, ...evNames] = args;

        // Validate the selector, every event name and all computed overrides
        // before touching state, so a bad argument changes nothing.
        const dates = parseOverrideDates(dateArg);
        const targetIds = [];
        for (const name of evNames) {
            const ev = findEvent(name);
            if (!ev) throw new Error(`event not found: ${name}`);
            targetIds.push(ev.id);
        }

        const additions = new Map();
        for (const dStr of dates) {
            const existing = new Set(state.overrides?.[dStr] || []);
            if (targetIds.length === 0) {
                // Disable all recurring events currently scheduled for this day
                for (const ev of state.weekly) {
                    if (eventOccursOnDate(ev, dStr)) existing.add(ev.id);
                }
                for (const ev of state.dated) {
                    if ((ev.yearly || ev.monthly) && eventOccursOnDate(ev, dStr)) existing.add(ev.id);
                }
            } else {
                for (const id of targetIds) existing.add(id);
            }
            additions.set(dStr, [...existing]);
        }

        if (!state.overrides) state.overrides = {};
        for (const [dStr, ids] of additions) {
            if (ids.length === 0) delete state.overrides[dStr];
            else state.overrides[dStr] = ids;
        }
        save(); rerender();
    }

    function restoreOverride(args) {
        const state = getState();
        if (!state.overrides) state.overrides = {};
        if (args.length === 0) throw new ParseError(`usage: restore <date|range> [events...]`);
        
        const dateArg = args[0];
        const evNames = args.slice(1);
        
        let dates = [];
        if (dateArg.includes('-')) {
            const [startStr, endStr] = dateArg.split('-');
            const startISO = parseDate('d' + startStr);
            const endISO = parseDate('d' + endStr);
            
            const [sy, sm, sd] = startISO.split('-').map(Number);
            const [ey, em, ed] = endISO.split('-').map(Number);
            
            let curr = new Date(sy, sm - 1, sd);
            const end = new Date(ey, em - 1, ed);
            
            if (curr > end) throw new Error('start date must be before end date');
            
            while (curr <= end) {
                dates.push(fmtDateISO(curr));
                curr.setDate(curr.getDate() + 1);
            }
        } else {
            dates.push(parseDate('d' + dateArg));
        }

        const dc = window.devConsole;
        let anyChange = false;

        for (const dStr of dates) {
            const dateOverrides = state.overrides?.[dStr];
            const dateLengths = state.lengthOverrides?.[dStr];

            if (evNames.length === 0) {
                let cleared = false;
                if (dateOverrides) {
                    delete state.overrides[dStr];
                    cleared = true;
                }
                if (dateLengths) {
                    delete state.lengthOverrides[dStr];
                    cleared = true;
                }
                if (cleared) {
                    dc.print(`restored: all overrides cleared for ${dStr}`);
                    anyChange = true;
                }
                continue;
            }

            for (const name of evNames) {
                const ev = findEvent(name);
                if (!ev) {
                    dc.print(`info: event '${name}' not found`);
                    continue;
                }

                let restored = false;
                const idx = dateOverrides ? dateOverrides.indexOf(ev.id) : -1;
                if (idx !== -1) {
                    dateOverrides.splice(idx, 1);
                    restored = true;
                }
                if (dateLengths && Object.prototype.hasOwnProperty.call(dateLengths, ev.id)) {
                    delete dateLengths[ev.id];
                    restored = true;
                }

                if (restored) {
                    dc.print(`restored: ${name} on ${dStr}`);
                    anyChange = true;
                } else {
                    dc.print(`info: ${name} was not overridden on ${dStr}`);
                }
            }

            if (dateOverrides && dateOverrides.length === 0) {
                delete state.overrides[dStr];
            }
            if (dateLengths && Object.keys(dateLengths).length === 0) {
                delete state.lengthOverrides[dStr];
            }
        }
        
        if (anyChange) {
            save(); rerender();
        }
    }

    function dumpAll() {
        const state = getState();
        state.distances = {};
        state.templates = {};
        state.weekly = [];
        state.dated = [];
        state.overrides = {};
        state.lengthOverrides = {};
        state.accents = {};
        state.privileged = [];
        save();
        rerender();
    }

    return {
        addDistance, addTemplate, addEvent, addCompact, addTemplated, addTemplatedCompact,
        item,
        stopEvent,
        moveEvent, setAccent, setGo, mergeEvents,
        renameTemplate, renameLocation,
        deleteEvent, deleteTemplate, setView, setDays,
        setYear,
        printEvent, printTemplate, printDistances,
        printAllTemplates, printAllEvents,
        addOverride, restoreOverride,
        setLength,
        setTemplateLength,
        detachEvent,
        reattachEvent,
        setEventColor,
        toggleTemplateDnb, toggleEventDnb,
        dumpAll
    };
})();
