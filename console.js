/* --- dev-console: draggable, toggleable, extensible dev console --- */

class DevConsole extends HTMLElement {
    static HISTORY_KEY = 'dashboard.console.history';
    static MAX_HISTORY = 100;

    connectedCallback() {
        this.innerHTML = `
            <div class="console-titlebar">
                <span class="console-title">// dev.console</span>
                <button class="console-close" type="button">close</button>
            </div>
            <div class="console-history"></div>
            <div class="console-input-row">
                <span class="console-prompt">]</span>
                <input type="text" class="console-input" autocomplete="off" spellcheck="false">
            </div>
            <div class="console-resize" title="resize"></div>
        `;

        this.historyEl = this.querySelector('.console-history');
        this.inputEl   = this.querySelector('.console-input');
        this.mobileInputEl = document.querySelector('.mobile-console-input');
        this.titlebar  = this.querySelector('.console-titlebar');
        this.resizeEl  = this.querySelector('.console-resize');
        this.isOpen    = false;
        this.pendingPrompt = null;
        this.outputHandler = null;

        this.commands = {};
        this.commandHistory = this._loadCommandHistory();
        this.historyIndex   = this.commandHistory.length;

        this.registerCommand('clear', () => { this.historyEl.innerHTML = ''; });
        this.registerCommand('help',  () => {
            this.print(`available: ${Object.keys(this.commands).sort().join(', ')}`);
        });
        this.registerCommand('echo', (...args) => this.print(args.join(' ')));

        this._bindToggle();
        this._bindInput();
        this._bindMobileViewport();
        this._bindDrag();
        this._bindResize();
        this._bindCloseButton();
        this._bindViewportClamp();

        window.devConsole = this;
    }

    _bindToggle() {
        document.addEventListener('keydown', (e) => {
            if (e.key === '`' || e.code === 'Backquote') {
                const active = document.activeElement;
                if (active?.tagName === 'INPUT' && active !== this.inputEl) return;
                e.preventDefault();
                this.toggle();
            }
        });
    }

    toggle(force) {
        this.isOpen = typeof force === 'boolean' ? force : !this.isOpen;
        this.classList.toggle('open', this.isOpen);
        if (this.isOpen) setTimeout(() => this.inputEl.focus(), 80);
        else this.inputEl.blur();
    }

