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
                <input type="search" class="console-input" name="console-command"
                       autocomplete="off" spellcheck="false">
            </div>
            <div class="console-resize" title="resize"></div>
        `;

        this.historyEl = this.querySelector('.console-history');
        this.inputEl   = this.querySelector('.console-input');
        this.mobileInputEl = document.querySelector('.mobile-console-input');
        this.titlebar  = this.querySelector('.console-titlebar');
        this.resizeEl  = this.querySelector('.console-resize');
        this.isOpen    = false;
        this.isMaximized = false;
        this._preMaximizeStyle = null;
        this.pendingPrompt = null;
        this.outputHandler = null;
        this.fallbackCommand = null;
        this.errorCount = 0;
        this.lastCommandFailed = false;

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
        this._bindDrag();
        this._bindResize();
        this._bindMaximize();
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
        const navigateHistory = (input, direction) => {
            if (direction < 0 && this.historyIndex > 0) {
                this.historyIndex--;
                input.value = this.commandHistory[this.historyIndex];
            } else if (direction > 0) {
                if (this.historyIndex < this.commandHistory.length - 1) {
                    this.historyIndex++;
                    input.value = this.commandHistory[this.historyIndex];
                } else {
                    this.historyIndex = this.commandHistory.length;
                    input.value = '';
                }
            }
        };

        const bindInput = (input, execute) => {
            if (!input) return;
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    const cmd = input.value.trim();
                    if (cmd) {
                        execute(cmd);
                        this._recordCommand(cmd);
                        // Keep the typed text after an error so it can be fixed
                        // and re-run; successful commands clear the input.
                        if (!this.lastCommandFailed) input.value = '';
                    } else {
                        input.value = '';
                    }
                    this.historyIndex = this.commandHistory.length;
                }
                else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    navigateHistory(input, -1);
                }
                else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    navigateHistory(input, 1);
                }
            });
        };
        bindInput(this.inputEl, cmd => this.execute(cmd));
        bindInput(this.mobileInputEl, cmd => this.executeMobile(cmd));
        document.querySelectorAll('.mobile-console-history-button').forEach(button => {
            button.addEventListener('pointerdown', event => event.preventDefault());
            button.addEventListener('click', () => {
                navigateHistory(
                    this.mobileInputEl,
                    Number(button.dataset.historyDirection)
                );
                this.mobileInputEl?.focus({ preventScroll: true });
            });
        });

        // Clicking anywhere in the console returns focus to the input, unless
        // the user is explicitly selecting text or interacting with controls.
        this.addEventListener('click', (event) => {
            if (event.target.closest('.console-close')) return;
            if (event.target.closest('.console-resize')) return;
            const selection = window.getSelection();
            if (selection && !selection.isCollapsed && selection.toString()) return;
            // Clicks inside the console window always return focus to its own
            // input, even when the calendar's inline mobile input is visible.
            this.inputEl?.focus({ preventScroll: true });
        });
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
        let startX = 0;
        let startY = 0;

        const onDown = (e) => {
            if (e.target.closest('.console-close')) return;
            dragging = true;
            startX = e.clientX;
            startY = e.clientY;
            this.titlebar.setPointerCapture(e.pointerId);
            if (this.isMaximized) return; // un-maximize on first actual movement
            const rect = this.getBoundingClientRect();
            offsetX = e.clientX - rect.left;
            offsetY = e.clientY - rect.top;
            this.style.left = `${rect.left}px`;
            this.style.top  = `${rect.top}px`;
        };

        const onMove = (e) => {
            if (!dragging) return;
            if (this.isMaximized) {
                // Don't restore on pointerdown: that would break double-click.
                if (Math.hypot(e.clientX - startX, e.clientY - startY) < 4) return;
                const fraction = Math.min(1, Math.max(0, e.clientX / window.innerWidth));
                this.toggleMaximize(false);
                const rect = this.getBoundingClientRect();
                let left = e.clientX - rect.width * fraction;
                let top = e.clientY - 16;
                left = Math.max(0, Math.min(window.innerWidth - rect.width, left));
                top = Math.max(0, Math.min(window.innerHeight - rect.height, top));
                this.style.left = `${left}px`;
                this.style.top = `${top}px`;
                offsetX = e.clientX - left;
                offsetY = e.clientY - top;
            }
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
            if (this.isMaximized) return;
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

    _bindMaximize() {
        this.titlebar.addEventListener('dblclick', (event) => {
            if (event.target.closest('.console-close')) return;
            event.preventDefault();
            this.toggleMaximize();
        });
    }

    toggleMaximize(force) {
        const next = typeof force === 'boolean' ? force : !this.isMaximized;
        if (next === this.isMaximized) return;
        this.isMaximized = next;

        if (next) {
            this._preMaximizeStyle = {
                left: this.style.left,
                top: this.style.top,
                width: this.style.width,
                height: this.style.height,
            };
            this.style.left = '';
            this.style.top = '';
            this.style.width = '';
            this.style.height = '';
            this.classList.add('console-maximized');
        } else {
            this.classList.remove('console-maximized');
            const saved = this._preMaximizeStyle;
            if (saved) {
                this.style.left = saved.left;
                this.style.top = saved.top;
                this.style.width = saved.width;
                this.style.height = saved.height;
            }
            this._preMaximizeStyle = null;
            this._clampToViewport?.();
        }
    }

    _bindViewportClamp() {
        const clamp = () => {
            if (this.isMaximized) return;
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
        this._clampToViewport = clamp;
        window.addEventListener('resize', clamp);
        setTimeout(clamp, 0);
    }

    _bindCloseButton() {
        this.querySelector('.console-close').addEventListener('click', () => this.toggle(false));
    }

    print(text, type = 'output') {
        if (type === 'error') this.errorCount++;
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

    printError(message) {
        this.print(`error: ${message}`, 'error');
    }

    _parseChain(rawCmd) {
        if (!rawCmd.includes('&')) return [[rawCmd.trim()]];
        const pieces = rawCmd.split(/\s*(&&|&)\s*/);
        const transactions = [[]];
        let needCommand = true;
        for (const piece of pieces) {
            if (piece === '&&' || piece === '&') {
                if (needCommand)
                    throw new Error(`invalid chain: unexpected '${piece}'`);
                if (piece === '&') transactions.push([]);
                needCommand = true;
                continue;
            }
            const text = piece.trim();
            if (!text) throw new Error('invalid chain: empty command');
            transactions[transactions.length - 1].push(text);
            needCommand = false;
        }
        if (needCommand) {
            const trailing = rawCmd.trim().endsWith('&&') ? '&&' : '&';
            throw new Error(`invalid chain: trailing '${trailing}'`);
        }
        return transactions;
    }

    _runCommand(rawCmd) {
        const parts = rawCmd.trim().split(/\s+/);
        const name  = parts[0].toLowerCase();
        const args  = parts.slice(1);
        const cmd = this.commands[name];
        if (!cmd) {
            if (this.fallbackCommand) {
                try {
                    if (this.fallbackCommand(name, args, rawCmd) === true) return undefined;
                } catch (err) {
                    this.printError(err?.message || String(err));
                    return undefined;
                }
            }
            this.printError(`invalid command: '${name}'`);
            return undefined;
        }
        try { return cmd(...args); }
        catch (err) {
            this.printError(err?.message || String(err));
            return undefined;
        }
    }

    _answerPrompt(rawCmd) {
        const name = rawCmd.trim().split(/\s+/)[0].toLowerCase();
        if (name === 'y' || name === 'n') {
            const cb = this.pendingPrompt;
            this.pendingPrompt = null;
            try { cb(name === 'y'); }
            catch (err) { this.printError(err?.message || String(err)); }
        } else {
            this.printError(`expected 'y' or 'n'`);
        }
    }

    // Run a chain transaction by transaction. A failure rolls back only the
    // current transaction (the commands joined to it with &&) and halts the
    // remaining chain; earlier & transactions stay applied.
    _runChain(state) {
        while (state.txIndex < state.transactions.length) {
            const tx = state.transactions[state.txIndex];
            if (!state.snapshot && typeof this.beginTransaction === 'function') {
                state.snapshot = this.beginTransaction();
            }
            while (state.cmdIndex < tx.length) {
                const errorsBefore = this.errorCount;
                this._runCommand(tx[state.cmdIndex]);
                if (this.errorCount !== errorsBefore) {
                    this._failChain(state);
                    return;
                }
                if (this.pendingPrompt) {
                    this._awaitChainPrompt(state);
                    return;
                }
                state.cmdIndex++;
            }
            if (state.snapshot && typeof this.commitTransaction === 'function') {
                this.commitTransaction(state.snapshot);
            }
            state.snapshot = null;
            state.txIndex++;
            state.cmdIndex = 0;
        }
    }

    // A command asked for y/n mid-chain. Pause until it is answered, then
    // either roll back the transaction or continue where the chain stopped.
    _awaitChainPrompt(state) {
        const promptCallback = this.pendingPrompt;
        this.pendingPrompt = (yes) => {
            const errorsBefore = this.errorCount;
            try { promptCallback(yes); }
            catch (err) { this.printError(err?.message || String(err)); }
            if (this.errorCount !== errorsBefore) {
                this.pendingPrompt = null;
                this._failChain(state);
                return;
            }
            if (this.pendingPrompt) {
                this._awaitChainPrompt(state);
                return;
            }
            state.cmdIndex++;
            this._runChain(state);
        };
    }

    _failChain(state) {
        let rolledBack = false;
        if (state.snapshot && typeof this.rollbackTransaction === 'function') {
            try {
                this.rollbackTransaction(state.snapshot);
                rolledBack = true;
            } catch (err) {
                this.printError(err?.message || String(err));
            }
        }
        state.snapshot = null;
        this.pendingPrompt = null;
        this.print(rolledBack ? 'transaction rolled back.' : 'chain halted.', 'output');
    }

    execute(rawCmd) {
        const errorsBefore = this.errorCount;
        let result;
        this.print(`] ${rawCmd}`, 'input');
        try {
            if (this.pendingPrompt) {
                this._answerPrompt(rawCmd);
            } else {
                let transactions;
                try {
                    transactions = this._parseChain(rawCmd);
                } catch (err) {
                    this.printError(err?.message || String(err));
                    return undefined;
                }
                if (transactions.length === 1 && transactions[0].length === 1) {
                    result = this._runCommand(transactions[0][0]);
                } else {
                    this._runChain({
                        transactions,
                        txIndex: 0,
                        cmdIndex: 0,
                        snapshot: null,
                    });
                }
            }
        } catch (err) {
            this.printError(err?.message || String(err));
        } finally {
            this.lastCommandFailed = this.errorCount !== errorsBefore;
        }
        return result;
    }

    executeMobile(rawCmd) {
        // Keep the alert for immediate feedback, but also append the same
        // output to the console history so opening it later shows the result.
        const output = [];
        const previousOutputHandler = this.outputHandler;
        this.outputHandler = (text, type) => output.push({ text: String(text), type });
        try {
            const result = this.execute(rawCmd);
            if (result !== undefined) output.push({ text: String(result), type: 'output' });
        } finally {
            this.outputHandler = previousOutputHandler;
        }
        for (const line of output) this.print(line.text, line.type);
        // Only alert when the regular console window is closed, since the
        // inline mobile input has nowhere else to show output.
        if (output.length && !this.isOpen) {
            window.alert(output.map(line => line.text).join('\n'));
        }
    }
}

customElements.define('dev-console', DevConsole);