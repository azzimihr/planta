/* --- Calendar UI: init, navigation, import/export, public surface --- */

(() => {
    const {
        VERSION, replaceState, captureUndo, save, getState, getMondayOf,
        getWeekStart, setWeekStart, fmtDateISO,
    } = Calendar;

    const render = Calendar.render.render;
    const renderNowLine = Calendar.render.renderNowLine;
    const scrollToNow = Calendar.render.scrollToNow;

    function shiftWeek(delta) {
        const grid = document.getElementById('cal-grid');
        const rangeEl = document.getElementById('cal-range');
        grid?.classList.add('is-switching');
        const exitClass = delta > 0 ? 'range-exit-left' : 'range-exit-right';
        const enterClass = delta > 0 ? 'range-enter-right' : 'range-enter-left';
        rangeEl?.classList.add(exitClass);
        setTimeout(() => {
            const ws = getWeekStart();
            ws.setDate(ws.getDate() + delta * 7);
            render();
            grid?.classList.remove('is-switching');
            rangeEl?.classList.remove('range-exit-left', 'range-exit-right');
            rangeEl?.classList.add(enterClass);
            setTimeout(() => rangeEl?.classList.remove(enterClass), 120);
        }, 200);
    }

    function goToday() {
        setWeekStart(getMondayOf(new Date()));
        render();
    }

    function flashError() {
        const panel = document.querySelector('.cal-panel');
        if (!panel) return;
        panel.classList.remove('flash-error');
        void panel.offsetWidth;
        panel.classList.add('flash-error');
        setTimeout(() => panel.classList.remove('flash-error'), 500);
    }

    function updateUnsavedIndicator() {
        document.body.classList.toggle('has-unsynced-changes', Calendar.hasUnsyncedChanges());
    }

    function exportJSON() {
        const state = getState();
        const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `calendar-${fmtDateISO(new Date())}.json`;
        a.click();
        URL.revokeObjectURL(url);
    }

    function importJSON(file) {
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const parsed = JSON.parse(reader.result);
                if (!parsed || parsed.version !== VERSION) throw new Error('bad data');
                captureUndo();
                replaceState(parsed);
                save();
                goToday();
                window.devConsole.print('imported.');
            } catch (e) {
                window.devConsole.print('bad data', 'error');
            }
        };
        reader.readAsText(file);
    }

    function goHome() {
        if (window.PlantaNav?.home) {
            window.PlantaNav.home();
            return;
        }
        document.body.classList.remove('view-calendar', 'view-goals');
        document.body.classList.add('view-home');
    }

    function init() {
        Calendar.load();
        window.addEventListener('calendar-sync-state-change', updateUnsavedIndicator);
        updateUnsavedIndicator();
        setWeekStart(getMondayOf(new Date()));

        document.getElementById('cal-prev').addEventListener('click', () => shiftWeek(-1));
        document.getElementById('cal-next').addEventListener('click', () => shiftWeek(1));
        document.getElementById('cal-today').addEventListener('click', () => { goToday(); scrollToNow(); });
        document.getElementById('cal-back').addEventListener('click', goHome);
        document.getElementById('cal-export').addEventListener('click', exportJSON);
        const connectButton = document.getElementById('cal-firebase-connect');
        const firebaseButtons = [
            document.getElementById('cal-firebase-export'),
            document.getElementById('cal-firebase-import'),
            document.getElementById('cal-firebase-disconnect'),
        ];
        function setFirebaseConnected(connected) {
            connectButton.hidden = connected;
            firebaseButtons.forEach(button => { button.hidden = !connected; });
        }
        function runFirebaseSync(action, successMessage) {
            const buttons = firebaseButtons.slice(0, 2);
            if (document.body.classList.contains('is-firebase-syncing')) return;
            buttons.forEach(button => { button.disabled = true; });
            document.body.classList.add('is-firebase-syncing');
            Promise.resolve()
                .then(action)
                .then(() => window.devConsole.print(successMessage))
                .catch(error => {
                    window.devConsole.print(error.message || String(error), 'error');
                    flashError();
                })
                .finally(() => {
                    document.body.classList.remove('is-firebase-syncing');
                    buttons.forEach(button => { button.disabled = false; });
                });
        }

        setFirebaseConnected(false);
        connectButton.disabled = true;
        Calendar.firebase.restoreConnection()
            .then(connected => {
                setFirebaseConnected(connected);
                if (!connected) return;
                return Calendar.firebase.startupCheck().catch(error => {
                    window.devConsole.print(error.message || String(error), 'error');
                });
            })
            .catch(error => {
                window.devConsole.print(error.message || String(error), 'error');
            })
            .finally(() => { connectButton.disabled = false; });

        // Block navigation while there are unsaved changes and Firebase is
        // authenticated. Browsers show their own generic confirmation message.
        window.addEventListener('beforeunload', (event) => {
            if (!Calendar.hasUnsyncedChanges() || !Calendar.firebase.isConnected()) return;
            event.preventDefault();
            event.returnValue = '';
        });

        connectButton.addEventListener('click', () => {
            connectButton.disabled = true;
            Calendar.firebase.connect()
                .then(connected => {
                    if (!connected) return;
                    setFirebaseConnected(true);
                    window.devConsole.print('Firebase connected.');
                })
                .catch(error => {
                    window.devConsole.print(error.message || String(error), 'error');
                    flashError();
                })
                .finally(() => { connectButton.disabled = false; });
        });

        document.getElementById('cal-firebase-export').addEventListener('click', () => {
            runFirebaseSync(
                () => Calendar.firebase.exportState(),
                'Firebase export complete.'
            );
        });
        document.getElementById('cal-firebase-import').addEventListener('click', () => {
            runFirebaseSync(
                () => Calendar.firebase.importState(),
                'Firebase import complete.'
            );
        });
        document.getElementById('cal-firebase-disconnect').addEventListener('click', () => {
            Calendar.firebase.disconnect()
                .then(() => {
                    setFirebaseConnected(false);
                    window.devConsole.print('Firebase disconnected. Calendar data was kept locally.');
                })
                .catch(error => {
                    window.devConsole.print(error.message || String(error), 'error');
                    flashError();
                });
        });
        document.getElementById('cal-dump').addEventListener('click', () => {
            if (window.confirm("are you sure you want to delete ALL calendar data? this can be undone with 'undo'.")) {
                Calendar.cmd.dumpAll();
                window.devConsole.print('all data dumped.'); // Optional: print to console so you see it
            }
        });

        const importInput = document.createElement('input');
        importInput.type = 'file';
        importInput.accept = 'application/json,.json';
        importInput.addEventListener('change', () => {
            if (importInput.files[0]) importJSON(importInput.files[0]);
            importInput.value = '';
        });
        document.getElementById('cal-import').addEventListener('click', () => importInput.click());

        render();
        setInterval(renderNowLine, 1000);

        // On mobile, shrink .cal-main so that scrolling to the bottom of the
        // grid reveals the whole sidebar (home + menu toggle + legend) along
        // with the grid. Measure from the sidebar's top to the top of
        // .cal-main, excluding the separator border.
        const calMain = document.querySelector('.cal-main');
        const calSide = document.querySelector('.cal-side');
        function syncSideOffset() {
            if (!calSide || !calMain) return;
            // Use the exact measured gap so sidebar + grid add up to exactly
            // one viewport. Subtracting the border (or rounding up) leaves an
            // extra pixel of page scroll.
            const distance = calMain.getBoundingClientRect().top -
                calSide.getBoundingClientRect().top;
            document.documentElement.style.setProperty(
                '--mobile-side-offset',
                `${Math.max(0, distance)}px`
            );
        }
        if (calSide && calMain) {
            if ('ResizeObserver' in window) {
                new ResizeObserver(syncSideOffset).observe(calSide);
            }
            window.addEventListener('resize', syncSideOffset);
            syncSideOffset();
        }

        // Mobile menu option: hide/show the legend. Remembered across visits.
        const LEGEND_HIDDEN_KEY = 'planta.calendar.legendHidden';
        const legendToggle = document.getElementById('cal-legend-toggle');
        const calendarView = document.getElementById('view-calendar');
        if (legendToggle && calendarView) {
            const applyLegendHidden = hidden => {
                calendarView.classList.toggle('is-legend-hidden', hidden);
                legendToggle.textContent = hidden ? 'show legend' : 'hide legend';
                // Re-measure the sidebar and redraw the grid (its hour height
                // is computed from the scroll area height at render time) so
                // it grows/shrinks immediately without a reload.
                syncSideOffset();
                render();
                requestAnimationFrame(() => {
                    syncSideOffset();
                    render();
                });
            };
            let legendHidden = false;
            try {
                legendHidden = localStorage.getItem(LEGEND_HIDDEN_KEY) === 'true';
            } catch (_) {}
            applyLegendHidden(legendHidden);
            legendToggle.addEventListener('click', () => {
                legendHidden = !legendHidden;
                applyLegendHidden(legendHidden);
                try {
                    localStorage.setItem(LEGEND_HIDDEN_KEY, String(legendHidden));
                } catch (_) {}
            });
        }

        // Mobile-only dropdown: collapse the secondary buttons under one toggle.
        const sideToggle = document.getElementById('cal-side-toggle');
        const sideMenu = document.getElementById('cal-side-menu');
        if (sideToggle && sideMenu) {
            const setMenuOpen = open => {
                if (open && calSide) {
                    // Overlay the dropdown just below the toggle, right-aligned.
                    const sideRect = calSide.getBoundingClientRect();
                    const toggleRect = sideToggle.getBoundingClientRect();
                    sideMenu.style.top = `${Math.ceil(
                        toggleRect.bottom - sideRect.top + 4
                    )}px`;
                }
                sideMenu.classList.toggle('is-open', open);
                sideToggle.setAttribute('aria-expanded', String(open));
                syncSideOffset();
            };
            sideToggle.addEventListener('click', () => {
                setMenuOpen(!sideMenu.classList.contains('is-open'));
            });
            sideMenu.addEventListener('click', event => {
                if (event.target.closest('.cal-side-btn')) setMenuOpen(false);
            });
            document.addEventListener('pointerdown', event => {
                if (!sideMenu.classList.contains('is-open')) return;
                if (sideMenu.contains(event.target) || sideToggle.contains(event.target)) return;
                setMenuOpen(false);
            });
            window.addEventListener('resize', () => {
                if (sideMenu.classList.contains('is-open')) setMenuOpen(true);
            });
        }

        // Track the visual viewport so the phone layout follows the on-screen
        // keyboard. --mobile-visual-height/top are used by the mobile CSS to
        // keep the calendar, weekday header and console input on screen above
        // the keyboard instead of letting them scroll out of view.
        const visualViewport = window.visualViewport;
        // Remember the keyboard-closed height/width. A real on-screen keyboard
        // shows up as the visual viewport shrinking while the command input is
        // focused on a phone; desktop focus (no keyboard) never triggers it.
        let baselineHeight = visualViewport?.height || window.innerHeight;
        let baselineWidth = visualViewport?.width || window.innerWidth;
        function syncVisualViewport() {
            if (!visualViewport) return;
            if (visualViewport.width !== baselineWidth) {
                baselineWidth = visualViewport.width;
                baselineHeight = visualViewport.height;
            }
            document.documentElement.style.setProperty(
                '--mobile-visual-height',
                `${visualViewport.height}px`
            );
            document.documentElement.style.setProperty(
                '--mobile-visual-top',
                `${visualViewport.offsetTop}px`
            );
            const activeInput =
                document.activeElement?.classList.contains('mobile-console-input');
            if (!activeInput && visualViewport.height > baselineHeight) {
                baselineHeight = visualViewport.height;
            }
            const keyboardOpen = Boolean(
                activeInput &&
                window.matchMedia('(max-width: 680px)').matches &&
                visualViewport.height < baselineHeight - 120
            );
            document.body.classList.toggle('is-typing-mobile', keyboardOpen);
            // While typing a command, keep the page pinned at the top so the
            // weekday/date row cannot be pushed off screen by the keyboard.
            if (activeInput && window.scrollY !== 0) {
                window.scrollTo(0, 0);
            }
        }
        if (visualViewport) {
            visualViewport.addEventListener('resize', syncVisualViewport);
            visualViewport.addEventListener('scroll', syncVisualViewport);
            syncVisualViewport();
        }

        // Focusing the phone command box: make sure the page is scrolled to
        // the top of the calendar; the viewport resize caused by the on-screen
        // keyboard toggles `is-typing-mobile` once it actually appears.
        const mobileConsoleInput = document.querySelector('.mobile-console-input');
        if (mobileConsoleInput) {
            mobileConsoleInput.addEventListener('focus', () => {
                syncVisualViewport();
                if (calSide && calMain) syncSideOffset();
                window.scrollTo(0, 0);
                requestAnimationFrame(() => {
                    syncVisualViewport();
                    if (calSide && calMain) syncSideOffset();
                    window.scrollTo(0, 0);
                });
            });
            mobileConsoleInput.addEventListener('blur', () => {
                document.body.classList.remove('is-typing-mobile');
                requestAnimationFrame(syncVisualViewport);
            });
        }

        let resizeTimer = null;
        let lastViewportWidth = window.innerWidth;
        const handleViewportResize = () => {
            const width = window.innerWidth;
            // On phones, a height-only change is the keyboard opening/closing:
            // keep the grid's hour height as-is and just shrink the scroll
            // window. Only re-render for real width/orientation changes.
            if (
                window.matchMedia('(max-width: 680px)').matches &&
                width === lastViewportWidth
            ) return;
            lastViewportWidth = width;
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => render(), 120);
        };
        window.addEventListener('resize', handleViewportResize);

        // Press q or Escape to return home (unless the console is active).
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'q' && e.key !== 'Q' && e.key !== 'Escape') return;
            if (!document.body.classList.contains('view-calendar')) return;
            if (window.devConsole?.pendingPrompt) return;
            const active = document.activeElement;
            if (active && (
                window.devConsole?.contains(active) ||
                active.classList.contains('mobile-console-input')
            )) return;
            if (e.key === 'Escape') e.preventDefault();
            goHome();
        });

        // Typing a command while the calendar is open immediately summons the
        // console with that first character already entered. Mobile has its own
        // inline console input, so this only applies to the desktop console.
        document.addEventListener('keydown', (e) => {
            if (!document.body.classList.contains('view-calendar')) return;
            if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
            if (!/^[a-z0-9_.#,+-]$/i.test(e.key)) return;
            if (e.key === 'q' || e.key === 'Q') return;
            const dc = window.devConsole;
            if (!dc || dc.pendingPrompt) return;
            // The inline mobile console row is visible: leave typing to it.
            if (dc.mobileInputEl && dc.mobileInputEl.offsetParent !== null) return;

            const active = document.activeElement;
            if (active && dc.contains(active)) return;

            e.preventDefault();
            const input = dc.inputEl;
            if (!input) return;
            if (!dc.isOpen) {
                dc.toggle(true);
                input.value = e.key;
                input.focus({ preventScroll: true });
                if (input.setSelectionRange) input.setSelectionRange(1, 1);
                return;
            }
            const start = input.selectionStart ?? input.value.length;
            const end = input.selectionEnd ?? start;
            input.value = input.value.slice(0, start) + e.key + input.value.slice(end);
            const caret = start + e.key.length;
            input.focus({ preventScroll: true });
            if (input.setSelectionRange) input.setSelectionRange(caret, caret);
        });
    }

    function show() {
        document.body.classList.remove('view-home', 'view-goals');
        document.body.classList.add('view-calendar');
        setWeekStart(getMondayOf(new Date()));
        render();
        setTimeout(scrollToNow, 480);
    }

    Calendar.init     = init;
    Calendar.show     = show;
    Calendar.flashError = flashError;
    Calendar.exportJSON = exportJSON;
    Calendar.importJSON = importJSON;
    Calendar.goToday  = goToday;
    Calendar.shiftWeek = shiftWeek;
})();