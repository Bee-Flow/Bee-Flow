// Where the toast stack stands: the bottom-right corner, lifted above whatever it would cover there: the chat's message
// box (a chat at full width, a phone) and the action row of an open dialog or side panel ("Save", "Run", "Save
// changes" sit in exactly that corner of a right-hand drawer). A toast never lies over what the person is typing in,
// nor over the button they are about to press.
import { useLayoutEffect, type RefObject } from 'react';

/**
 * Boxes toasts must not cover: the chat composer, the footer of any dialog or drawer (where its primary buttons
 * are), and anything that marks itself with `data-toast-avoid` (a save bar outside a dialog).
 */
const AVOID = '[data-chat-composer], [role="dialog"] footer, [role="alertdialog"] footer, [data-toast-avoid]';
/** The toast column: its width and its margin from the window's edges (max-w-sm + right-4). */
const COLUMN_PX = 384 + 16;
const EDGE_PX = 16;

interface Rect { left: number; top: number; right: number; bottom: number; width: number; height: number }

/**
 * How far (px) the stack must rise to clear every box it would otherwise lie on. `stackHeight` is the height of the
 * toasts themselves: a box overlaps when it shares any of the column, not only when it touches the window's bottom.
 * Rising above one box can put the stack on the next one up, so it keeps rising until nothing overlaps.
 */
export function liftOver(boxes: readonly Rect[], view: { width: number; height: number }, stackHeight = 0): number {
    const shown = boxes.filter((b) => b.width && b.height && b.right > view.width - COLUMN_PX && b.left < view.width - EDGE_PX);
    let lift = 0;
    for (let pass = 0; pass <= shown.length; pass++) {
        const bottom = view.height - EDGE_PX - lift;
        const top = bottom - stackHeight;
        let moved = false;
        for (const b of shown) {
            if (b.top >= bottom || b.bottom < top) continue;
            const need = Math.round(view.height - b.top);
            if (need > lift) { lift = need; moved = true; }
        }
        if (!moved) break;
    }
    return lift;
}

/**
 * Keeps `--toast-lift` on the stack current while it shows toasts (`count`: how many, so a taller stack re-measures).
 * It also re-measures when the page changes under the toasts (a dialog or side panel opens or closes) and when a panel
 * has finished sliding in, at most once per frame.
 */
export function useToastLift(stack: RefObject<HTMLElement | null>, count: number): void {
    useLayoutEffect(() => {
        const el = stack.current;
        if (!el || count === 0) return undefined;
        const place = () => {
            const boxes = [...document.querySelectorAll<HTMLElement>(AVOID)].map((b) => b.getBoundingClientRect());
            const height = el.getBoundingClientRect().height;
            el.style.setProperty('--toast-lift', `${liftOver(boxes, { width: window.innerWidth, height: window.innerHeight }, height)}px`);
        };
        let frame = 0;
        const placeSoon = () => {
            if (frame) return;
            frame = window.requestAnimationFrame(() => { frame = 0; place(); });
        };
        place();
        const pageChanges = new MutationObserver(placeSoon);
        pageChanges.observe(document.body, { childList: true, subtree: true });
        window.addEventListener('resize', place);
        document.addEventListener('transitionend', placeSoon);
        document.addEventListener('animationend', placeSoon);
        return () => {
            pageChanges.disconnect();
            if (frame) window.cancelAnimationFrame(frame);
            window.removeEventListener('resize', place);
            document.removeEventListener('transitionend', placeSoon);
            document.removeEventListener('animationend', placeSoon);
        };
    }, [stack, count]);
}
