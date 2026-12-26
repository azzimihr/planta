/* --- Calendar render: header, grid, legend, now-line --- */

Calendar.render = (() => {
    const {
        fmtTime, fmtDateHuman, fmtDateISO,
        getState, getWeekStart, effectiveColor, getDistance, save, eventOccursOnDate,
    } = Calendar;
    let renderedDate = null;
    let tooltipScrollBound = false;

    // Compact date used in the day headers: 44 = 4 Apr, 1a = 1 Oct, 12c = 12 Dec.
    function fmtShortDate(date) {
        const day = date.getDate();
        const month = date.getMonth() + 1;
        const token = month <= 9
            ? String(month)
            : String.fromCharCode('a'.charCodeAt(0) + month - 10);
        return `${day}${token}`;
    }

    // Color of the day's main (accent) event, or null when none is active.
    function accentColorFor(dateISO) {
        const state = getState();
        const id = state.accents?.[dateISO];
        if (!id) return null;
        const ev = state.dated.find(e => e.id === id);
        if (!ev || ev.yearly || ev.monthly || !ev.date || ev.date !== dateISO) return null;
        return effectiveColor(ev) || 'var(--cal-accent)';
    }

    function render() {
        renderedDate = fmtDateISO(new Date());
        renderHeader();
        renderGrid();
        renderLegend();
        requestAnimationFrame(renderNowLine);
    }

    function renderHeader() {
        const rangeEl = document.getElementById('cal-range');
        if (!rangeEl) return;
        const ws = getWeekStart();
        const end = new Date(ws);
        end.setDate(end.getDate() + 6);
        const mobile = window.matchMedia('(max-width: 680px)').matches;
        rangeEl.textContent = `${fmtDateHuman(ws, mobile)} — ${fmtDateHuman(end, mobile)}`;
    }

    function renderLegend() {
        const el = document.getElementById('cal-legend');
        if (!el) return;

        const state = getState();
        const ws = getWeekStart();

        const buckets = new Map();
        const addToBucket = (ev) => {
            if (!ev.template) return;
            const c = effectiveColor(ev);
            const key = c || 'default';
            if (!buckets.has(key)) buckets.set(key, new Set());
            buckets.get(key).add(ev.template);
        };

        for (let i = 0; i < 7; i++) {
            const d = new Date(ws);
            d.setDate(d.getDate() + i);
            const iso = fmtDateISO(d);
            for (const ev of state.weekly) if (eventOccursOnDate(ev, iso)) addToBucket(ev);
            for (const ev of state.dated) if (eventOccursOnDate(ev, iso)) addToBucket(ev);
        }

        if (buckets.size === 0) { el.innerHTML = ''; return; }

        const keys = [...buckets.keys()].sort((a, b) => {
            if (a === 'default') return 1;
            if (b === 'default') return -1;
            return a.localeCompare(b);
        });

        let html = '<strong>legend</strong>';
        for (const key of keys) {
            const labels = [...buckets.get(key)].sort().join(', ');
            const style = key === 'default'
                ? 'background:var(--cal-accent)'
                : `background:${key}`;
            html +=
                `<div class="cal-legend-item">` +
                    `<span class="cal-legend-swatch" style="${style}"></span>` +
                    `<span class="cal-legend-label">${labels}</span>` +
                `</div>`;
        }
        el.innerHTML = html;
    }

    function countEventsInWeek() {
        const state = getState();
        const ws = getWeekStart();
        let n = 0;
        for (let i = 0; i < 7; i++) {
            const d = new Date(ws);
            d.setDate(d.getDate() + i);
            const iso = fmtDateISO(d);
            n += state.weekly.filter(e => eventOccursOnDate(e, iso)).length;
            n += state.dated.filter(e => eventOccursOnDate(e, iso)).length;
        }
        return n;
    }

        function renderGrid() {
        const state = getState();
        const ws = getWeekStart();
        const grid = document.getElementById('cal-grid');
        const dayHead = document.getElementById('cal-day-head');
        const scrollEl = document.getElementById('cal-scroll');
        if (!grid || !dayHead || !scrollEl) return;

        const { startHour, endHour, visibleDays = [1, 2, 3, 4, 5, 6, 7] } = state.view;
        const totalHours = endHour - startHour;

        // --- Dynamic Hour Height ---
        const headH = dayHead.offsetHeight || 44;
        const availH = (scrollEl.clientHeight || 0) - headH;
        const cssBase = parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue('--cal-hour-height')
        ) || 72;
        const existingHourPx = parseFloat(
            grid.style.getPropertyValue('--cal-hour-height')
        );
        // While the phone keyboard is open, keep the hour height from before
        // it opened so a re-render (e.g. after entering a command) doesn't
        // squash the grid into the shorter viewport; only the scroll window
        // gets smaller.
        const keyboardOpen = document.body.classList.contains('is-typing-mobile');
        const hourPx = keyboardOpen && existingHourPx > 0
            ? existingHourPx
            : availH > 0
                ? Math.max(cssBase, availH / totalHours)
                : cssBase;
        const totalPx = totalHours * hourPx;

        grid.style.setProperty('--cal-hour-height', hourPx + 'px');

        // --- Dynamic Column Grid ---
        const gridCols = `var(--cal-gutter) repeat(${visibleDays.length}, minmax(var(--cal-day-column-min), 1fr))`;
        grid.style.gridTemplateColumns = gridCols;
        dayHead.style.gridTemplateColumns = gridCols;

        const dayNames = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
        const today = new Date();
        const todayISO = fmtDateISO(today);

        /* --- Pinned day headers --- */
        let headHtml = '<div class="cal-head cal-head-corner"><span class="cal-head-status" aria-hidden="true"><span class="cal-head-status-mark"></span></span></div>';
        for (const dow of visibleDays) {
            const date = new Date(ws);
            date.setDate(date.getDate() + (dow - 1)); // dow 1 = Monday
            const dateISO = fmtDateISO(date);
            const isToday = dateISO === todayISO;
            const accentColor = accentColorFor(dateISO);
            const headClasses = ['cal-head'];
            if (isToday) headClasses.push('is-today');
            if (accentColor !== null) headClasses.push('has-accent');
            const accentStyle = accentColor !== null
                ? ` style="--cal-head-accent:${accentColor}"`
                : '';
            headHtml += `<div class="${headClasses.join(' ')}"${accentStyle}>${dayNames[dow - 1]} ${fmtShortDate(date)}</div>`;
        }
        dayHead.innerHTML = headHtml;

        /* --- Grid body --- */
        let html = '<div class="cal-gutter">';
        for (let h = startHour; h < endHour; h++) {
            html += `<div class="cal-hour">${String(h).padStart(2,'0')}</div>`;
        }
        html += '</div>';

        const inWeek = countEventsInWeek();
        const emptyOverlay = inWeek === 0 ? '<div class="cal-empty">no events this week</div>' : '';

        for (let i = 0; i < visibleDays.length; i++) {
            const dow = visibleDays[i];
            const date = new Date(ws);
            date.setDate(date.getDate() + (dow - 1));
            const dateISO = fmtDateISO(date);
            const isToday = dateISO === todayISO;
            
            const events = collectEvents(dateISO);
            computeTravel(events);
            markOverlaps(events);

            html += `<div class="cal-col ${isToday ? 'is-today' : ''}" data-day="${dow}" style="height:${totalPx}px">`;
            if (i === 0 && emptyOverlay) html += emptyOverlay;
            html += `<div class="cal-nowline-clip"><div class="cal-nowline"></div></div>`;

            const cutoffMin = endHour * 60;
            for (const ev of events) {
                const topMin = ev.start - ev.travel - startHour * 60;
                const bottomMin = ev.end - startHour * 60;
                const top = topMin * (hourPx / 60);
                // Clip the event box at the view's end-hour cutoff so it no
                // longer spills below the bottom of the grid.
                const clippedBottomMin = Math.min(bottomMin, totalHours * 60);
                const height = Math.max(0, (clippedBottomMin - topMin) * (hourPx / 60));
                if (height <= 0) continue;
                if (top + height < 0) continue;
                if (top >= totalPx) continue;

                const travelPx = ev.travel * (hourPx / 60);
                const leaveBy = ev.start - ev.travel;
                const goLoc = ev.go || null;
                const color = effectiveColor(ev) || 'var(--cal-accent)';

                // Fetch items from the template for the tooltip
                let itemsHtml = '';
                if (ev.template && state.templates[ev.template]) {
                    const t = state.templates[ev.template];
                    if (t.items && t.items.length > 0) {
                        itemsHtml = `<div class="cal-event-items">items: ${t.items.join(', ')}</div>`;
                    }
                }

                // Event runs past the view cutoff with under 30 minutes of its
                // own body left to show: collapse the whole thing (including
                // the travel band) into a dark-blue "..." placeholder; full
                // details remain available on hover.
                const isCutOff = ev.end > cutoffMin;
                const visibleBodyMin = cutoffMin - ev.start;
                // "go" band hangs directly below the event body. Skip it when
                // the event runs into the view cutoff so it doesn't spill out
                // of the grid; the tooltip still carries the destination.
                const goBandPx = goLoc && ev.end < cutoffMin ? 14 : 0;
                if (isCutOff && visibleBodyMin < 30) {
                    html += `<div class="cal-event is-cutoff-placeholder" ` +
                        `style="top:${top}px;height:${height}px;` +
                        `--ev-color:${color};--ev-tooltip-top:${height}px">`;
                    html += `<div class="cal-event-cutoff-box" aria-label="${ev.name}"><span class="cal-event-cutoff-dots">...</span></div>`;
                    html += `<div class="cal-event-tooltip">`;
                    html += `<div class="cal-event-tooltip-name">${ev.name}</div>`;
                    if (travelPx > 0) {
                        html += `<div class="cal-event-tooltip-leave">leave ${fmtTime(leaveBy)}</div>`;
                    }
                    html += `<div class="cal-event-range">${fmtTime(ev.start)}–${fmtTime(ev.end)}</div>`;
                    if (goLoc) html += `<div class="cal-event-tooltip-go">go ${goLoc}</div>`;
                    if (itemsHtml) html += itemsHtml;
                    html += `</div>`;
                    html += `</div>`;
                    continue;
                }

                const durationPx = Math.max(
                    0,
                    Math.min(ev.end, cutoffMin) - ev.start
                ) * (hourPx / 60);
                const bodyHeight = height - travelPx;
                // Classify by the event's own body, not the travel band above it.
                // Otherwise a short event with a long leave-by is treated as tall
                // and its content (time, alarm) gets clipped.
                const isShort = bodyHeight < 36;
                const tooltipTop = travelPx + Math.max(bodyHeight, isShort ? 22 : 0) + goBandPx;
                const eventClasses = ['cal-event'];
                if (ev.isOverlapping) eventClasses.push('is-overlapping');
                if (ev.dnb === true) eventClasses.push('is-dnb');
                if (isShort) eventClasses.push('is-short');
                if (bodyHeight < 42) eventClasses.push('is-stacked-time-too-short');
                const cls = eventClasses.join(' ');

                html += `<div class="${cls}" style="top:${top}px;height:${height + goBandPx}px;` +
                    `--ev-color:${color};--ev-travel-height:${travelPx}px;` +
                    `--ev-duration-height:${durationPx}px;--ev-tooltip-top:${tooltipTop}px">`;
                if (travelPx > 0) {
                    html += `<div class="cal-event-travel" style="height:${travelPx}px">`;
                    html += `<span class="cal-event-travel-label">leave ${fmtTime(leaveBy)}</span>`;
                    html += `</div>`;
                }
                
                html += `<div class="cal-event-body">`;
                const alarmOn = ev.kind === 'weekly'
                    ? ev.alarms?.[dow] === true
                    : ev.alarm === true;
                html += `<button class="cal-alarm ${alarmOn ? 'is-on' : ''}" ` +
                    `type="button" data-event-id="${ev.id}" data-event-day="${dow}" ` +
                    `data-event-date="${dateISO}" aria-label="${alarmOn ? 'disable' : 'enable'} alarm" ` +
                    `title="${alarmOn ? 'disable' : 'enable'} alarm"></button>`;
                html += `<div class="cal-event-header">`;
                html += `<span class="cal-event-name">${ev.name}</span>`;
                html += `<span class="cal-event-time">${fmtTime(ev.start)}</span>`;
                html += `</div>`;
                html += `</div>`;
                if (goBandPx > 0) {
                    html += `<div class="cal-event-go" style="height:${goBandPx}px">` +
                        `<span class="cal-event-go-label">go ${goLoc}</span></div>`;
                }
                html += `<div class="cal-event-tooltip">`;
                html += `<div class="cal-event-tooltip-name">${ev.name}</div>`;
                if (travelPx > 0) {
                    html += `<div class="cal-event-tooltip-leave">leave ${fmtTime(leaveBy)}</div>`;
                }
                html += `<div class="cal-event-range">${fmtTime(ev.start)}–${fmtTime(ev.end)}</div>`;
                if (goLoc) html += `<div class="cal-event-tooltip-go">go ${goLoc}</div>`;
                if (itemsHtml) html += itemsHtml;
                html += `</div>`;
                html += `</div>`;
            }

            html += '</div>';
        }

        grid.innerHTML = html;
        grid.onpointerover = (event) => {
            const eventEl = event.target.closest('.cal-event');
            if (!eventEl || !grid.contains(eventEl)) return;
            if (eventEl.contains(event.relatedTarget)) return;
            placeTooltip(eventEl, scrollEl, dayHead);
        };
        if (!tooltipScrollBound) {
            tooltipScrollBound = true;
            scrollEl.addEventListener('scroll', () => {
                const hovered = grid.querySelector('.cal-event:hover');
                if (hovered) placeTooltip(hovered, scrollEl, dayHead);
            }, { passive: true });
        }
        grid.onclick = (event) => {
            const button = event.target.closest('.cal-alarm');
            if (!button) return;

            const eventId = button.dataset.eventId;
            const dow = Number(button.dataset.eventDay);
            const state = getState();
            const source = [...state.weekly, ...state.dated].find(ev => ev.id === eventId);
            if (!source) return;

            if (source.days) {
                if (!source.alarms) source.alarms = {};
                source.alarms[dow] = source.alarms[dow] !== true;
                if (!source.alarms[dow]) delete source.alarms[dow];
            } else {
                source.alarm = source.alarm !== true;
            }
            save();
            render();
        };
    }

    function collectEvents(dateISO) {
        const state = getState();
        const out = [];
        const overriddenIds = state.overrides?.[dateISO] || [];
        const lengthOverrides = state.lengthOverrides?.[dateISO] || {};
        const resolve = (ev, kind) => {
            const resolved = { ...ev, kind };
            const template = ev.template && state.templates[ev.template];
            if (template) {
                resolved.location = template.location;
                resolved.color = template.color;
                resolved.end = ev.start + (ev.duration ?? template.duration);
                if (template.dnb === true) resolved.dnb = true;
            }
            const lengthOverride = lengthOverrides[ev.id];
            if (typeof lengthOverride === 'number') {
                resolved.end = ev.start + lengthOverride;
            } else if (lengthOverride &&
                Number.isFinite(lengthOverride.start) &&
                Number.isFinite(lengthOverride.end)) {
                resolved.start = lengthOverride.start;
                resolved.end = lengthOverride.end;
            }
            return resolved;
        };
        
        for (const ev of state.weekly) {
            if (eventOccursOnDate(ev, dateISO) && !overriddenIds.includes(ev.id)) {
                out.push(resolve(ev, 'weekly'));
            }
        }
        for (const ev of state.dated) {
            if (eventOccursOnDate(ev, dateISO) &&
                (!(ev.yearly || ev.monthly) || !overriddenIds.includes(ev.id))) {
                out.push(resolve(ev, ev.monthly ? 'monthly' : ev.yearly ? 'yearly' : 'dated'));
            }
        }
        out.sort((a, b) => {
            if (a.start !== b.start) return a.start - b.start;
            const aRecurring = a.kind === 'weekly' || a.kind === 'monthly' || a.kind === 'yearly';
            const bRecurring = b.kind === 'weekly' || b.kind === 'monthly' || b.kind === 'yearly';
            if (aRecurring !== bRecurring) return aRecurring ? -1 : 1;
            return (b.end - b.start) - (a.end - a.start);
        });
        return out;
    }

    function computeTravel(events) {
        let prevLoc = 'dorm';
        for (const ev of events) {
            ev.travel = getDistance(prevLoc, ev.location);
            // `go` is where we head after the event, so it becomes the origin
            // for travel to the next event.
            prevLoc = ev.go || ev.location;
        }
    }

    function markOverlaps(events) {
        for (let i = 0; i < events.length; i++) {
            events[i].isOverlapping = false;
            for (let j = 0; j < events.length; j++) {
                if (i === j) continue;
                const a = events[i], b = events[j];
                const aStart = a.start - a.travel, aEnd = a.end;
                const bStart = b.start - b.travel, bEnd = b.end;
                if (aStart < bEnd && bStart < aEnd) { events[i].isOverlapping = true; break; }
            }
        }
    }

    function renderNowLine() {
        const state = getState(); // <--- This was missing!
        const now = new Date();
        const todayISO = fmtDateISO(now);

        const todayDow = now.getDay() === 0 ? 7 : now.getDay();
        
        const visibleDays = state.view.visibleDays || [1,2,3,4,5,6,7];
        if (!visibleDays.includes(todayDow)) return;
        // Catch midnight rollover and redraw the grid
        if (renderedDate && renderedDate !== todayISO) {
            render(); 
            return;
        }

        const hours = now.getHours();
        const minutes = now.getMinutes();
        const seconds = now.getSeconds();
        
        const currentMinutes = hours * 60 + minutes;
        const { startHour, endHour } = state.view;
        
        const line = document.querySelector('.cal-col.is-today .cal-nowline');
        if (!line) return;

        // Hide if current time is outside the visible hours
        if (currentMinutes < startHour * 60 || currentMinutes > endHour * 60) {
            line.style.display = 'none';
            return;
        }

        // Include seconds for continuous, smooth movement
        const totalMinutes = currentMinutes + seconds / 60;
        const grid = document.getElementById('cal-grid');
        const hourPx = parseFloat(
            grid?.style.getPropertyValue('--cal-hour-height') ||
            getComputedStyle(document.documentElement).getPropertyValue('--cal-hour-height')
        ) || 72;
        
        const top = (totalMinutes - startHour * 60) * (hourPx / 60);
        line.style.display = 'block';
        line.style.top = top + 'px';
    }

    function placeTooltip(eventEl, scrollEl, dayHead) {
        const tooltip = eventEl.querySelector('.cal-event-tooltip');
        if (!tooltip) return;

        // Reset to the default (below) placement before measuring.
        eventEl.classList.remove('is-tooltip-above', 'is-tooltip-inside');
        let forced = false;
        if (!tooltip.offsetHeight) {
            // Measure even if the hover style has not applied yet.
            tooltip.style.display = 'block';
            forced = true;
        }
        const tipHeight = tooltip.offsetHeight;
        if (!tipHeight) {
            if (forced) tooltip.style.display = '';
            return;
        }

        const evRect = eventEl.getBoundingClientRect();
        const scrollRect = scrollEl.getBoundingClientRect();
        const headRect = dayHead ? dayHead.getBoundingClientRect() : scrollRect;

        // Keep the tooltip strictly inside the scroller's visible width so a
        // tooltip on an edge column doesn't create horizontal overflow (which
        // would add scrollbars and in turn steal height).
        const scrollContentLeft = scrollRect.left + scrollEl.clientLeft;
        const scrollContentRight = scrollContentLeft + scrollEl.clientWidth;
        tooltip.style.maxWidth = `${Math.max(0, scrollEl.clientWidth - 4)}px`;
        const tipWidth = tooltip.offsetWidth;
        const margin = 2;
        let tipLeft = 0;
        if (evRect.left + tipWidth > scrollContentRight - margin) {
            tipLeft = scrollContentRight - margin - tipWidth - evRect.left;
        }
        if (evRect.left + tipLeft < scrollContentLeft + margin) {
            tipLeft = scrollContentLeft + margin - evRect.left;
        }
        tooltip.style.left = `${tipLeft}px`;

        const gridEl = eventEl.closest('.cal-grid');
        const gridBottom = gridEl ? gridEl.getBoundingClientRect().bottom : scrollRect.bottom;
        const bottomLimit = Math.min(scrollRect.bottom, gridBottom);
        const spaceBelow = bottomLimit - (evRect.top + tooltip.offsetTop);
        const spaceAbove = evRect.top - Math.max(scrollRect.top, headRect.bottom);
        const gap = 4;

        if (spaceBelow >= tipHeight + gap) {
            if (forced) tooltip.style.display = '';
            return;
        }
        if (spaceAbove >= tipHeight + gap) {
            eventEl.classList.add('is-tooltip-above');
        } else {
            eventEl.classList.add('is-tooltip-inside');
        }
        if (forced) tooltip.style.display = '';
    }

    function scrollToNow() {
        const state = getState();
        const scroll = document.getElementById('cal-scroll');
        if (!scroll) return;
        const now = new Date();
        const minutes = now.getHours() * 60 + now.getMinutes();
        const { startHour } = state.view;
        const hourPx = parseFloat(
            document.getElementById('cal-grid')?.style.getPropertyValue('--cal-hour-height') ||
            getComputedStyle(document.documentElement).getPropertyValue('--cal-hour-height')
        ) || 72;
        const target = (minutes - startHour * 60) * (hourPx / 60) - scroll.clientHeight / 2;
        scroll.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
    }

    return {
        render,
        renderNowLine,
        scrollToNow,
    };
})();