    _bindInput() {
        const bindInput = (input, execute) => {
            if (!input) return;
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    const cmd = input.value.trim();
                    if (cmd) {
                        execute(cmd);
                        this._recordCommand(cmd);
                    }
                    this.historyIndex = this.commandHistory.length;
                    input.value = '';
                }
                else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (this.historyIndex > 0) {
                        this.historyIndex--;
                        input.value = this.commandHistory[this.historyIndex];
                    }
                }
                else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (this.historyIndex < this.commandHistory.length - 1) {
                        this.historyIndex++;
                        input.value = this.commandHistory[this.historyIndex];
                    } else {
                        this.historyIndex = this.commandHistory.length;
                        input.value = '';
                    }
                }
            });
        };
        bindInput(this.inputEl, cmd => this.execute(cmd));
        bindInput(this.mobileInputEl, cmd => this.executeMobile(cmd));
    }

    _bindMobileViewport() {
        if (!this.mobileInputEl) return;
        const calendarView = document.querySelector('.calendar-view');
        if (!calendarView) return;

        const updateViewport = () => {
            if (document.activeElement !== this.mobileInputEl) return;
            const viewport = window.visualViewport;
            calendarView.style.setProperty(
                '--mobile-visual-height',
                `${viewport?.height ?? window.innerHeight}px`
            );
            calendarView.style.setProperty(
                '--mobile-visual-top',
                `${viewport?.offsetTop ?? 0}px`
            );
            calendarView.classList.add('keyboard-open');
        };
        const resetViewport = () => {
            calendarView.classList.remove('keyboard-open');
            calendarView.style.removeProperty('--mobile-visual-height');
            calendarView.style.removeProperty('--mobile-visual-top');
        };

        this.mobileInputEl.addEventListener('focus', () => {
            updateViewport();
            requestAnimationFrame(updateViewport);
        });
        this.mobileInputEl.addEventListener('blur', resetViewport);
        window.addEventListener('resize', updateViewport);
        window.visualViewport?.addEventListener('resize', updateViewport);
        window.visualViewport?.addEventListener('scroll', updateViewport);
    }

    _loadCommandHistory() {
        try {
            const raw = localStorage.getItem(DevConsole.HISTORY_KEY);
            if (!raw) return [];

            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return [];

            return parsed
                .filter(command => typeof command === 'string' && command.trim())
                .map(command => command.trim())
                .slice(-DevConsole.MAX_HISTORY);
        } catch (error) {
            console.warn('[console] history load failed', error);
            return [];
        }
    }

    _recordCommand(command) {
        const previous = this.commandHistory[this.commandHistory.length - 1];
        if (previous !== command) this.commandHistory.push(command);
        if (this.commandHistory.length > DevConsole.MAX_HISTORY) {
            this.commandHistory.splice(0, this.commandHistory.length - DevConsole.MAX_HISTORY);
        }

        try {
            localStorage.setItem(
                DevConsole.HISTORY_KEY,
                JSON.stringify(this.commandHistory)
            );
        } catch (error) {
            console.warn('[console] history save failed', error);
        }
    }

    _bindDrag() {
        let dragging = false;
        let offsetX = 0;
        let offsetY = 0;

        const onDown = (e) => {
            if (e.target.closest('.console-close')) return;
            dragging = true;
            const rect = this.getBoundingClientRect();
            offsetX = e.clientX - rect.left;
            offsetY = e.clientY - rect.top;
            this.style.left = `${rect.left}px`;
            this.style.top  = `${rect.top}px`;
            this.titlebar.setPointerCapture(e.pointerId);
            e.preventDefault();
        };

        const onMove = (e) => {
            if (!dragging) return;
            let x = e.clientX - offsetX;
            let y = e.clientY - offsetY;
            const w = this.offsetWidth;
            const h = this.offsetHeight;
            x = Math.max(0, Math.min(window.innerWidth  - w, x));
            y = Math.max(0, Math.min(window.innerHeight - h, y));
            this.style.left = `${x}px`;
            this.style.top  = `${y}px`;
        };

        const onUp = (e) => {
            if (!dragging) return;
            dragging = false;
            try { this.titlebar.releasePointerCapture(e.pointerId); } catch (_) {}
        };

        this.titlebar.addEventListener('pointerdown', onDown);
        this.titlebar.addEventListener('pointermove', onMove);
        this.titlebar.addEventListener('pointerup',   onUp);
        this.titlebar.addEventListener('pointercancel', onUp);
    }

    _bindResize() {
        let resizing = false;
        let startX = 0, startY = 0;
        let startW = 0, startH = 0;
        const MIN_W = 320, MIN_H = 220;

        const onDown = (e) => {
            resizing = true;
            startX = e.clientX; startY = e.clientY;
            const rect = this.getBoundingClientRect();
            startW = rect.width; startH = rect.height;
            this.style.width  = startW + 'px';
            this.style.height = startH + 'px';
            this.resizeEl.setPointerCapture(e.pointerId);
            e.preventDefault();
            e.stopPropagation();
        };

        const onMove = (e) => {
            if (!resizing) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            const rect = this.getBoundingClientRect();
            const maxW = window.innerWidth  - rect.left;
            const maxH = window.innerHeight - rect.top;
            const w = Math.max(MIN_W, Math.min(startW + dx, Math.max(MIN_W, maxW)));
            const h = Math.max(MIN_H, Math.min(startH + dy, Math.max(MIN_H, maxH)));
            this.style.width  = w + 'px';
            this.style.height = h + 'px';
        };

        const onUp = (e) => {
            if (!resizing) return;
            resizing = false;
            try { this.resizeEl.releasePointerCapture(e.pointerId); } catch (_) {}
        };

        this.resizeEl.addEventListener('pointerdown', onDown);
        this.resizeEl.addEventListener('pointermove', onMove);
        this.resizeEl.addEventListener('pointerup',   onUp);
        this.resizeEl.addEventListener('pointercancel', onUp);
    }

    _bindViewportClamp() {
        const clamp = () => {
            const rect = this.getBoundingClientRect();
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            let w = this.offsetWidth;
            let h = this.offsetHeight;
            let x = rect.left;
            let y = rect.top;
            if (w > vw) w = Math.max(320, vw - 20);
            if (h > vh) h = Math.max(220, vh - 20);
            const minVisibleX = 120, minVisibleY = 32;
            if (x + w < minVisibleX) x = minVisibleX - w;
            if (y + h < minVisibleY) y = minVisibleY - h;
            if (x > vw - minVisibleX) x = vw - minVisibleX;
            if (y > vh - minVisibleY) y = vh - minVisibleY;
            if (x < 0) x = 0;
            if (y < 0) y = 0;
            this.style.width  = w + 'px';
            this.style.height = h + 'px';
            this.style.left   = x + 'px';
            this.style.top    = y + 'px';
        };
        window.addEventListener('resize', clamp);
        setTimeout(clamp, 0);
    }

    _bindCloseButton() {
        this.querySelector('.console-close').addEventListener('click', () => this.toggle(false));
    }

    print(text, type = 'output') {
        if (this.outputHandler && type !== 'input') {
            this.outputHandler(text, type);
            return;
        }
        const line = document.createElement('div');
        line.className = `console-line console-${type}`;
        line.textContent = text;
        this.historyEl.appendChild(line);
        this.historyEl.scrollTop = this.historyEl.scrollHeight;
    }

    /* Print a message and wait for the next input to be y or n. */
    prompt(text, callback) {
        this.print(text);
        this.pendingPrompt = callback;
    }

    registerCommand(name, fn) {
        this.commands[name.toLowerCase()] = fn;
    }

    execute(rawCmd) {
        this.print(`] ${rawCmd}`, 'input');
        const parts = rawCmd.split(/\s+/);
        const name  = parts[0].toLowerCase();
        const args  = parts.slice(1);

        if (this.pendingPrompt) {
            if (name === 'y' || name === 'n') {
                const cb = this.pendingPrompt;
                this.pendingPrompt = null;
                try { cb(name === 'y'); }
                catch (err) { this.print(`error: ${err.message}`, 'error'); }
            } else {
                this.print(`expected 'y' or 'n'`, 'error');
            }
            return;
        }

        const cmd = this.commands[name];
        if (!cmd) {
            this.print(`invalid command: '${name}'`, 'error');
            return;
        }
        try { return cmd(...args); }
        catch (err) { this.print(`error: ${err.message}`, 'error'); }
    }

    executeMobile(rawCmd) {
        const output = [];
        const previousOutputHandler = this.outputHandler;
        this.outputHandler = text => output.push(String(text));
        try {
            const result = this.execute(rawCmd);
            if (result !== undefined) output.push(String(result));
        } finally {
            this.outputHandler = previousOutputHandler;
        }
        if (output.length) window.alert(output.join('\n'));
    }
}

customElements.define('dev-console', DevConsole);