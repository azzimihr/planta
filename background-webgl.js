(() => {
    const canvas = document.querySelector('.bg-webgl');
    if (!canvas) return;

    const gl = canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'low-power',
    });
    if (!gl) {
        console.warn('[background] WebGL2 unavailable; using CSS background');
        return;
    }

    const vertexSource = `#version 300 es
        precision highp float;

        layout(location = 0) in vec2 position;
        void main() {
            gl_Position = vec4(position, 0.0, 1.0);
        }
    `;

    const fragmentSource = `#version 300 es
        precision highp float;

        uniform vec2 u_resolution;
        uniform float u_pixelRatio;
        uniform float u_time;
        uniform vec2 u_pointer;
        uniform vec2 u_mouse;
        uniform float u_glow;
        uniform vec3 u_glowColor;
        uniform vec2 u_shapeOffsets[3];
        uniform vec3 u_shapeRotations;
        uniform float u_featherWidth;
        uniform vec4 u_base;
        uniform vec4 u_light;
        uniform vec4 u_shape1;
        uniform vec4 u_shape2;
        uniform vec4 u_shape3;

        out vec4 outputColor;

        float cross2(vec2 a, vec2 b) {
            return a.x * b.y - a.y * b.x;
        }

        float edgeCoverage(vec2 point, vec2 start, vec2 end, float featherWidth) {
            vec2 edge = end - start;
            float signedDistance = cross2(edge, point - start) / length(edge);
            if (featherWidth <= 0.0) return step(0.0, signedDistance);
            return smoothstep(-featherWidth, featherWidth, signedDistance);
        }

        float shapeCoverage(vec2 point, vec2 center, vec2 size, float angle, float kind) {
            float c = cos(angle);
            float s = sin(angle);
            vec2 offset = point - center;
            vec2 local = vec2(c * offset.x + s * offset.y,
                              -s * offset.x + c * offset.y) + size * 0.5;

            vec2 a;
            vec2 b;
            vec2 cPoint;
            vec2 d;
            if (kind < 1.5) {
                a = vec2(0.0, 0.0);
                b = vec2(size.x, 0.0);
                cPoint = vec2(size.x * 0.8, size.y);
                d = vec2(0.0, size.y);
            } else if (kind < 2.5) {
                a = vec2(size.x * 0.2, 0.0);
                b = vec2(size.x, 0.0);
                cPoint = size;
                d = vec2(0.0, size.y);
            } else {
                a = vec2(size.x * 0.5, 0.0);
                b = vec2(size.x, size.y * 0.5);
                cPoint = vec2(size.x * 0.5, size.y);
                d = vec2(0.0, size.y * 0.5);
            }

            return edgeCoverage(local, a, b, u_featherWidth)
                * edgeCoverage(local, b, cPoint, u_featherWidth)
                * edgeCoverage(local, cPoint, d, u_featherWidth)
                * edgeCoverage(local, d, a, u_featherWidth);
        }

        vec3 overlayBlend(vec3 base, vec3 blend) {
            vec3 low = 2.0 * base * blend;
            vec3 high = 1.0 - 2.0 * (1.0 - base) * (1.0 - blend);
            return mix(low, high, step(vec3(0.5), base));
        }

        vec4 compositeNormal(vec4 backdrop, vec4 source, float coverage) {
            float sourceAlpha = source.a * 0.9 * coverage;
            float outputAlpha = sourceAlpha + backdrop.a * (1.0 - sourceAlpha);
            vec3 outputPremultiplied =
                source.rgb * sourceAlpha +
                backdrop.rgb * backdrop.a * (1.0 - sourceAlpha);
            vec3 outputRgb = outputAlpha > 0.0
                ? outputPremultiplied / outputAlpha
                : vec3(0.0);
            return vec4(outputRgb, outputAlpha);
        }

        vec4 compositeOverlay(vec4 backdrop, vec4 source, float coverage) {
            float sourceAlpha = source.a * 0.9 * coverage;
            float backdropAlpha = backdrop.a;
            float outputAlpha = sourceAlpha + backdropAlpha * (1.0 - sourceAlpha);
            vec3 outputPremultiplied =
                source.rgb * sourceAlpha * (1.0 - backdropAlpha) +
                overlayBlend(backdrop.rgb, source.rgb) * sourceAlpha * backdropAlpha +
                backdrop.rgb * backdropAlpha * (1.0 - sourceAlpha);
            vec3 outputRgb = outputAlpha > 0.0
                ? outputPremultiplied / outputAlpha
                : vec3(0.0);
            return vec4(outputRgb, outputAlpha);
        }

        void main() {
            vec2 point = vec2(gl_FragCoord.x / u_pixelRatio,
                             u_resolution.y - gl_FragCoord.y / u_pixelRatio);

            // Rotate the linear gradient clockwise. -PI/4 keeps the original
            // 225deg orientation at t=0 (and on mobile, where u_time is frozen).
            float angle = -0.7853981634 + u_time * 0.3;
            float cosA = cos(angle);
            float sinA = sin(angle);
            vec2 dir = vec2(cosA, -sinA); // y-up space; clockwise on screen
            vec2 centered = point - u_resolution * 0.5;
            float lineLength = abs(u_resolution.x * cosA) + abs(u_resolution.y * sinA);
            float gradient = clamp(
                0.5 + dot(centered, dir) / max(lineLength, 1.0),
                0.0, 1.0
            );
            vec3 color = mix(u_base.rgb, u_light.rgb, gradient);
            vec4 shapes = vec4(0.0);
            float t = u_time;
            float shift1 = u_shapeRotations.x + t * 4.0 * 0.01745329252;
            float shift2 = u_shapeRotations.y + t * 8.0 * 0.01745329252;
            float shift3 = u_shapeRotations.z + t * 12.0 * 0.01745329252;

            float shape1 = shapeCoverage(
                point, vec2(u_resolution.x * 0.2, u_resolution.y * 0.1) +
                    u_pointer * 25.0 + u_shapeOffsets[0],
                vec2(u_resolution.x * 0.6, u_resolution.y * 0.4),
                shift1, 1.0
            );
            shapes = compositeNormal(shapes, u_shape1, shape1);

            float shape2 = shapeCoverage(
                point, vec2(u_resolution.x * 0.85, u_resolution.y * 0.9) +
                    u_pointer * 50.0 + u_shapeOffsets[1],
                vec2(u_resolution.x * 0.5, u_resolution.y * 0.6),
                shift2, 2.0
            );
            shapes = compositeOverlay(shapes, u_shape2, shape2);

            float shape3 = shapeCoverage(
                point, vec2(u_resolution.x * 0.45, u_resolution.y * 0.55) +
                    u_pointer * 75.0 + u_shapeOffsets[2],
                vec2(u_resolution.x * 0.3, u_resolution.y * 0.3),
                shift3, 3.0
            );
            shapes = compositeNormal(shapes, u_shape3, shape3);

            // Soft radial glow that follows the pointer. Applied before the
            // shapes are composited, so the shapes render on top of it. Lives
            // behind the UI and only renders on home/calendar. u_glow is 0 on
            // touch devices.
            vec2 glowCenter = u_resolution * 0.5 + u_mouse * u_resolution * 0.5;
            float glowRadius = min(u_resolution.x, u_resolution.y) * 1.0;
            float glow = 1.0 - smoothstep(0.0, glowRadius, length(point - glowCenter));
            glow *= glow;
            color = mix(color, u_glowColor, glow * 0.18 * u_glow);

            color = mix(color, shapes.rgb, shapes.a);

            float vignette = clamp(
                length(point - u_resolution * 0.5) / length(u_resolution * 0.5),
                0.0, 1.0
            );
            color = mix(color, vec3(15.0, 23.0, 42.0) / 255.0, vignette * 0.8);

            outputColor = vec4(color, 1.0);
        }
    `;

    function compileShader(type, source) {
        const shader = gl.createShader(type);
        if (!shader) {
            console.error('[background] failed to allocate WebGL shader');
            return null;
        }
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            console.error('[background] shader compile failed:', gl.getShaderInfoLog(shader));
            gl.deleteShader(shader);
            return null;
        }
        return shader;
    }

    const vertexShader = compileShader(gl.VERTEX_SHADER, vertexSource);
    const fragmentShader = compileShader(gl.FRAGMENT_SHADER, fragmentSource);
    if (!vertexShader || !fragmentShader) return;

    const program = gl.createProgram();
    if (!program) {
        console.error('[background] failed to allocate WebGL program');
        return;
    }
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        console.error('[background] shader link failed:', gl.getProgramInfoLog(program));
        gl.deleteProgram(program);
        return;
    }

    const vertexArray = gl.createVertexArray();
    const buffer = gl.createBuffer();
    if (!vertexArray || !buffer) {
        console.error('[background] failed to allocate WebGL geometry');
        return;
    }
    gl.bindVertexArray(vertexArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
        -1, -1, 3, -1, -1, 3,
    ]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const uniform = name => gl.getUniformLocation(program, name);
    const uniforms = {
        resolution: uniform('u_resolution'),
        pixelRatio: uniform('u_pixelRatio'),
        time: uniform('u_time'),
        pointer: uniform('u_pointer'),
        mouse: uniform('u_mouse'),
        glow: uniform('u_glow'),
        glowColor: uniform('u_glowColor'),
        shapeOffsets: uniform('u_shapeOffsets[0]'),
        shapeRotations: uniform('u_shapeRotations'),
        featherWidth: uniform('u_featherWidth'),
        base: uniform('u_base'),
        light: uniform('u_light'),
        shape1: uniform('u_shape1'),
        shape2: uniform('u_shape2'),
        shape3: uniform('u_shape3'),
    };

    function parseColor(value) {
        const hex = /^#([\da-f]{3,8})$/i.exec(value.trim());
        if (hex) {
            let digits = hex[1];
            if (digits.length === 3 || digits.length === 4)
                digits = [...digits].map(char => char + char).join('');
            if (digits.length === 6) digits += 'ff';
            if (digits.length === 8) {
                return [
                    parseInt(digits.slice(0, 2), 16) / 255,
                    parseInt(digits.slice(2, 4), 16) / 255,
                    parseInt(digits.slice(4, 6), 16) / 255,
                    parseInt(digits.slice(6, 8), 16) / 255,
                ];
            }
        }

        const components = value.match(/[\d.]+/g)?.map(Number);
        if (!components || components.length < 3)
            throw new Error(`unsupported background color: ${value}`);
        return [
            components[0] / 255,
            components[1] / 255,
            components[2] / 255,
            components.length > 3 ? components[3] : 1,
        ];
    }

    const shapeElements = [...document.querySelectorAll('.shape')];
    const mobileViewport = window.matchMedia('(max-width: 680px)');
    const STATIC_MOBILE_BACKGROUND = true;
    const MANUAL_FEATHER_ENABLED = true;
    const HOME_SHAPE_FEATHER_WIDTH = 15.0;
    const CALENDAR_SHAPE_FEATHER_WIDTH = 60.0;
    const VIEW_TRANSITION_DURATION_MS = 450;
    const TARGET_FPS = 24;
    const calendarViewElement = document.querySelector('.calendar-view');
    const pageOpenTime = Date.now() / 1000;
    const timeRandom = salt => {
        const value = Math.sin(pageOpenTime * 12.9898 + salt * 78.233) * 43758.5453;
        return value - Math.floor(value);
    };
    const timeOffset = salt => timeRandom(salt) * 32 - 16;
    const mobileShapeOffsets = new Float32Array([
        timeOffset(1), timeOffset(2),
        timeOffset(3), timeOffset(4),
        timeOffset(5), timeOffset(6),
    ]);
    const noShapeOffsets = new Float32Array(6);
    const mobileShapeRotations = new Float32Array([7, 8, 9].map(salt =>
        timeRandom(salt) * Math.PI * 2
    ));
    const noShapeRotations = new Float32Array(3);

    // Palette uniforms change only when the view changes (CSS transitions run for
    // < 1s). Resample on every drawn frame during that window so the color
    // crossfade animates at the same frame rate as the shapes instead of
    // stepping at a lower rate.
    const PALETTE_REFRESH_INTERVAL_MS = 0;
    const PALETTE_SAMPLE_DURATION_MS = 900;
    const palette = {
        base: null,
        light: null,
        shapes: [null, null, null],
        featherWidth: HOME_SHAPE_FEATHER_WIDTH,
        glowColor: [0.5, 0.5, 0.5],
    };
    let paletteDirty = true;
    let paletteSamplingUntil = 0;
    let paletteNextRefreshAt = 0;
    let paletteView = null;

    let pointerX = 0;
    let pointerY = 0;
    let targetX = 0;
    let targetY = 0;
    let running = false;
    let mobileFrameRenderedFor = null;
    let mobileTransitionEndTime = 0;
    let frameId = 0;
    let previousFrameTime = 0;
    let frameAccumulator = 0;

    window.addEventListener('mousemove', event => {
        targetX = (event.clientX / window.innerWidth - 0.5) * 2;
        targetY = (event.clientY / window.innerHeight - 0.5) * 2;
    });

    function resizeCanvas() {
        const width = document.documentElement.clientWidth;
        const height = document.documentElement.clientHeight;
        if (STATIC_MOBILE_BACKGROUND && mobileViewport.matches && mobileFrameRenderedFor)
            return;

        const pixelRatio = Math.min(window.devicePixelRatio || 1, 0.2);
        canvas.width = Math.max(1, Math.round(width * pixelRatio));
        canvas.height = Math.max(1, Math.round(height * pixelRatio));
        gl.viewport(0, 0, canvas.width, canvas.height);
    }

    function refreshPalette(now) {
        const isCalendar = document.body.classList.contains('view-calendar');
        const calendarOpacity = calendarViewElement
            ? Number.parseFloat(getComputedStyle(calendarViewElement).opacity)
            : Number(isCalendar);
        const featherProgress = Number.isFinite(calendarOpacity)
            ? Math.min(1, Math.max(0, calendarOpacity))
            : Number(isCalendar);
        palette.featherWidth = HOME_SHAPE_FEATHER_WIDTH +
            (CALENDAR_SHAPE_FEATHER_WIDTH - HOME_SHAPE_FEATHER_WIDTH) * featherProgress;

        if (mobileViewport.matches) {
            const rootStyle = getComputedStyle(document.documentElement);
            const sceneStyle = isCalendar ? getComputedStyle(document.body) : rootStyle;
            const base = isCalendar ? '--cal-bg-navy' : '--bg-navy';
            const light = isCalendar ? '--cal-bg-navy-light' : '--bg-navy-light';
            const shapePrefix = isCalendar ? '--cal-shape-' : '--shape-';
            palette.base = parseColor(sceneStyle.getPropertyValue(base));
            palette.light = parseColor(
                (isCalendar ? rootStyle : sceneStyle).getPropertyValue(light)
            );
            palette.shapes = [1, 2, 3].map(index => parseColor(
                rootStyle.getPropertyValue(`${shapePrefix}${index}-color`)
            ));
        } else {
            const bodyStyle = getComputedStyle(document.body);
            palette.base = parseColor(bodyStyle.getPropertyValue('--bg-navy'));
            palette.light = parseColor(bodyStyle.getPropertyValue('--bg-navy-light'));
            palette.shapes = [0, 1, 2].map(index => {
                const element = shapeElements[index];
                return element
                    ? parseColor(getComputedStyle(element).backgroundColor)
                    : [0, 0, 0, 0];
            });
        }

        // Glow takes the brightest of the scene's two background colors, lifted
        // toward white, so it matches whatever palette the current view uses
        // (home is purple, calendar is blue) instead of always being blue.
        const glowBase = [0, 1, 2].map(index => Math.max(
            palette.base[index], palette.light[index]
        ));
        palette.glowColor = [
            Math.min(1, glowBase[0] * 1.0 + 0.2),
            Math.min(1, glowBase[1] * 0.5 + 0.2),
            Math.min(1, glowBase[2] * 0.5 + 0.5),
        ];

        paletteView = isCalendar ? 'calendar'
            : document.body.classList.contains('view-home') ? 'home'
            : 'goals';
        paletteDirty = false;
        paletteNextRefreshAt = now + PALETTE_REFRESH_INTERVAL_MS;
    }

    function markPaletteDirty() {
        paletteDirty = true;
        paletteNextRefreshAt = 0;
        paletteSamplingUntil = performance.now() + PALETTE_SAMPLE_DURATION_MS;
    }

    function draw(timestamp) {
        const width = document.documentElement.clientWidth;
        const height = document.documentElement.clientHeight;
        const pixelRatio = canvas.width / Math.max(width, 1);
        const now = typeof timestamp === 'number' ? timestamp : performance.now();

        if (paletteDirty || now < paletteSamplingUntil) {
            if (paletteDirty || now >= paletteNextRefreshAt) refreshPalette(now);
        }

        pointerX += (targetX - pointerX) * 0.05;
        pointerY += (targetY - pointerY) * 0.05;

        gl.useProgram(program);
        gl.bindVertexArray(vertexArray);
        gl.uniform2f(uniforms.resolution, width, height);
        gl.uniform1f(uniforms.pixelRatio, pixelRatio);
        gl.uniform1f(uniforms.time, mobileViewport.matches ? 0 : timestamp * 0.001);
        gl.uniform2f(uniforms.pointer,
            mobileViewport.matches ? 0 : pointerX,
            mobileViewport.matches ? 0 : pointerY);
        gl.uniform2f(uniforms.mouse,
            mobileViewport.matches ? 0 : targetX,
            mobileViewport.matches ? 0 : targetY);
        gl.uniform1f(uniforms.glow, mobileViewport.matches ? 0.0 : 1.0);
        gl.uniform3fv(uniforms.glowColor, palette.glowColor);
        gl.uniform2fv(uniforms.shapeOffsets,
            mobileViewport.matches ? mobileShapeOffsets : noShapeOffsets);
        gl.uniform3fv(uniforms.shapeRotations,
            mobileViewport.matches ? mobileShapeRotations : noShapeRotations);
        gl.uniform1f(uniforms.featherWidth,
            MANUAL_FEATHER_ENABLED ? palette.featherWidth : 0.0);
        gl.uniform4fv(uniforms.base, palette.base);
        gl.uniform4fv(uniforms.light, palette.light);
        gl.uniform4fv(uniforms.shape1, palette.shapes[0]);
        gl.uniform4fv(uniforms.shape2, palette.shapes[1]);
        gl.uniform4fv(uniforms.shape3, palette.shapes[2]);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function scheduleNextFrame() {
        if (!running || frameId) return;
        frameId = requestAnimationFrame(timestamp => {
            frameId = 0;
            if (!running) return;
            if (previousFrameTime === 0) {
                previousFrameTime = timestamp;
            } else {
                frameAccumulator += timestamp - previousFrameTime;
                previousFrameTime = timestamp;
                const frameInterval = 1000 / TARGET_FPS;
                if (frameAccumulator >= frameInterval) {
                    frameAccumulator %= frameInterval;
                    draw(timestamp);
                }
            }
            if (STATIC_MOBILE_BACKGROUND && mobileViewport.matches &&
                timestamp >= mobileTransitionEndTime) {
                draw(timestamp);
                mobileFrameRenderedFor = document.body.classList.contains('view-calendar')
                    ? 'calendar'
                    : 'home';
                stop();
                return;
            }
            scheduleNextFrame();
        });
    }

    function stop() {
        running = false;
        previousFrameTime = 0;
        frameAccumulator = 0;
        if (frameId) cancelAnimationFrame(frameId);
        frameId = 0;
    }

    function reconcileView(forceDraw = false) {
        const isHome = document.body.classList.contains('view-home');
        const isCalendar = document.body.classList.contains('view-calendar');
        const activeView = isHome ? 'home' : isCalendar ? 'calendar' : null;

        if (!activeView) {
            stop();
            mobileFrameRenderedFor = null;
            return;
        }
        if (document.visibilityState === 'hidden') {
            stop();
            return;
        }

        if (STATIC_MOBILE_BACKGROUND && mobileViewport.matches) {
            if (mobileFrameRenderedFor !== activeView || !running) {
                const now = performance.now();
                running = true;
                previousFrameTime = now;
                frameAccumulator = 0;
                mobileTransitionEndTime = now + VIEW_TRANSITION_DURATION_MS;
                draw(now);
                scheduleNextFrame();
            }
            return;
        }

        mobileFrameRenderedFor = null;
        if (!running) {
            running = true;
            previousFrameTime = performance.now();
            draw(previousFrameTime);
            scheduleNextFrame();
        } else if (forceDraw) {
            previousFrameTime = performance.now();
            frameAccumulator = 0;
            draw(previousFrameTime);
        }
    }

    canvas.addEventListener('webglcontextlost', event => {
        event.preventDefault();
        console.warn('[background] WebGL context lost; using CSS background');
        stop();
        document.body.classList.remove('has-webgl-background');
        window.dispatchEvent(new Event('webgl-background-fallback'));
    });
    window.addEventListener('resize', () => {
        resizeCanvas();
        reconcileView(true);
    });
    document.addEventListener('visibilitychange', reconcileView);
    new MutationObserver(() => {
        const view = document.body.classList.contains('view-calendar') ? 'calendar'
            : document.body.classList.contains('view-home') ? 'home'
            : 'goals';
        if (view !== paletteView) {
            paletteView = view;
            markPaletteDirty();
        }
        reconcileView();
    }).observe(document.body, {
        attributes: true,
        attributeFilter: ['class'],
    });
    mobileViewport.addEventListener('change', () => {
        markPaletteDirty();
        reconcileView(true);
    });

    document.body.classList.add('has-webgl-background');
    resizeCanvas();
    reconcileView();
})();
