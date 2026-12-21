/**
 * The outer frame of a sealed React block (App Studio's react_block): a sandboxed srcdoc
 * document that holds the frame the component runs in, and whose own policy has
 * `frame-src 'none'`. A frame's navigation is held to the policy of the document that embeds
 * it, so the component's frame can no longer navigate itself (location.href, a meta refresh, a
 * link) to an outside address carrying data, whatever page the app is shown in (the Nextcloud
 * connector serves the SPA with a policy of its own).
 *
 * The outer document runs one script: this relay. It passes on exactly these kinds of message
 * and rebuilds each from its allowed fields, checking where every message came from:
 *   from its parent (the app page)   { type: 'bf-react-props', props }       -> the inner frame
 *                                    { type: 'bf-react-fonts', css }         (host-generated font faces)
 *                                    { type: 'bf-react-result', id, ok }     (ok: a boolean, nothing else)
 *                                    { type: 'bf-reply', id, ok: true, value } | { type: 'bf-reply', id, ok: false, error: { code } }
 *                                      (a code component's call answered; code: a short word, else 'failed')
 *                                    { type: 'bf-state', vars, strings }     (two plain objects)
 *   from the inner frame             { type: 'bf-react-resize', height }     -> the app page
 *                                    { type: 'bf-react-event', event, value, id? }
 *                                    { type: 'bf-call', id, op, name, args } (op: emit, query, setVar or
 *                                      navigate; name: 1 to 64 characters; the app page's broker,
 *                                      runtime/code/capabilityBroker.ts, checks everything else)
 *                                    { type: 'bf-react-render-failed', message } (the component
 *                                      failed to draw: the message cut to 500 characters, never the
 *                                      stack, at most 50 per document)
 *                                    { type: 'bf-react-drawn' }             (it drew without one)
 *                                    { type: 'bf-react-log', level, text }   (only sent when a
 *                                      listener asked for it; level 'error' or 'warn', text cut
 *                                      to 500 characters, at most 50 per document)
 * An id is a safe non-negative integer; an event or a result with any other id is dropped, an
 * event without one passes on without it (nobody waits for its answer). Everything else, from
 * anyone, is dropped.
 *
 * `installRelay` is written into the outer document as its own source text
 * (`(${installRelay})(window, …)`), so it may use nothing from outside its body.
 */

interface RelayWindow {
    parent: { postMessage: (message: unknown, target: string) => void };
    addEventListener: (type: 'message', listener: (e: { source: unknown; data: unknown }) => void) => void;
}

interface RelayFrame {
    contentWindow: { postMessage: (message: unknown, target: string) => void } | null;
}

type Message = {
    message?: unknown; type?: unknown; props?: unknown; height?: unknown; event?: unknown; value?: unknown; id?: unknown; ok?: unknown; level?: unknown; text?: unknown;
    css?: unknown; op?: unknown; name?: unknown; args?: unknown; error?: unknown; vars?: unknown; strings?: unknown; route?: unknown; compiled?: unknown; placement?: unknown; force?: unknown; attempt?: unknown;
};

/** The host is the one window running ReactFrame. The device preview's
 * intermediate document has no controller and never receives app data. */
