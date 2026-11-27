/* --- Goals board rendering and interactions --- */

const GoalsUI = (() => {
    let board;
    let archiveOverlay;
    let archiveList;
    let goalsView;
    let ambienceTimer = null;
    const mobileViewport = window.matchMedia('(max-width: 680px)');
    const ambienceFrames = new Map();

    function stopGlowFlicker(glow) {
        const frame = ambienceFrames.get(glow);
        if (frame !== undefined) window.cancelAnimationFrame(frame);
        ambienceFrames.delete(glow);
    }

    function flickerGlow(glow) {
        if (mobileViewport.matches) return;
        const update = () => {
            if (!glow.isConnected) {
                ambienceFrames.delete(glow);
                return;
            }
            if (mobileViewport.matches) {
                glow.style.setProperty('--goal-ambience-flicker', '1');
                ambienceFrames.delete(glow);
                return;
            }
            glow.style.setProperty('--goal-ambience-flicker', `${1-Math.random() ** 3 * 0.5}`);
            ambienceFrames.set(glow, window.requestAnimationFrame(update));
        };
        update();
    }

    function scheduleAmbienceGlow() {
        if (mobileViewport.matches || !document.body.classList.contains('view-goals')) return;
        ambienceTimer = window.setTimeout(() => {
            ambienceTimer = null;
            if (mobileViewport.matches || !document.body.classList.contains('view-goals')) return;

            const glow = document.createElement('div');
            glow.className = 'goal-ambience-glow';
            const size = 90 + Math.random() * 230;
            const inset = size / 2 + 28;
            const xRange = Math.max(0, window.innerWidth - inset * 2);
            const yRange = Math.max(0, window.innerHeight - inset * 2);
            glow.style.width = `${size}px`;
            glow.style.height = `${size}px`;
            glow.style.animationDuration = `${0.5 + Math.random() * 0.5}s`;
            glow.style.left = `${inset + Math.random() * xRange}px`;
            glow.style.top = `${inset + Math.random() * yRange}px`;
            glow.addEventListener('animationend', () => {
                stopGlowFlicker(glow);
                glow.remove();
            }, { once: true });
            goalsView.append(glow);
            flickerGlow(glow);
            scheduleAmbienceGlow();
        }, 333 + Math.random() * 400);
    }

    function startAmbience() {
        if (mobileViewport.matches || ambienceTimer !== null) return;
        scheduleAmbienceGlow();
    }

    function stopAmbience() {
        if (ambienceTimer !== null) {
            window.clearTimeout(ambienceTimer);
            ambienceTimer = null;
        }
        goalsView.querySelectorAll('.goal-ambience-glow').forEach(glow => {
            stopGlowFlicker(glow);
            glow.remove();
        });
    }

    function createLane(list) {
        const lane = document.createElement('section');
        lane.className = 'goal-lane';
        lane.dataset.list = list.id;

        const dropZone = document.createElement('div');
        dropZone.className = 'goal-drop-zone';
        const cards = document.createElement('div');
        cards.className = 'goal-cards';
        dropZone.append(cards);
        lane.append(dropZone);

        const addButton = document.createElement('button');
        addButton.type = 'button';
        addButton.className = 'goal-add-card';
        addButton.dataset.list = list.id;
        addButton.setAttribute('aria-expanded', 'false');
        addButton.textContent = '+ Add a card';

        const form = document.createElement('form');
        form.className = 'goal-add-form';
        form.hidden = true;
        const input = document.createElement('textarea');
        input.rows = 2;
        input.placeholder = 'Write a card...';
        input.setAttribute('aria-label', 'New card');
        form.append(input);
        lane.append(addButton, form);
        return lane;
    }

    function createList(list) {
        const panel = document.createElement('section');
        panel.className = 'goal-list';
        panel.dataset.list = list.id;

        const heading = document.createElement('h2');
        heading.className = 'goal-list-title';
        heading.textContent = list.title;

        const contents = document.createElement('div');
        contents.className = 'goal-list-scroll';
        contents.append(createLane(list));
        panel.append(heading, contents);
        return panel;
    }

    function createCard(card, listId) {
        const element = document.createElement('article');
        element.className = 'goal-card';
        element.draggable = true;
        element.dataset.cardId = card.id;
        element.dataset.list = listId;

        const text = document.createElement('p');
        text.className = 'goal-card-text';
        text.textContent = card.text;

        const archiveButton = document.createElement('button');
        archiveButton.type = 'button';
        archiveButton.className = 'goal-card-archive';
        archiveButton.setAttribute('aria-label', 'Archive card');
        archiveButton.title = 'Archive';
        archiveButton.innerHTML =
            '<svg viewBox="0 0 24 24" aria-hidden="true">' +
                '<path d="M3 4h18v4H3zM5 8v12h14V8M12 10v7m-3-3 3 3 3-3"/>' +
            '</svg>';

        element.append(text, archiveButton);
        return element;
    }

    function renderBoard() {
        if (!board) return;
        const state = Goals.getState();
        for (const lane of board.querySelectorAll('.goal-lane')) {
            const cardsContainer = lane.querySelector('.goal-cards');
            const cards = state.lists[lane.dataset.list].cards;
            cardsContainer.replaceChildren(
                ...cards.map(card => createCard(card, lane.dataset.list))
            );

            const dropZone = lane.querySelector('.goal-drop-zone');
            const addButton = lane.querySelector('.goal-add-card');
            const form = lane.querySelector('.goal-add-form');
            if (cards.length === 0) {
                lane.insertBefore(addButton, dropZone);
                lane.insertBefore(form, dropZone);
            } else {
                lane.insertBefore(dropZone, addButton);
            }
        }
    }

    function renderArchive() {
        if (!archiveList) return;
        const archive = Goals.getState().archive
            .slice()
            .sort((a, b) => b.archivedAt - a.archivedAt);
        archiveList.replaceChildren();

        if (archive.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'goals-archive-empty';
            empty.textContent = 'Nothing archived yet.';
            archiveList.append(empty);
            return;
        }

        const titles = new Map(Goals.LISTS.map(list => [list.id, list.title]));
        for (const item of archive) {
            const entry = document.createElement('article');
            entry.className = 'goal-archive-entry';
            entry.dataset.list = item.list;

            const metadata = document.createElement('div');
            metadata.className = 'goal-archive-meta';
            const category = document.createElement('span');
            category.textContent = titles.get(item.list);
            const date = document.createElement('time');
            date.dateTime = new Date(item.archivedAt).toISOString();
            date.textContent = new Date(item.archivedAt).toLocaleString();
            metadata.append(category, date);

            const text = document.createElement('p');
            text.className = 'goal-card-text';
            text.textContent = item.text;

            const returnButton = document.createElement('button');
            returnButton.type = 'button';
            returnButton.className = 'goal-archive-return';
            returnButton.dataset.cardId = item.id;
            returnButton.dataset.list = item.list;
            returnButton.title = 'Return to list';
            returnButton.textContent = 'Return';

            entry.append(metadata, text, returnButton);
            archiveList.append(entry);
        }
    }

    function clearDropTargets() {
        board.querySelectorAll('.goal-drop-zone.is-drop-target')
            .forEach(dropZone => dropZone.classList.remove('is-drop-target'));
    }

    function handleClick(event) {
        const archiveButton = event.target.closest('.goal-card-archive');
        if (archiveButton) {
            const card = archiveButton.closest('.goal-card');
            if (Goals.archiveCard(card.dataset.cardId, card.dataset.list)) {
                renderBoard();
                renderArchive();
            }
            return;
        }

        const addButton = event.target.closest('.goal-add-card');
        if (addButton) {
            const form = addButton.nextElementSibling;
            addButton.hidden = true;
            addButton.setAttribute('aria-expanded', 'true');
            form.hidden = false;
            form.querySelector('textarea').focus();
        }
    }

    function handleAddKeydown(event) {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        const input = event.target.closest('.goal-add-form textarea');
        if (!input) return;
        event.preventDefault();
        input.closest('form').requestSubmit();
    }

    function closeAddForm(form) {
        if (!form) return;
        const addButton = form.previousElementSibling;
        form.reset();
        form.hidden = true;
        addButton.hidden = false;
        addButton.setAttribute('aria-expanded', 'false');
    }

    function handleSubmit(event) {
        const form = event.target.closest('.goal-add-form');
        if (!form) return;
        event.preventDefault();

        const input = form.querySelector('textarea');
        const text = input.value.trim();
        if (!text) {
            input.focus();
            return;
        }

        const lane = form.closest('.goal-lane');
        if (Goals.addCard(lane.dataset.list, text)) {
            closeAddForm(form);
            renderBoard();
        }
    }

    function handleArchiveClick(event) {
        const returnButton = event.target.closest('.goal-archive-return');
        if (!returnButton) return;
        if (Goals.restoreCard(returnButton.dataset.cardId, returnButton.dataset.list)) {
            renderBoard();
            renderArchive();
        }
    }

    function handleDragStart(event) {
        const card = event.target.closest('.goal-card');
        if (!card || event.target.closest('button')) {
            event.preventDefault();
            return;
        }
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', JSON.stringify({
            id: card.dataset.cardId,
            list: card.dataset.list,
        }));
        card.classList.add('is-dragging');
    }

    function handleDragEnd(event) {
        event.target.closest('.goal-card')?.classList.remove('is-dragging');
        clearDropTargets();
    }

    function handleDragOver(event) {
        const dropZone = event.target.closest('.goal-drop-zone');
        if (!dropZone) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        dropZone.classList.add('is-drop-target');
    }

    function handleDragLeave(event) {
        const dropZone = event.target.closest('.goal-drop-zone');
        if (dropZone && !dropZone.contains(event.relatedTarget))
            dropZone.classList.remove('is-drop-target');
    }

    function handleDrop(event) {
        const dropZone = event.target.closest('.goal-drop-zone');
        if (!dropZone) return;
        const lane = dropZone.closest('.goal-lane');
        event.preventDefault();
        clearDropTargets();
        try {
            const source = JSON.parse(event.dataTransfer.getData('text/plain'));
            if (Goals.moveCard(
                source.id,
                source.list,
                lane.dataset.list
            )) renderBoard();
        } catch (error) {
            console.warn('[goals] could not move dropped card', error);
        }
    }

    function setArchiveOpen(open) {
        archiveOverlay.hidden = !open;
        document.getElementById('goals-archive-open').setAttribute('aria-expanded', String(open));
        if (open) renderArchive();
    }

    function goHome() {
        setArchiveOpen(false);
        stopAmbience();
        document.body.classList.remove('view-goals', 'view-calendar');
        document.body.classList.add('view-home');
    }

    function init() {
        board = document.getElementById('goals-board');
        goalsView = document.getElementById('view-goals');
        archiveOverlay = document.getElementById('goals-archive');
        archiveList = document.getElementById('goals-archive-list');
        board.replaceChildren(...Goals.LISTS.map(createList));
        board.addEventListener('click', handleClick);
        board.addEventListener('keydown', handleAddKeydown);
        board.addEventListener('submit', handleSubmit);
        board.addEventListener('dragstart', handleDragStart);
        board.addEventListener('dragend', handleDragEnd);
        board.addEventListener('dragover', handleDragOver);
        board.addEventListener('dragleave', handleDragLeave);
        board.addEventListener('drop', handleDrop);

        document.getElementById('goals-back').addEventListener('click', goHome);
        mobileViewport.addEventListener('change', () => {
            if (mobileViewport.matches) stopAmbience();
            else if (document.body.classList.contains('view-goals')) startAmbience();
        });
        document.getElementById('goals-archive-open').addEventListener('click', () => setArchiveOpen(true));
        document.getElementById('goals-archive-close').addEventListener('click', () => setArchiveOpen(false));
        archiveList.addEventListener('click', handleArchiveClick);
        archiveOverlay.addEventListener('click', event => {
            if (event.target === archiveOverlay) setArchiveOpen(false);
        });
        document.addEventListener('keydown', event => {
            if (!document.body.classList.contains('view-goals') || event.key !== 'Escape') return;
            if (!archiveOverlay.hidden) setArchiveOpen(false);
            else {
                const form = board.querySelector('.goal-add-form:not([hidden])');
                if (form) closeAddForm(form);
                else goHome();
            }
        });
        renderBoard();
    }

    function show() {
        document.body.classList.remove('view-home', 'view-calendar');
        document.body.classList.add('view-goals');
        startAmbience();
        renderBoard();
    }

    function render() {
        renderBoard();
        renderArchive();
    }

    return { init, show, render };
})();
