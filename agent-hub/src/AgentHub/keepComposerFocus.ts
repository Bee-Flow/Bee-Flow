// The first message of a chat is sent from the composer on the chat's home; the conversation then shows its own
// composer, and the box that had the focus is gone. The focus goes to the conversation's box instead of the top of the
// page, also when that box is drawn again a moment later (the chat gets its address once the server knows it, and the
// view is drawn anew). For a while after sending, a focus that falls to the page goes back to the box; it stops as
// soon as the person puts the focus anywhere else, presses the mouse, or the time is up.
const WATCH_MS = 15_000;
const BOX = '[data-chat-composer] textarea';

export default function keepComposerFocus(doc: Document | undefined = typeof document === 'undefined' ? undefined : document, watchMs = WATCH_MS): void {
    if (!doc?.body) return;
    const home = doc.activeElement;
    let stopped = false;
    const settle = () => {
        if (stopped) return;
        const now = doc.activeElement;
        const lost = !now || now === doc.body || !now.isConnected;
        if (!lost) return;
        const box = doc.querySelector<HTMLTextAreaElement>(BOX);
        if (box && !box.disabled) box.focus();
    };
    const observer = new MutationObserver(settle);
    const onFocusIn = (e: FocusEvent) => {
        const target = e.target as Element | null;
        if (target === home || target?.matches?.(BOX)) return;
        stop();
    };
    const timer = setTimeout(() => stop(), watchMs);
    function stop() {
        stopped = true;
        observer.disconnect();
        clearTimeout(timer);
        doc?.removeEventListener('focusin', onFocusIn, true);
        doc?.removeEventListener('pointerdown', stop, true);
    }
    observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    doc.addEventListener('focusin', onFocusIn, true);
    doc.addEventListener('pointerdown', stop, true);
    requestAnimationFrame(settle);
}

const OPEN_WAIT_MS = 4000;

/**
 * A chat opened from the keyboard (Enter on it in the sidebar): once its message box is drawn the focus goes there,
 * so the next Tab is in the conversation and not further down the sidebar. Waits for the box (the chat may still be
 * loading), and gives up when the person moves the focus or presses the mouse first; after that the box keeps it
 * while the view settles (keepComposerFocus).
 */
export function focusOpenedChat(doc: Document | undefined = typeof document === 'undefined' ? undefined : document, waitMs = OPEN_WAIT_MS): void {
    if (!doc?.body) return;
    const from = doc.activeElement;
    const until = Date.now() + waitMs;
    let left = false;
    const leave = () => { left = true; };
    doc.addEventListener('pointerdown', leave, true);
    const done = () => doc.removeEventListener('pointerdown', leave, true);
    const tick = () => {
        const now = doc.activeElement;
        const moved = now !== from && now !== doc.body && !!now?.isConnected;
        if (left || moved) return void done();
        const box = doc.querySelector<HTMLTextAreaElement>(BOX);
        if (box && !box.disabled) {
            done();
            box.focus();
            keepComposerFocus(doc, waitMs);
            return;
        }
        if (Date.now() < until) requestAnimationFrame(tick);
        else done();
    };
    requestAnimationFrame(tick);
}
