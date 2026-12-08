/**
 * Keep the chat's message list at its latest content while the reader is
 * there, and leave it alone once they scroll away. The builder panes'
 * useStickToBottom, for a scroller the hub swaps: the hook binds once to the
 * element its ref holds at mount, while the hub's message list is a different
 * element in the direct chat and the agent chat, and is not there at all on
 * other screens. This binds to whichever element is passed and can be moved.
 *
 * Why observers. The list used to scroll on every `messages` change, but what
 * grows during a stream is mostly not that state: markdown lands up to 150 ms
 * after it (MarkdownRenderer throttles), a code block takes its folded shape,
 * an image or card lays out late. A scroll decided against the DOM of that
 * moment chased a stale bottom, and its "near the bottom" test could read a
 * reader who never moved as gone. Here every growth of the content re-pins,
 * and only the reader's own scroll decides whether to follow.
 *
 * `scrollTop` on the scroller, never scrollIntoView (which also scrolls every
 * scrollable ancestor), and always instant, so our own scroll lands at the
 * bottom and reads as "still following".
 */

/** How far from the bottom still counts as "at the bottom", in px. */
const SLACK_PX = 48;

export interface StickToLatest {
    /** Follow `el` from now on (no-op when it already does; null detaches). */
    bind: (el: HTMLElement | null) => void;
    /** Pin now when following. */
    follow: () => void;
    /** Follow again and pin now (the reader just sent a message). */
    forceStick: () => void;
    detach: () => void;
}

function atBottom(el: HTMLElement): boolean {
    return el.scrollHeight - el.scrollTop - el.clientHeight <= SLACK_PX;
}

export default function createStickToLatest(): StickToLatest {
    let el: HTMLElement | null = null;
    let stuck = true;
    let cleanup: (() => void) | null = null;

    const pin = () => { if (el) el.scrollTop = el.scrollHeight; };
    const follow = () => { if (stuck) pin(); };

    function detach() {
        cleanup?.();
        cleanup = null;
        el = null;
    }

    function bind(next: HTMLElement | null) {
        if (next === el) return;
        detach();
        if (!next) return;
        el = next;
        const target = next;
        stuck = atBottom(target);
        const onScroll = () => { stuck = atBottom(target); };
        // The content box is looked up on every tick: an empty state swapped
        // for the message list replaces the node a one-time lookup would watch.
        const contentNow = () => target.firstElementChild || target;
        const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(follow) : null;
        ro?.observe(target);
        ro?.observe(contentNow());
        // A change that keeps the measured height (a node swapped, markdown
        // landing a beat late) still moves the bottom, and this catches the swap.
        const mo = typeof MutationObserver === 'function'
            ? new MutationObserver(() => { ro?.observe(contentNow()); follow(); })
            : null;
        mo?.observe(target, { childList: true, subtree: true, characterData: true });
        target.addEventListener('scroll', onScroll, { passive: true });
        cleanup = () => {
            ro?.disconnect();
            mo?.disconnect();
            target.removeEventListener('scroll', onScroll);
        };
    }

    function forceStick() {
        stuck = true;
        pin();
    }

    return { bind, follow, forceStick, detach };
}
