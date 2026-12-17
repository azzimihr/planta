/* --- Goals board rendering and interactions --- */

const GoalsUI = (() => {
    let board;
    let archiveOverlay;
    let archiveList;
    let cardMenu = null;
    let cardMenuBackdrop = null;
    let cardMenuContext = null;

    function createLane(list) {
        const lane = document.createElement('section');
        lane.className = 'goal-lane';
        lane.dataset.list = list.id;

        const cardArea = document.createElement('div');
        cardArea.className = 'goal-card-area';
        const cards = document.createElement('div');
        cards.className = 'goal-cards';
        cardArea.append(cards);
        lane.append(cardArea);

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

    function createLedger() {
        const panel = document.createElement('section');
        panel.className = 'goal-ledger';


        const scroll = document.createElement('div');
        scroll.className = 'goal-ledger-scroll';
        const cardArea = document.createElement('div');
        cardArea.className = 'goal-card-area goal-ledger-card-area';
        const cards = document.createElement('div');
        cards.className = 'goal-cards goal-ledger-cards';
        cardArea.append(cards);
        scroll.append(cardArea);
        panel.append(scroll);
        return panel;
    }

    function createCard(card, listId, ledgerCard = false) {
        const element = document.createElement('article');
        element.className = ledgerCard ? 'goal-card goal-ledger-card' : 'goal-card';
        element.dataset.cardId = card.id;
        element.dataset.list = listId;

        const toggleButton = document.createElement('button');
        toggleButton.type = 'button';
        toggleButton.className = 'goal-card-toggle';
        const toggleTarget = ledgerCard ? 'list' : 'In Progress';
        toggleButton.setAttribute(
            'aria-label',
            `${card.text}. Move to ${toggleTarget}`
        );
        toggleButton.title = `Move to ${toggleTarget}`;

        const text = document.createElement('span');
        text.className = 'goal-card-text';
        text.textContent = card.text;
        toggleButton.append(text);

        const menuButton = document.createElement('button');
        menuButton.type = 'button';
        menuButton.className = 'goal-card-menu-button';
        menuButton.setAttribute('aria-label', 'Card actions');
        menuButton.setAttribute('aria-haspopup', 'menu');
        menuButton.setAttribute('aria-expanded', 'false');
        menuButton.title = 'Actions';
        menuButton.innerHTML =
            '<svg viewBox="0 0 24 24" aria-hidden="true">' +
                '<circle cx="5" cy="12" r="1.8"/>' +
                '<circle cx="12" cy="12" r="1.8"/>' +
                '<circle cx="19" cy="12" r="1.8"/>' +
            '</svg>';

        element.append(toggleButton, menuButton);
        return element;
    }

    function closeCardMenu() {
        if (!cardMenu) return;
        cardMenuContext?.trigger?.setAttribute('aria-expanded', 'false');
        cardMenu.remove();
        cardMenuBackdrop?.remove();
        cardMenu = null;
        cardMenuBackdrop = null;
        cardMenuContext = null;
    }

    function positionCardMenu(menu, trigger) {
        const margin = 8;
        const rect = trigger.getBoundingClientRect();
        const menuRect = menu.getBoundingClientRect();
        let left = rect.right - menuRect.width;
        left = Math.max(margin, Math.min(left, window.innerWidth - menuRect.width - margin));
        let top = rect.bottom + 4;
        if (top + menuRect.height > window.innerHeight - margin) {
            top = rect.top - menuRect.height - 4;
        }
        top = Math.max(margin, Math.min(top, window.innerHeight - menuRect.height - margin));
        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
    }

    function openCardMenu(trigger, card) {
        closeCardMenu();
        const menu = document.createElement('div');
        menu.className = 'goal-card-menu';
        menu.setAttribute('role', 'menu');
        menu.addEventListener('click', handleCardMenuClick);

        cardMenu = menu;
        cardMenuContext = {
            cardId: card.dataset.cardId,
            listId: card.dataset.list,
            text: card.querySelector('.goal-card-text')?.textContent || '',
            trigger,
        };

        const addItem = (label, action) => {
            const item = document.createElement('button');
            item.type = 'button';
            item.className = 'goal-card-menu-item';
            item.setAttribute('role', 'menuitem');
            item.dataset.action = action;
            item.textContent = label;
            menu.append(item);
        };
        addItem('Archive', 'archive');
        addItem('Delete', 'delete');
        addItem('Rename', 'rename');
        addItem('Move', 'move');

        const root = document.querySelector('.goals-view') || document.body;
        const backdrop = document.createElement('div');
        backdrop.className = 'goal-card-menu-backdrop';
        cardMenuBackdrop = backdrop;
        root.append(backdrop, menu);
        trigger.setAttribute('aria-expanded', 'true');
        positionCardMenu(menu, trigger);
    }

    function openMoveMenu() {
        if (!cardMenu || !cardMenuContext) return;
        cardMenu.classList.add('is-move');
        cardMenu.replaceChildren();
        for (const list of Goals.LISTS) {
            if (list.id === cardMenuContext.listId) continue;
            const item = document.createElement('button');
            item.type = 'button';
            item.className = 'goal-card-menu-item goal-card-menu-move';
            item.setAttribute('role', 'menuitem');
            item.dataset.action = 'move-to';
            item.dataset.list = list.id;
            item.textContent = list.title;
            cardMenu.append(item);
        }
        positionCardMenu(cardMenu, cardMenuContext.trigger);
    }

    function handleCardMenuClick(event) {
        const item = event.target.closest('.goal-card-menu-item');
        if (!item || !cardMenuContext) return;
        const { cardId, listId, text } = cardMenuContext;
        const action = item.dataset.action;
        if (action === 'move') {
            openMoveMenu();
            return;
        }
        if (action === 'move-to') {
            closeCardMenu();
            if (Goals.moveCard(cardId, item.dataset.list)) renderBoard();
            return;
        }
        if (action === 'archive') {
            closeCardMenu();
            if (Goals.archiveCard(cardId, listId)) {
                renderBoard();
                renderArchive();
            }
            return;
        }
        if (action === 'delete') {
            closeCardMenu();
            if (Goals.deleteCard(cardId, listId)) {
                renderBoard();
                renderArchive();
            }
            return;
        }
        if (action === 'rename') {
            closeCardMenu();
            const next = window.prompt('Rename card', text);
            if (next !== null && next.trim() && Goals.renameCard(cardId, next)) renderBoard();
        }
    }

    function renderBoard() {
        if (!board) return;
        closeCardMenu();
        const state = Goals.getState();
        const inProgressIds = new Set(state.ledger.inProgress);
        const cardsById = new Map();
        for (const { id: listId } of Goals.LISTS) {
            for (const card of state.lists[listId].cards)
                cardsById.set(card.id, { card, listId });
        }
        const ledgerCardsByList = new Map(
            Goals.LEDGER_LIST_ORDER.map(listId => [listId, []])
        );
        for (const cardId of state.ledger.inProgress) {
            const location = cardsById.get(cardId);
            if (location) ledgerCardsByList.get(location.listId).push(location);
        }
        const ledgerCards = Goals.LEDGER_LIST_ORDER.flatMap(listId =>
            ledgerCardsByList.get(listId)
        );

        for (const lane of board.querySelectorAll('.goal-lane')) {
            const cardsContainer = lane.querySelector('.goal-cards');
            const cards = state.lists[lane.dataset.list].cards
                .filter(card => !inProgressIds.has(card.id));
            const children = cards.map(card => createCard(card, lane.dataset.list));
            cardsContainer.replaceChildren(...children);

            const cardArea = lane.querySelector('.goal-card-area');
            const addButton = lane.querySelector('.goal-add-card');
            const form = lane.querySelector('.goal-add-form');
            if (cards.length === 0) {
                lane.insertBefore(addButton, cardArea);
                lane.insertBefore(form, cardArea);
            } else {
                lane.insertBefore(cardArea, addButton);
            }
        }

        const ledger = board.querySelector('.goal-ledger-cards');
        ledger.replaceChildren(...ledgerCards.map(({ card, listId }) =>
            createCard(card, listId, true)
        ));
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

            const deleteButton = document.createElement('button');
            deleteButton.type = 'button';
            deleteButton.className = 'goal-archive-delete';
            deleteButton.dataset.cardId = item.id;
            deleteButton.dataset.list = item.list;
            deleteButton.title = 'Delete permanently';
            deleteButton.textContent = 'Delete';

            const actions = document.createElement('div');
            actions.className = 'goal-archive-actions';
            actions.append(returnButton, deleteButton);

            entry.append(metadata, text, actions);
            archiveList.append(entry);
        }
    }

    function handleClick(event) {
        const menuButton = event.target.closest('.goal-card-menu-button');
        if (menuButton) {
            const card = menuButton.closest('.goal-card');
            const isSameMenu = cardMenuContext &&
                cardMenuContext.trigger === menuButton &&
                cardMenuContext.cardId === card.dataset.cardId;
            if (isSameMenu) closeCardMenu();
            else openCardMenu(menuButton, card);
            return;
        }

        const toggleButton = event.target.closest('.goal-card-toggle');
        if (toggleButton) {
            const card = toggleButton.closest('.goal-card');
            const inProgress = !card.classList.contains('goal-ledger-card');
            if (Goals.setCardProgress(card.dataset.cardId, inProgress))
                renderBoard();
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
        if (returnButton && Goals.restoreCard(
            returnButton.dataset.cardId,
            returnButton.dataset.list
        )) {
            renderBoard();
            renderArchive();
            return;
        }

        const deleteButton = event.target.closest('.goal-archive-delete');
        if (deleteButton && Goals.deleteArchivedCard(
            deleteButton.dataset.cardId,
            deleteButton.dataset.list
        )) {
            renderArchive();
        }
    }

    function setArchiveOpen(open) {
        archiveOverlay.hidden = !open;
        document.getElementById('goals-archive-open').setAttribute('aria-expanded', String(open));
        if (open) renderArchive();
    }

    function hide() {
        closeCardMenu();
        setArchiveOpen(false);
        document.body.classList.remove('view-goals', 'view-calendar', 'is-typing-mobile');
        document.body.classList.add('view-home');
    }

    function goHome() {
        if (window.PlantaNav?.home) {
            window.PlantaNav.home();
            return;
        }
        hide();
    }

    function init() {
        board = document.getElementById('goals-board');
        archiveOverlay = document.getElementById('goals-archive');
        archiveList = document.getElementById('goals-archive-list');
        board.replaceChildren(...Goals.LISTS.map(createList), createLedger());
        board.addEventListener('click', handleClick);
        board.addEventListener('keydown', handleAddKeydown);
        board.addEventListener('submit', handleSubmit);

        document.getElementById('goals-back').addEventListener('click', goHome);
        document.getElementById('goals-archive-open').addEventListener('click', () => setArchiveOpen(true));
        document.getElementById('goals-archive-close').addEventListener('click', () => setArchiveOpen(false));
        archiveList.addEventListener('click', handleArchiveClick);
        archiveOverlay.addEventListener('click', event => {
            if (event.target === archiveOverlay) setArchiveOpen(false);
        });
        document.addEventListener('pointerdown', event => {
            if (!cardMenu) return;
            if (cardMenu.contains(event.target)) return;
            if (event.target.closest?.('.goal-card-menu-button')) return;
            closeCardMenu();
        });
        window.addEventListener('scroll', () => {
            if (cardMenu) closeCardMenu();
        }, true);
        document.addEventListener('keydown', event => {
            if (!document.body.classList.contains('view-goals') || event.key !== 'Escape') return;
            if (cardMenu) closeCardMenu();
            else if (!archiveOverlay.hidden) setArchiveOpen(false);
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
        renderBoard();
    }

    function render() {
        renderBoard();
        renderArchive();
    }

    return { init, show, render, hide };
})();