export function installRelay(win: RelayWindow, frame: RelayFrame, host = win.parent): void {
    const MAX_HEIGHT = 20000;
    const MAX_EVENT_NAME = 40;
    const MAX_LOG_LINES = 50;
    const MAX_LOG_TEXT = 500;
    const CALL_OPS = ['emit', 'query', 'setVar', 'navigate'];
    const MAX_CALL_NAME = 64;
    const MAX_ERROR_CODE = 40;
    // The host allows 192 KiB of font data. Leave room for base64 and the CSS descriptors.
    const MAX_FONT_CSS = 384 * 1024;
    let logged = 0;
    let failures = 0;
    const isId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id >= 0;
    const isPlain = (v: unknown): boolean => v !== null && typeof v === 'object' && !Array.isArray(v);
    /** A call of a code component's capabilities (the app page's broker decides what it may do). */
    const call = (data: Message): Message | null => {
        if (!isId(data.id) || typeof data.op !== 'string' || CALL_OPS.indexOf(data.op) < 0) return null;
        if (typeof data.name !== 'string' || data.name === '' || data.name.length > MAX_CALL_NAME) return null;
        const placement = typeof data.placement === 'string' && data.placement.length <= 120 ? { placement: data.placement } : {};
        return { type: 'bf-call', id: data.id, op: data.op, name: data.name, args: data.args === undefined ? null : data.args, ...placement };
    };
    /** The broker's answer to one call: a value, or an error code and nothing else. */
    const reply = (data: Message): Message | null => {
        if (!isId(data.id)) return null;
        if (data.ok === true) return { type: 'bf-reply', id: data.id, ok: true, value: data.value === undefined ? null : data.value };
        const err = isPlain(data.error) ? (data.error as { code?: unknown }).code : null;
        const code = typeof err === 'string' && err !== '' && err.length <= MAX_ERROR_CODE ? err : 'failed';
        return { type: 'bf-reply', id: data.id, ok: false, error: { code } };
    };
    /** What a code component reads of the app: the variables and texts it declared. */
    const state = (data: Message): Message => ({ type: 'bf-state', vars: isPlain(data.vars) ? data.vars : {}, strings: isPlain(data.strings) ? data.strings : {}, ...(isPlain(data.route) ? { route: data.route } : {}) });
    /**
     * A console line, or a failed draw of the component (its message only, never its stack); each
     * cut to MAX_LOG_TEXT characters and at most MAX_LOG_LINES of a kind per document.
     */
    const notice = (data: Message): Message | null => {
        const failed = data.type === 'bf-react-render-failed';
        const text = failed ? data.message : data.text;
        if (typeof text !== 'string' || (failed ? failures : logged) >= MAX_LOG_LINES) return null;
        if (failed) { failures += 1; return { type: 'bf-react-render-failed', message: text.slice(0, MAX_LOG_TEXT) }; }
        logged += 1;
        return { type: 'bf-react-log', level: data.level === 'warn' ? 'warn' : 'error', text: text.slice(0, MAX_LOG_TEXT) };
    };
    /** What the inner frame may say to the app page, rebuilt from its allowed fields; null for anything else. */
    const outgoing = (data: Message): Message | null => {
        if (data.type === 'bf-call') return call(data);
        if (data.type === 'bf-react-log' || data.type === 'bf-react-render-failed') return notice(data);
        if (data.type === 'bf-react-drawn') return { type: 'bf-react-drawn' };
        if (data.type === 'bf-react-resize') {
            const height = Number(data.height);
            return Number.isFinite(height) && height >= 0 ? { type: 'bf-react-resize', height: Math.min(Math.ceil(height), MAX_HEIGHT) } : null;
        }
        const named = typeof data.event === 'string' && data.event !== '' && data.event.length <= MAX_EVENT_NAME;
        if (data.type !== 'bf-react-event' || !named) return null;
        if (data.id === undefined) return { type: 'bf-react-event', event: data.event, value: data.value };
        return isId(data.id) ? { type: 'bf-react-event', event: data.event, value: data.value, id: data.id } : null;
    };
    const fonts = (css: unknown): Message | null => {
        if (typeof css !== 'string' || css.length > MAX_FONT_CSS) return null;
        if (css && !css.startsWith('@font-face{')) return null;
        return { type: 'bf-react-fonts', css };
    };
    /** What the app page may say to the inner frame, rebuilt the same way. */
    const incoming = (data: Message): Message | null => {
        // One-way, authoring only. Never accept a project from a child frame.
        if (data.type === 'bf-project-update' && typeof data.compiled === 'string' && data.compiled.length <= 32 * 1024 * 1024) {
            const attempt = isId(data.attempt) ? { attempt: data.attempt } : {};
            return { type: 'bf-project-update', compiled: data.compiled, force: data.force === true, ...attempt };
        }
        if (data.type === 'bf-react-fonts') return fonts(data.css);
        if (data.type === 'bf-react-props') return { type: 'bf-react-props', props: data.props };
        if (data.type === 'bf-react-result' && isId(data.id)) return { type: 'bf-react-result', id: data.id, ok: data.ok === true };
        if (data.type === 'bf-reply') return reply(data);
        if (data.type === 'bf-state') return state(data);
        return null;
    };
    win.addEventListener('message', (e) => {
        const data = e.data as Message | null;
        if (!data || typeof data !== 'object') return;
        const inner = frame.contentWindow;
        if (e.source === host) {
            const down = inner ? incoming(data) : null;
            // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- the inner sandboxed srcdoc frame has an opaque origin; it gets the props the app page handed this frame, or one boolean answer
            if (down && inner) inner.postMessage(down, '*');
            return;
        }
        if (!inner || e.source !== inner) return;
        const out = outgoing(data);
        // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- this frame is opaque to its parent, so '*' is the only target; the app page checks an event against the block's wired events and caps its size
        if (out) host.postMessage(out, '*');
    });
}
