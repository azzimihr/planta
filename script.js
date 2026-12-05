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
            if (shard.dataset.target === 'calendar') Calendar.show();
            if (shard.dataset.target === 'goals') GoalsUI.show();
            if (shard.dataset.target === 'terminal') window.devConsole?.toggle();
        });
    });

    // --- Calendar command registration ---
    Goals.init();
    GoalsUI.init();
    Calendar.init();
    const dc = window.devConsole;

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
        if (['e', 'ev', 'event'].includes(target)) {
            if (name === undefined) Calendar.cmd.printAllEvents();
            else Calendar.cmd.printEvent(name);
        } else if (['t', 'temp', 'template'].includes(target)) {
            if (name === undefined) Calendar.cmd.printAllTemplates();
            else Calendar.cmd.printTemplate(name);
        } else if (['d', 'dist', 'distance', 'distances'].includes(target)) {
            if (name !== undefined) throw new Calendar.ParseError(usage);
            Calendar.cmd.printDistances();
        } else {
            throw new Calendar.ParseError(usage);
        }
    });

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
    dc.registerCommand('color',    run((...a) => Calendar.cmd.setEventColor(a)));
    dc.registerCommand('dnb',      run((...a) => Calendar.cmd.toggleTemplateDnb(a)));
    dc.registerCommand('dnbe',     run((...a) => Calendar.cmd.toggleEventDnb(a)));
    dc.registerCommand('stop',     run((...a) => Calendar.cmd.stopEvent(a)));

    dc.registerCommand('del', run((...a) => Calendar.cmd.deleteTemplate(a)));
    dc.registerCommand('rm',  run((...a) => Calendar.cmd.deleteEvent(a)));

    dc.registerCommand('mv',     run((...a) => Calendar.cmd.renameEvent(a)));

    dc.registerCommand('print', printDispatch);
    dc.registerCommand('list',  printDispatch);
    dc.registerCommand('ls',    printDispatch);

    dc.registerCommand('view', run((range) => Calendar.cmd.setView(range || '7-19')));
    dc.registerCommand('time', run((range) => Calendar.cmd.setView(range || '7-19')));

    dc.registerCommand('days', run((str) => Calendar.cmd.setDays(str)));
    dc.registerCommand('week', run((str) => Calendar.cmd.setDays(str))); // <--- NEW ALIAS
    
    dc.registerCommand('or',       run((...a) => Calendar.cmd.addOverride(a)));
    dc.registerCommand('override', run((...a) => Calendar.cmd.addOverride(a)));
    dc.registerCommand('restore', run((...a) => Calendar.cmd.restoreOverride(a)));
    dc.registerCommand('dump', () => {
        window.devConsole.prompt('are you sure you want to delete ALL data? y/n', (yes) => {
            if (yes) {
                Calendar.cmd.dumpAll();
                window.devConsole.print('all data dumped.', 'error');
            } else {
                window.devConsole.print('cancelled.');
            }
        });
    });
    // --- Help ---
    const HELP = {
        distance: [
            'distance <locA>-<locB> <h.m>',
            '',
            '  define or edit symmetric travel time between two locations.',
            '  minutes: 1 digit = tens; 2 digits = 00-55, multiples of 5.',
            '  example: distance dorm-fax 0.2',
        ].join('\n'),

        template: [
            'template <name> <location> <color> <duration>',
            '',
            '  define a reusable template for events.',
            '  color is a mandatory 3-digit hex without #.',
            '  duration uses time notation, e.g. 0.2 or a.5.',
            '  example: template temp2 fax 42f 0.4',
        ].join('\n'),

        add: [
            'add w<days>   <range> <location> <name> [color]',
            'add d<DDMMYY> <range> <location> <name> [color]',
            'add y<DDMM>   <range> <location> <name> [color]',
            'add m<day>    <range> <location> <name> [color]',
            '',
            '  time: hour [1-12 | a-f] [.MM] [a|p]?',
            '  without a/p, 7..c are AM, 1..6 are PM, d/e/f are 13/14/15.',
            '  range: <start>-<end> or <start>+<duration>, e.g. 1.35+6.5.',
            '  yDDMM repeats yearly; Feb 29 occurs on Feb 28 in non-leap years.',
            '  m<day> repeats monthly; days beyond a month fall on its last day.',
            '',
            '  examples:',
            '    add w2,5 2.5p-4p fax MRS',
            '    add d281126 3p-7.5p fax EXAM 555',
            '    add m27 3p-4p fax PAYDAY',
        ].join('\n'),

        addt: [
            'addt w<days>   <start|range> <template> [name]',
            'addt d<DDMMYY> <start|range> <template> [name]',
            'addt y<DDMM>   <start|range> <template> [name]',
            'addt m<day>    <start|range> <template> [name]',
            '',
            '  like add, but color and location come from the template.',
            '  a start uses the template duration; a range overrides it.',
            '  name defaults to <template>#1, incrementing per template.',
            '  compact variant: t <days|date|DD-|DDMM-> <start|range> <template> [name]',
            '  example: addt m27 3p temp2',
        ].join('\n'),

        a: [
            'a <days|date|DD-|DDMM-> <range> <location> <name> [color]',
            '',
            '  compact add. no template.',
            '  <days|date|DD-|DDMM-> is one of',
            '    weekday digits       (e.g. 135)',
            '    DDMM / DDMMYY date   (e.g. 1711 / 171126)',
            '    DD- monthly date     (e.g. 27-)',
            '    DDMM- yearly date    (e.g. 2711-)',
            '',
            '  monthly days beyond a month fall on its last day.',
            '  Feb 29 yearly events occur on Feb 28 in non-leap years.',
            '  if no color is provided, a random one is generated.',
            '',
            '  example: a 1711 b-c fax tens 256',
            '           a 27- b-c fax payday',
            '           a 2711- b-c fax bday',
        ].join('\n'),

        t: [
            't <days|date|DD-|DDMM-> <start|range> <template> [name]',
            '',
            '  compact templated add.',
            '  <days|date|DD-|DDMM-> is one of',
            '    weekday digits       (e.g. 135)',
            '    DDMM / DDMMYY date   (e.g. 1711 / 171126)',
            '    DD- monthly date     (e.g. 27-)',
            '    DDMM- yearly date    (e.g. 2711-)',
            '',
            '  a start uses the template duration; a range overrides it.',
            '  name defaults to <template>#1, incrementing per template.',
            '  monthly days beyond a month fall on its last day.',
            '  Feb 29 yearly events occur on Feb 28 in non-leap years.',
            '',
            '  example: t 1410 b.35 temp2',
            '           t 27- b.35 temp2',
            '           t 2711- b.35-c.35 temp2 bday',
        ].join('\n'),

        length: [
            'length/len/retime <date> <event> <duration|range>',
            '',
            '  override a templated event duration or time range on one date.',
            '  duration uses time notation (e.g. 0.4); range retimes it (e.g. 3-3.4).',
            '  range also accepts start+duration (e.g. 3+0.4).',
            '  examples: length 1410 ev7 0.4',
            '            length 1410 ev7 3-3.4',
            '            length 1410 ev7 3+0.4',
        ].join('\n'),

        color: [
            'color <event> [rgb]',
            '',
            '  set the color of a non-templated event.',
            '  rgb is a 3-digit hex color without #; omit it for a random color.',
            '  example: color MRS 7af',
        ].join('\n'),

        dnb: [
            'dnb <template>',
            '',
            '  toggle do-not-disturb for every event using the template.',
            '  example: dnb temp2',
        ].join('\n'),

        dnbe: [
            'dnbe <event>',
            '',
            '  toggle do-not-disturb for a single non-templated event.',
            '  example: dnbe MRS',
        ].join('\n'),

        stop: [
            'stop <event> [DDMMYY]',
            '',
            '  stop a weekly, monthly, or yearly event on and after a date.',
            '  the cutoff date is inclusive and must include the year.',
            '  omit the date to remove the stop date.',
            '  provide a date again to change an existing stop date.',
            '',
            '  examples: stop ev1 230727',
            '            stop ev1',
        ].join('\n'),

        item: [
            'item <template> item1 item2 -item3 -item4',
            '',
            '  bare item names are added; -item names are removed.',
            '  conflicts prompt for y/n.',
        ].join('\n'),

        del: [
            'del <template>',
            '',
            '  delete a template.',
        ].join('\n'),

        rm: [
            'rm <event>',
            '',
            '  delete an event.',
        ].join('\n'),

        mv: [
            'mv <old> <new>',
            '',
            '  change an event name.',
        ].join('\n'),

        print: [
            'print e/ev/event [name]',
            'print t/temp/template [name]',
            'print d/dist/distance/distances',
            '',
            '  display events, templates, or distances.',
            '  list and ls are aliases.',
            '  without a name, all events or templates are listed.',
        ].join('\n'),

        view: [
            'view [<start>-<end>]',
            '',
            '  set visible hour range. single-hour granularity, 0-24.',
            '  default: view 7-19',
            '  example: view 06-20',
        ].join('\n'),

        time: [
            'time <start>-<end>',
            '',
            '  set visible hour range. single-hour granularity, 0-24.',
            '  example: time 06-20  (alias for view)',
        ].join('\n'),

        days: [
            'days <days>',
            'week <days>     (alias)',
            '',
            '  set which weekdays are visible.',
            '  formats: 1357 (sorted list) or 1-4 (range).',
            '  example: days 1-5',
        ].join('\n'),

        or: [
            'or <date> [events...]',
            'override <date> [events...]',
            '',
            '  disable recurring events for specific dates.',
            '  <date> can be a single date (231227) or a range (231227-271227).',
            '  if no events are listed, it disables all current recurring events for that day.',
            '',
            '  examples:',
            '    or 231227           (disables everything on Wed, Dec 23)',
            '    or 231227 ev1 ev2   (disables only ev1 and ev2)',
            '    override 231227-271227',
        ].join('\n'),

        help: [
            'help [command]',
            'h [command]     (alias)',
            '',
            '  list commands, or show help for a specific one.',
        ].join('\n'),

        restore: [
            'restore <date|range> [events...]',
            '',
            '  remove overrides for specific dates.',
            '  clears both disabled-event overrides and length/range overrides.',
            '  <date> can be a single date (231227) or a range (231227-271227).',
            '  if no events are listed, it removes all overrides for that day.',
            '',
            '  examples:',
            '    restore 231227           (restores everything on Wed, Dec 23)',
            '    restore 231227 ev1 ev3   (restores only ev1 and ev3)',
            '    restore 231227-271227',
        ].join('\n'),

        dump: [
            'dump',
            '',
            '  delete all calendar data.',
            '  wipes events, templates, distances, and overrides.',
        ].join('\n'),
    };
    

    dc.registerCommand('help', (...args) => {
        if (args.length === 0) {
            dc.print('available: ' + Object.keys(dc.commands).sort().join(', '));
            dc.print('try: help <command>');
            return;
        }
        let topic = args[0].toLowerCase();
        if (topic === 'h') topic = 'help';
        if (topic === 'list' || topic === 'ls') topic = 'print';
        if (topic === 'len' || topic === 'retime') topic = 'length';
        const text = HELP[topic];
        if (!text) { dc.print(`no help for '${topic}'`, 'error'); return; }
        dc.print(text);
    });
    dc.registerCommand('h', (...args) => dc.commands.help(...args));
    

    // --- Console hint ---
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') {
            e.preventDefault();
            console.log('[system] console requested.');
        }
    });
});