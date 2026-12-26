// Block the browser context menu everywhere; custom right-click actions can
// be layered on this listener later.
document.addEventListener('contextmenu', (event) => event.preventDefault());

document.addEventListener('DOMContentLoaded', () => {
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./sw.js')
            .catch(error => console.error('[pwa] service worker registration failed', error));
    }

    // --- Live Clock ---
    const clockElement = document.getElementById('clock');
    function updateTime() {
        const now = new Date();
        clockElement.textContent = now.toLocaleTimeString('en-US', {
            hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit'
        });
    }
    updateTime();
    setInterval(updateTime, 1000);

    // --- Floaty Physics Engine ---
    const shards = document.querySelectorAll('.menu-shard');
    const mobileViewport = window.matchMedia('(max-width: 680px)');

    let mouseX = 0, mouseY = 0;
    let targetX = 0, targetY = 0;

    window.addEventListener('mousemove', (e) => {
        targetX = (e.clientX / window.innerWidth - 0.5) * 2;
        targetY = (e.clientY / window.innerHeight - 0.5) * 2;
    });

    shards.forEach((shard, i) => {
        shard.dataset.offset = i * 2.5;
        shard.dataset.hover = 'false';
        const style = window.getComputedStyle(shard);
        let baseRot = style.getPropertyValue('--rot') || '0deg';
        shard.dataset.baseRot = parseFloat(baseRot);
        shard.dataset.currentScale = 1.0;
        shard.addEventListener('mouseenter', () => shard.dataset.hover = 'true');
        shard.addEventListener('mouseleave', () => shard.dataset.hover = 'false');
        shard.addEventListener('click', () => {
            console.log(`[system] initiating: ${shard.dataset.target}`);
        });
    });

    let shardAnimationActive = false;
    let shardTimerId = 0;
    let shardFrameId = 0;

    function animateShards(timestamp) {
        if (!document.body.classList.contains('view-home') || mobileViewport.matches) return;

        mouseX += (targetX - mouseX) * 0.05;
        mouseY += (targetY - mouseY) * 0.05;
        const t = timestamp * 0.001;

        shards.forEach(shard => {
            const offset = parseFloat(shard.dataset.offset);
            const hovered = shard.dataset.hover === 'true';
            const baseRot = parseFloat(shard.dataset.baseRot);

            const floatX = Math.sin(t * 1.1 + offset) * 25;
            const floatY = Math.cos(t * 1.4 + offset) * 35;
            const floatRot = Math.sin(t * 0.8 + offset) * 8;
            const parX = mouseX * -45;
            const parY = mouseY * -45;
            const targetScale = hovered ? 1.12 : 1.0;
            const hoverWobble = hovered ? Math.sin(t * 3) * 1.5 : 0;
            const hoverPulse = hovered ? Math.sin(t * 2) * 0.01 : 0;

            shard.dataset.currentScale = parseFloat(shard.dataset.currentScale) +
                (targetScale - parseFloat(shard.dataset.currentScale)) * 0.15;
            const currentScale = parseFloat(shard.dataset.currentScale) + hoverPulse;
            const finalRot = baseRot + floatRot + hoverWobble;
            shard.style.transform =
                `translate3d(${floatX + parX}px, ${floatY + parY}px, 0) rotate(${finalRot}deg) scale(${currentScale})`;
        });
    }

    function scheduleShardAnimation() {
        if (!shardAnimationActive || shardTimerId || shardFrameId) return;
        shardTimerId = window.setTimeout(() => {
            shardTimerId = 0;
            shardFrameId = requestAnimationFrame(timestamp => {
                shardFrameId = 0;
                if (!shardAnimationActive) return;
                animateShards(timestamp);
                scheduleShardAnimation();
            });
        }, 1000 / 48);
    }

    function updateShardAnimation() {
        const shouldAnimate = !mobileViewport.matches
            && document.body.classList.contains('view-home')
            && document.visibilityState !== 'hidden';

        if (!shouldAnimate) {
            shardAnimationActive = false;
            window.clearTimeout(shardTimerId);
            shardTimerId = 0;
            if (shardFrameId) cancelAnimationFrame(shardFrameId);
            shardFrameId = 0;
            if (mobileViewport.matches)
                shards.forEach(shard => shard.style.transform = 'none');
            return;
        }

        if (shardAnimationActive) return;
        shardAnimationActive = true;
        scheduleShardAnimation();
    }

    mobileViewport.addEventListener('change', updateShardAnimation);
    document.addEventListener('visibilitychange', updateShardAnimation);
    new MutationObserver(updateShardAnimation).observe(document.body, {
        attributes: true,
        attributeFilter: ['class'],
    });
    updateShardAnimation();

    // --- Backtick hint opens console ---
    document.getElementById('kbd-console')?.addEventListener('click', () => {
        window.devConsole?.toggle();
    });

    // --- Shard → view wiring ---
    document.querySelectorAll('.menu-shard').forEach(shard => {
        shard.addEventListener('click', () => {
            if (shard.dataset.target === 'calendar') window.PlantaNav?.navigate('calendar');
            if (shard.dataset.target === 'goals') window.PlantaNav?.navigate('goals');
            if (shard.dataset.target === 'terminal') window.devConsole?.toggle();
        });
    });

    // --- Calendar command registration ---
    Goals.init();
    GoalsUI.init();
    Calendar.init();
    const dc = window.devConsole;
    dc.beginTransaction = () => Calendar.beginTransaction();
    dc.commitTransaction = tx => Calendar.commitTransaction(tx);
    dc.rollbackTransaction = tx => Calendar.rollbackTransaction(tx);

    // --- Screen routing: one hash per screen, phone Back returns home ---
    // Home is the base history entry; entering a screen pushes an entry, and
    // the on-screen home button / Escape acts like browser Back. State inside
    // the views is untouched (calendar/goals data lives in storage/cloud).
    const SCREEN_HASH = { home: '#home', calendar: '#calendar', goals: '#tasks' };
    const HASH_SCREEN = {
        '#home': 'home',
        '#calendar': 'calendar',
        '#tasks': 'goals',
        '#goals': 'goals',
    };
    let currentScreen = 'home';

    function screenForHash(hash) {
        return HASH_SCREEN[hash] || 'home';
    }

    function applyScreen(screen) {
        currentScreen = screen;
        if (screen === 'calendar') {
            Calendar.show();
            return;
        }
        document.body.classList.remove('is-typing-mobile');
        if (screen === 'goals') {
            GoalsUI.show();
            return;
        }
        GoalsUI.hide();
    }

    function navigate(screen) {
        if (!SCREEN_HASH[screen] || screen === currentScreen) return;
        history.pushState({ screen }, '', SCREEN_HASH[screen]);
        applyScreen(screen);
    }

    function goHomeNav() {
        if (currentScreen !== 'home' && history.state?.screen === currentScreen) {
            history.back();
            return;
        }
        history.replaceState({ screen: 'home' }, '', SCREEN_HASH.home);
        applyScreen('home');
    }

    window.PlantaNav = { navigate, home: goHomeNav };

    window.addEventListener('popstate', () => {
        const screen = screenForHash(location.hash);
        if (screen !== currentScreen) applyScreen(screen);
    });
    window.addEventListener('hashchange', () => {
        const screen = screenForHash(location.hash);
        if (screen !== currentScreen) applyScreen(screen);
    });

    // Seed history so Back from a screen always lands on home, even when the
    // page was opened directly on #calendar or #tasks.
    const initialScreen = screenForHash(location.hash);
    history.replaceState({ screen: 'home' }, '', SCREEN_HASH.home);
    if (initialScreen !== 'home') {
        history.pushState({ screen: initialScreen }, '', SCREEN_HASH[initialScreen]);
    }
    applyScreen(initialScreen);


    const run = (fn) => (...args) => {
        try {
            fn(...args);
        } catch (e) {
            dc.print(e?.message || String(e), 'error');
            Calendar.flashError();
        }
    };

    const printDispatch = run((...args) => {
        const usage = 'usage: print event [name] | template [name] | distances';
        if (args.length < 1 || args.length > 2)
            throw new Calendar.ParseError(usage);

        const [target, name] = args;
        if (['e', 'ev', 'event', 'events'].includes(target)) {
            if (name === undefined) Calendar.cmd.printAllEvents();
            else Calendar.cmd.printEvent(name);
        } else if (['t', 'temp', 'template', 'templates'].includes(target)) {
            if (name === undefined) Calendar.cmd.printAllTemplates();
            else Calendar.cmd.printTemplate(name);
        } else if (['d', 'dist', 'distance', 'distances'].includes(target)) {
            if (name !== undefined) throw new Calendar.ParseError(usage);
            Calendar.cmd.printDistances();
        } else {
            throw new Calendar.ParseError(usage);
        }
    });

    dc.registerCommand('and', () => {});
    dc.registerCommand('distance', run((...a) => Calendar.cmd.addDistance(a)));
    dc.registerCommand('template', run((...a) => Calendar.cmd.addTemplate(a)));
    dc.registerCommand('add',      run((...a) => Calendar.cmd.addEvent(a)));
    dc.registerCommand('a', run((...a) => Calendar.cmd.addCompact(a)));
    dc.registerCommand('addt',     run((...a) => Calendar.cmd.addTemplated(a)));
    dc.registerCommand('t',        run((...a) => Calendar.cmd.addTemplatedCompact(a)));
    dc.registerCommand('item',     run((...a) => Calendar.cmd.item(a)));
    dc.registerCommand('length',   run((...a) => Calendar.cmd.setLength(a)));
    dc.registerCommand('len',      run((...a) => Calendar.cmd.setLength(a)));
    dc.registerCommand('retime',   run((...a) => Calendar.cmd.setLength(a)));
    dc.registerCommand('tlen',     run((...a) => Calendar.cmd.setTemplateLength(a)));
    dc.registerCommand('tlength',  run((...a) => Calendar.cmd.setTemplateLength(a)));
    dc.registerCommand('color',    run((...a) => Calendar.cmd.setEventColor(a)));
    dc.registerCommand('rgb',      run((...a) => Calendar.cmd.setEventColor(a)));
    dc.registerCommand('col',      run((...a) => Calendar.cmd.setEventColor(a)));
    dc.registerCommand('dnb',      run((...a) => Calendar.cmd.toggleTemplateDnb(a)));
    dc.registerCommand('dnbe',     run((...a) => Calendar.cmd.toggleEventDnb(a)));
    dc.registerCommand('stop',     run((...a) => Calendar.cmd.stopEvent(a)));

    dc.registerCommand('del', run((...a) => {
        Calendar.cmd.deleteTemplate(a);
        syncPrivilegedCommands();
    }));
    dc.registerCommand('mvt', run((...a) => renameTemplateCommand(a)));
    dc.registerCommand('rename', run((...a) => renameTemplateCommand(a)));
    dc.registerCommand('rm',  run((...a) => Calendar.cmd.deleteEvent(a)));
    dc.registerCommand('detach', run((...a) => Calendar.cmd.detachEvent(a)));
    dc.registerCommand('reattach', run((...a) => Calendar.cmd.reattachEvent(a)));
    dc.registerCommand('retach', run((...a) => Calendar.cmd.reattachEvent(a)));

    dc.registerCommand('merge',  run((...a) => Calendar.cmd.mergeEvents(a)));
    dc.registerCommand('mv',     run((...a) => Calendar.cmd.moveEvent(a)));
    dc.registerCommand('mvloc',  run((...a) => Calendar.cmd.renameLocation(a)));
    dc.registerCommand('mvl',    run((...a) => Calendar.cmd.renameLocation(a)));
    dc.registerCommand('accent', run((...a) => Calendar.cmd.setAccent(a)));
    dc.registerCommand('go',     run((...a) => Calendar.cmd.setGo(a)));

    dc.registerCommand('print', printDispatch);
    dc.registerCommand('list',  printDispatch);
    dc.registerCommand('ls',    printDispatch);
    dc.registerCommand('p',     printDispatch);

    dc.registerCommand('view', run((range) => Calendar.cmd.setView(range || '7-19')));
    dc.registerCommand('time', run((range) => Calendar.cmd.setView(range || '7-19')));

    // Bare hour range (e.g. "7-19") is an implicit "view 7-19".
    dc.fallbackCommand = (name, args) => {
        if (args.length !== 0 || !/^\d{1,2}-\d{1,2}$/.test(name)) return false;
        run((range) => Calendar.cmd.setView(range))(name);
        return true;
    };

    dc.registerCommand('days', run((str) => Calendar.cmd.setDays(str)));
    dc.registerCommand('week', run((str) => Calendar.cmd.setDays(str))); // <--- NEW ALIAS
    dc.registerCommand('year', run((...a) => Calendar.cmd.setYear(a)));
    
    dc.registerCommand('or',       run((...a) => Calendar.cmd.addOverride(a)));
    dc.registerCommand('override', run((...a) => Calendar.cmd.addOverride(a)));
    dc.registerCommand('restore', run((...a) => Calendar.cmd.restoreOverride(a)));
    dc.registerCommand('undo', run((...a) => {
        if (a.length) throw new Calendar.ParseError('usage: undo');
        Calendar.undo();
    }));
    dc.registerCommand('redo', run((...a) => {
        if (a.length) throw new Calendar.ParseError('usage: redo');
        Calendar.redo();
    }));
    dc.registerCommand('dump', () => {
        window.devConsole.prompt('are you sure you want to delete ALL data? y/n', (yes) => {
            if (yes) {
                Calendar.cmd.dumpAll();
                syncPrivilegedCommands();
                window.devConsole.print('all data dumped.');
            } else {
                window.devConsole.print('cancelled.');
            }
        });
    });
    // --- Help ---
    // One spec per canonical command. Aliases, the index and `help` lookup are
    // all derived from this table, so the three cannot drift apart.
    const COMMAND_GROUPS = [
        ['events', 'events'],
        ['templates', 'templates'],
        ['view', 'view & calendar'],
        ['data', 'data'],
        ['console', 'console'],
    ];

    const COMMAND_DOCS = [
        {
            name: 'add',
            aliases: ['a'],
            group: 'events',
            usage: ['add <selector> <range> <location> [name] [color]'],
            summary: 'add a dated, weekly, monthly or yearly event.',
            details: [
                'selector: one of',
                '  w<days>        weekly (w2,5)',
                '  d<date>        a single date (d127)',
                '  y<DDMM>        yearly (y2711)',
                '  m<day>         monthly (m27)',
                'or a compact form:',
                '  .<weekdays>    weekly (.135)',
                '  <1-7>          first Mon-Sun in the next 7 days (excludes today)',
                '  .              today',
                '  + / +N         tomorrow / N days from today',
                '  <day><month>   date; month 1-9 or a/b/c for Oct/Nov/Dec',
                '                 (44 = 4 Apr, 1a = 1 Oct, 127 = 12 Jul)',
                '  DDMM / DDMMYY  legacy date (1711 / 171126)',
                '  DD-            monthly (27-)',
                '  DDMM-          yearly (2711-)',
                '',
                'range: <start>-<end> or <start>+<duration> (e.g. 1.35+6.5).',
                'time: hour [1-24 | a-f] [.MM] [a|p]?',
                '  without a/p, 7..c are AM and 1..6 are PM; d/e/f are 13/14/15.',
                '  13..24 are explicit 24-hour times (24 only as 24:00); no a/p.',
                "  a leading-dot decimal like '.45' equals '0.45' (times and durations).",
                'a lone start is accepted as a 5-minute event (warned in console).',
                'monthly days beyond a month fall on its last day.',
                'Feb 29 yearly events occur on Feb 28 in non-leap years.',
                'omit <name> to auto-name as <location>#1, #2, ...',
                'if <name> is already used, asks y/n to use <name>#1, #2, ... instead.',
                'omit <color> for a random one.',
            ],
            examples: [
                'add w2,5 2.5p-4p work MEET',
                'add d281126 3p-7.5p work EXAM 555',
                'add 127 3p work TAXES',
                'add m27 3p-4p work PAYDAY',
                'a .135 b-c work gym',
            ],
        },

        {
            name: 'addt',
            aliases: ['t'],
            group: 'events',
            usage: ['addt <selector> <range|start> <template> [name]'],
            summary: "add an event using a template's location, color and duration.",
            details: [
                'selector accepts the same forms as add (w/d/y/m or compact).',
                'a start uses the template duration; a range overrides it.',
                'name defaults to <template>#1, incrementing per template.',
                'if <name> is already used, asks y/n to use <name>#1, #2, ... instead.',
            ],
            examples: [
                'addt d44 3p temp2',
                'addt w135 9a temp1 standup',
                't .135 b.35 temp2',
                't 2711- b.35-c.35 temp2 bday',
            ],
        },

        {
            name: 'detach',
            aliases: [],
            group: 'events',
            usage: ['detach <event> <date> [name]'],
            summary: 'split one occurrence of a recurring event into its own event.',
            details: [
                'disables the recurring event on <date> and adds a copy at the same',
                'time and location with a new random color.',
                "the copy keeps the occurrence's length, do-not-disturb and alarm.",
                'name defaults to the next free <event>#n.',
                'if [name] is already used, asks y/n to use <name>#1, #2, ... instead.',
                'use reattach to undo.',
            ],
            examples: ['detach ev1 1512'],
        },

        {
            name: 'reattach',
            aliases: ['retach'],
            group: 'events',
            usage: ['reattach <event>'],
            summary: 'undo a detach.',
            details: [
                'removes the detached event and its overrides, and restores the',
                'original recurring occurrence.',
                'fails if the original event no longer exists.',
            ],
        },

        {
            name: 'mv',
            aliases: [],
            group: 'events',
            usage: ['mv <event> <new>', 'mv <event> <date>/[name]'],
            summary: 'rename an event, or move a single-day event to another date.',
            details: [
                'without a slash, renames the event without changing its date.',
                'with <date>/, moves the event to that date (single-day events only).',
                '<date> uses the compact selectors of add:',
                '  . today, + / +N tomorrow / N days from today,',
                '  1-7 next weekday, 44 = 4 Apr, 231128 = 23 Nov 2028.',
                'omit [name] after the slash to keep the current name.',
                'the moved event becomes the main event of its new day.',
                'new names cannot contain #.',
            ],
            examples: [
                'mv ev7 gym',
                'mv ev7 231128/',
                'mv ev7 4/ev7',
                'mv ev7 +/smth_else',
            ],
        },

        {
            name: 'accent',
            aliases: [],
            group: 'events',
            usage: ['accent <event>'],
            summary: 'make a single-day event the main event of its day.',
            details: [
                'tints the day header with a dimmed version of the event color.',
                'a later accent on the same day replaces the previous main event.',
                'accenting the current main event again clears the accent.',
                'moving the main event moves its accent; deleting it clears the accent.',
            ],
            examples: ['accent ev1'],
        },

        {
            name: 'merge',
            aliases: [],
            group: 'events',
            usage: ['merge <event1> <event2> [...]'],
            summary: 'merge compatible weekly events into the first event.',
            details: [
                'events must be weekly, with no overlapping weekdays.',
                'start/end, template, duration, location, go, color,',
                'do-not-disturb and stop date must all match.',
                'the first event keeps its name and id; weekdays are combined.',
                'per-day alarms, overrides, length overrides and detached links',
                'are preserved. fails without changing anything if incompatible,',
                'spelling out what matches and what differs for each event.',
            ],
            examples: ['merge ev1 ev2', 'merge bazen#1 bazen#2'],
        },

        {
            name: 'go',
            aliases: [],
            group: 'events',
            usage: ['go <event> <location>'],
            summary: 'set where to head immediately after an event.',
            details: [
                'shown as a band underneath the event and in its hover tooltip.',
                'the location must differ from the event location.',
                'events only; templates do not support go yet.',
            ],
            examples: ['go ev1 location5'],
        },

        {
            name: 'rm',
            aliases: [],
            group: 'events',
            usage: ['rm <event>'],
            summary: 'delete an event.',
        },

        {
            name: 'stop',
            aliases: [],
            group: 'events',
            usage: ['stop <event> [DDMMYY]'],
            summary: 'stop a recurring event from a date onward.',
            details: [
                'the cutoff date is inclusive and must include the year.',
                'omit the date to remove the stop; give one again to change it.',
            ],
            examples: ['stop ev1 230727', 'stop ev1'],
        },

        {
            name: 'length',
            aliases: ['len', 'retime'],
            group: 'events',
            usage: ['length <event> <range|duration> [date]'],
            summary: "change an event's length or time range.",
            details: [
                'works for templated and non-templated events.',
                'without [date], edits the event itself (all occurrences).',
                'with [date], sets a one-date override; a single-dated event on',
                'that date is edited directly instead.',
                "duration uses time notation (e.g. 0.4 or .45); a range retimes it (3-3.4).",
                'a range also accepts start+duration (3+0.4).',
            ],
            examples: ['len ev7 0.4', 'len ev7 3-3.4', 'len ev7 3+0.4 1410'],
        },

        {
            name: 'or',
            aliases: ['override'],
            group: 'events',
            usage: ['or <dates> [events...]'],
            summary: 'disable recurring events on specific dates.',
            details: [
                '<dates> is a comma-separated list of single dates and/or inclusive',
                'day ranges, e.g. .-+2 or 231227-271227,44.',
                'single dates use the compact selectors of add:',
                '  . today, + / +N tomorrow / N days from today,',
                '  1-7 next weekday, 44 = 4 Apr, 231128 = 23 Nov 2028.',
                'with no events, disables all current recurring events for the days.',
                'fails without changing anything on a bad or overlapping selector.',
            ],
            examples: [
                'or 231227',
                'or 231227 ev1 ev2',
                'override 231227-271227',
                'or .-+2 ev1',
            ],
        },

        {
            name: 'restore',
            aliases: [],
            group: 'events',
            usage: ['restore <date|range> [events...]'],
            summary: 'remove overrides from specific dates.',
            details: [
                'clears both disabled-event overrides and length/range overrides.',
                '<date> is a single date (231227) or a range (231227-271227).',
                'with no events, removes all overrides for the day.',
            ],
            examples: [
                'restore 231227',
                'restore 231227 ev1 ev3',
                'restore 231227-271227',
            ],
        },

        {
            name: 'color',
            aliases: ['rgb', 'col'],
            group: 'events',
            usage: ['color <event> [rgb]'],
            summary: 'set the color of a non-templated event.',
            details: [
                'rgb is a 3-digit hex color without #; omit it for a random color.',
            ],
            examples: ['color MEET 7af'],
        },

        {
            name: 'dnbe',
            aliases: [],
            group: 'events',
            usage: ['dnbe <event>'],
            summary: 'toggle do-not-disturb for a single non-templated event.',
            examples: ['dnbe MEET'],
        },

        {
            name: 'template',
            aliases: [],
            group: 'templates',
            usage: ['template <name> <location> <color> <duration>'],
            summary: 'define a reusable event template.',
            details: [
                'color is a 3-digit hex without #.',
                'duration uses time notation (e.g. 0.2, a.5 or .45).',
            ],
            examples: ['template temp2 work 42f 0.4'],
        },

        {
            name: 'del',
            aliases: [],
            group: 'templates',
            usage: ['del <template>'],
            summary: 'delete a template.',
        },

        {
            name: 'mvt',
            aliases: ['rename'],
            group: 'templates',
            usage: ['mvt <template> <new>'],
            summary: 'rename a template everywhere it is referenced.',
            details: [
                'updates events using the template and its privileged command name.',
                'event names are not changed.',
                'a privileged template cannot be renamed to an existing command name.',
                'fails if the new template name is already taken.',
            ],
            examples: ['mvt temp2 temp3', 'rename temp2 temp3'],
        },

        {
            name: 'tlen',
            aliases: ['tlength'],
            group: 'templates',
            usage: ['tlen <template> <duration>'],
            summary: "change a template's default duration.",
            details: [
                'events that do not override their duration follow it.',
            ],
            examples: ['tlen temp2 0.4'],
        },

        {
            name: 'dnb',
            aliases: [],
            group: 'templates',
            usage: ['dnb <template>'],
            summary: 'toggle do-not-disturb for every event using a template.',
            examples: ['dnb temp2'],
        },

        {
            name: 'item',
            aliases: [],
            group: 'templates',
            usage: ['item <template> item1 item2 -item3'],
            summary: 'add or remove items on a template.',
            details: [
                'bare names are added; -name removes.',
                'conflicts prompt for y/n.',
            ],
        },

        {
            name: 'privilege',
            aliases: [],
            group: 'templates',
            usage: ['privilege [template]'],
            summary: 'expose a template as its own console command.',
            details: [
                'privilege theatre lets you write:',
                '  theatre <selector> <start|range> [name]',
                'which is the same as:',
                '  t <selector> <start|range> theatre [name]',
                'reserved command names (help, add, del, ...) cannot be privileged.',
                'without a template, lists the privileged ones.',
            ],
        },

        {
            name: 'demote',
            aliases: [],
            group: 'templates',
            usage: ['demote <template>'],
            summary: 'remove a privileged template command.',
        },

        {
            name: 'view',
            aliases: ['time'],
            group: 'view',
            usage: ['view [<start>-<end>]'],
            summary: 'set the visible hour range.',
            details: [
                'single-hour granularity, 0-24. default: view 7-19.',
                'a bare range like 7-19 is shorthand for view 7-19.',
            ],
            examples: ['view 06-20'],
        },

        {
            name: 'days',
            aliases: ['week'],
            group: 'view',
            usage: ['days <days>'],
            summary: 'set which weekdays are visible.',
            details: [
                'formats: 1357 (list) or 1-4 (range).',
            ],
            examples: ['days 1-5'],
        },

        {
            name: 'year',
            aliases: [],
            group: 'view',
            usage: ['year [y]'],
            summary: 'override the year inferred by dates, for this session only.',
            details: [
                'y may be 2 or 4 digits (28 or 2028).',
                'affects forms without an explicit year, e.g. 9c and 0912.',
                'cleared by refreshing the page.',
            ],
            examples: ['year 2028', 'year 28'],
        },

        {
            name: 'distance',
            aliases: [],
            group: 'view',
            usage: ['distance <locA>-<locB> <h.m>'],
            summary: 'set travel time between two locations.',
            details: [
                'minutes: 1 digit = tens; 2 digits = 00-55, multiples of 5.',
            ],
            examples: ['distance home-work 0.2'],
        },

        {
            name: 'mvloc',
            aliases: ['mvl'],
            group: 'view',
            usage: ['mvloc <old> <new>'],
            summary: 'rename a location everywhere it appears.',
            details: [
                'updates events, templates and distance entries for that location.',
                'location names must be letters, digits or underscore (max 20).',
                'fails if the old location is unused or the new one is already in use.',
            ],
            examples: ['mvloc home flat', 'mvl work office'],
        },

        {
            name: 'print',
            aliases: ['list', 'ls', 'p'],
            group: 'data',
            usage: [
                'print e/ev/event/events [name]',
                'print t/temp/template/templates [name]',
                'print d/dist/distance/distances',
            ],
            summary: 'display events, templates or distances.',
            details: [
                'without a name, all events or templates are listed.',
            ],
        },

        {
            name: 'undo',
            aliases: [],
            group: 'data',
            usage: ['undo'],
            summary: 'reverse the last calendar change.',
            details: [
                'tracks a single step, including confirmed y/n commands and imports.',
                'the undo/redo history is kept in memory only and is not synced.',
                'refreshing the page clears the history.',
            ],
        },

        {
            name: 'redo',
            aliases: [],
            group: 'data',
            usage: ['redo'],
            summary: 'reapply the change that was just undone.',
            details: [
                'only available immediately after an undo.',
                'any new change discards the redo step.',
            ],
        },

        {
            name: 'dump',
            aliases: [],
            group: 'data',
            usage: ['dump'],
            summary: 'delete all calendar data.',
            details: [
                'wipes events, templates, distances, overrides and privileged commands.',
                'the deletion can be reversed with undo until the next change or refresh.',
            ],
        },

        {
            name: 'help',
            aliases: ['h'],
            group: 'console',
            usage: ['help [command]'],
            summary: 'list commands, or show help for one.',
            details: [
                'accepts aliases and group names (e.g. help events).',
                'chain commands with & (separate transactions) or && (same',
                'transaction; && binds tighter). a failed transaction rolls back',
                'to its start and halts the rest of the chain.',
            ],
        },

        {
            name: 'and',
            aliases: [],
            group: 'console',
            usage: ['and [anything...]'],
            summary: 'does nothing.',
        },
    ];

    const commandDocs = new Map();
    const commandAliases = new Map();
    for (const doc of COMMAND_DOCS) {
        commandDocs.set(doc.name, doc);
        for (const alias of doc.aliases || []) commandAliases.set(alias, doc.name);
    }

    function commandDoc(key) {
        if (commandDocs.has(key)) return commandDocs.get(key);
        const canonical = commandAliases.get(key);
        return canonical ? commandDocs.get(canonical) : null;
    }

    function docLabel(doc) {
        return doc.aliases && doc.aliases.length
            ? `${doc.name} (${doc.aliases.join(', ')})`
            : doc.name;
    }

    function renderCommandHelp(doc) {
        const lines = [...doc.usage];
        if (doc.summary) lines.push('', `  ${doc.summary}`);
        for (const line of doc.details || []) {
            lines.push(line === '' ? '' : `  ${line}`);
        }
        if (doc.examples && doc.examples.length) {
            lines.push('', '  examples:');
            for (const example of doc.examples) lines.push(`    ${example}`);
        }
        if (doc.aliases && doc.aliases.length) {
            lines.push('', `  aliases: ${doc.aliases.join(', ')}`);
        }
        return lines.join('\n');
    }

    function renderCommandIndex(groupFilter) {
        const lines = ['calendar commands'];
        for (const [key, label] of COMMAND_GROUPS) {
            if (groupFilter && groupFilter !== key) continue;
            const docs = COMMAND_DOCS.filter(doc => doc.group === key);
            if (!docs.length) continue;
            const width = Math.max(...docs.map(doc => docLabel(doc).length));
            lines.push('', `  ${label}`);
            for (const doc of docs) {
                const labelText = docLabel(doc).padEnd(width);
                lines.push(`    ${labelText}  ${doc.summary || ''}`.replace(/\s+$/, ''));
            }
        }
        if (!groupFilter) {
            const privileged = [...privilegedCommands.keys()].sort();
            if (privileged.length) {
                lines.push('', '  privileged templates', `    ${privileged.join(', ')}`);
            }
            lines.push('', '  help <command>      aliases work too');
        }
        return lines.join('\n');
    }

    // --- Privileged template commands ---
    // `privilege theatre` registers a `theatre` command that behaves like
    // `t <selector> <start|range> theatre [name]`.
    const privilegedCommands = new Map(); // lowercase command -> template name

    function privilegedHelpText(templateName) {
        const key = templateName.toLowerCase();
        const template = Calendar.getState().templates[templateName];
        const lines = [`${key} <selector> <start|range> [name]`];
        if (template) {
            const details = [];
            if (template.location) details.push(`location ${template.location}`);
            if (template.color) details.push(`color ${template.color}`);
            if (Number.isFinite(template.duration)) details.push(`duration ${Calendar.fmtTime(template.duration)}`);
            if (details.length) lines.push(`  template: ${details.join(', ')}`);
        }
        lines.push('', "  see 'help privilege' for more info.");
        return lines.join('\n');
    }

    function privilegedHandler(templateName) {
        const key = templateName.toLowerCase();
        return run((...args) => {
            if (args.length === 0) {
                dc.print(privilegedHelpText(templateName));
                return;
            }
            if (args.length < 2 || args.length > 3)
                throw new Calendar.ParseError(`usage: ${key} <selector> <start|range> [name]`);
            Calendar.cmd.addTemplatedCompact([args[0], args[1], templateName, args[2]]);
        });
    }

    function addPrivilegedCommand(templateName) {
        const key = templateName.toLowerCase();
        if (privilegedCommands.has(key)) return;
        if (dc.commands[key]) {
            console.warn(`[privilege] command '${key}' already exists; skipping template '${templateName}'`);
            return;
        }
        privilegedCommands.set(key, templateName);
        dc.registerCommand(key, privilegedHandler(templateName));
    }

    function removePrivilegedCommand(key) {
        if (!privilegedCommands.has(key)) return;
        privilegedCommands.delete(key);
        delete dc.commands[key];
    }

    function renameTemplateCommand(args) {
        // A privileged template rename must not take over an existing command
        // name; the sync below re-registers the command under the new name.
        if (args.length === 2) {
            const state = Calendar.getState();
            const [oldName, newRaw] = args;
            if (state.templates[oldName]) {
                let newName = null;
                try { newName = Calendar.parseName(newRaw); } catch (e) { /* renameTemplate reports it */ }
                if (newName && newName !== oldName) {
                    const oldKey = oldName.toLowerCase();
                    const newKey = newName.toLowerCase();
                    const wasPrivileged = privilegedCommands.has(oldKey) ||
                        (Array.isArray(state.privileged) && state.privileged.includes(oldName));
                    if (wasPrivileged && newKey !== oldKey && dc.commands[newKey])
                        throw new Error(`cannot rename privileged template to '${newName}': command already exists`);
                }
            }
        }
        Calendar.cmd.renameTemplate(args);
        syncPrivilegedCommands();
    }

    // Reconcile the registered commands with the persisted privileged list.
    function syncPrivilegedCommands() {
        const state = Calendar.getState();
        const valid = new Set(
            (Array.isArray(state.privileged) ? state.privileged : [])
                .filter(name => typeof name === 'string' && state.templates[name])
        );
        for (const [key, name] of [...privilegedCommands]) {
            if (!valid.has(name)) removePrivilegedCommand(key);
        }
        for (const name of valid) addPrivilegedCommand(name);
    }

    dc.registerCommand('privilege', run((...args) => {
        const state = Calendar.getState();
        if (!Array.isArray(state.privileged)) state.privileged = [];
        if (args.length === 0) {
            const names = state.privileged.filter(name => state.templates[name]);
            dc.print(names.length
                ? `privileged: ${names.map(name => name.toLowerCase()).sort().join(', ')}`
                : 'no privileged templates');
            return;
        }
        if (args.length !== 1) throw new Calendar.ParseError('usage: privilege [template]');
        const name = args[0];
        if (!state.templates[name]) throw new Error(`template not found: ${name}`);
        const key = name.toLowerCase();
        if (privilegedCommands.has(key)) {
            dc.print(`already privileged: ${key}`);
            return;
        }
        if (dc.commands[key]) throw new Error(`cannot privilege '${key}': a command with that name already exists`);
        state.privileged.push(name);
        Calendar.save();
        addPrivilegedCommand(name);
        dc.print(`privileged: ${key}`);
    }));

    dc.registerCommand('demote', run((...args) => {
        if (args.length !== 1) throw new Calendar.ParseError('usage: demote <template>');
        const key = args[0].toLowerCase();
        const state = Calendar.getState();
        if (!Array.isArray(state.privileged)) state.privileged = [];
        if (!state.privileged.some(entry => entry.toLowerCase() === key))
            throw new Error(`not privileged: ${key}`);
        state.privileged = state.privileged.filter(entry => entry.toLowerCase() !== key);
        Calendar.save();
        removePrivilegedCommand(key);
        dc.print(`demoted: ${key}`);
    }));

    window.addEventListener('calendar-state-replaced', syncPrivilegedCommands);

    dc.registerCommand('help', (...args) => {
        if (args.length === 0) {
            dc.print(renderCommandIndex());
            return;
        }
        const topic = args[0].toLowerCase();
        if (privilegedCommands.has(topic)) {
            dc.print(privilegedHelpText(privilegedCommands.get(topic)));
            return;
        }
        const doc = commandDoc(topic);
        if (doc) { dc.print(renderCommandHelp(doc)); return; }
        if (COMMAND_GROUPS.some(([key]) => key === topic)) {
            dc.print(renderCommandIndex(topic));
            return;
        }
        dc.print(`no help for '${topic}'`, 'error');
    });
    dc.registerCommand('h', (...args) => dc.commands.help(...args));

    // Register any commands for templates privileged in saved/imported data.
    syncPrivilegedCommands();

    // Dev check: every registered command should have a help spec (aliases
    // included), or be a built-in console command. Warn instead of failing so
    // the app still works, but keep help from silently drifting.
    (function validateHelpDocs() {
        const builtins = new Set(['clear', 'echo']);
        const missing = Object.keys(dc.commands)
            .filter(key => !builtins.has(key))
            .filter(key => !privilegedCommands.has(key))
            .filter(key => !commandDoc(key));
        if (missing.length) {
            console.warn('[help] no help spec for:', missing.sort().join(', '));
        }
    })();



    // --- Console hint ---
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') {
            e.preventDefault();
            console.log('[system] console requested.');
        }
    });
});