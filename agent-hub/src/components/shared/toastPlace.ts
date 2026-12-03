// Where the toast stack stands: the bottom-right corner, lifted above the chat's message box when that box reaches
// into the corner (a chat at full width, a phone), so a toast never lies over what the person is typing in.
import { useLayoutEffect, type RefObject } from 'react';

/** Boxes toasts must not cover. */
const INPUTS = '[data-chat-composer]';
/** The toast column: its width and its margin from the window's edges (max-w-sm + right-4). */
const COLUMN_PX = 384 + 16;
const GAP_PX = 8;

interface Rect { left: number; top: number; right: number; bottom: number; width: number; height: number }

/** How far (px) the stack must rise to clear every box that reaches into its corner. */
export function liftOver(boxes: readonly Rect[], view: { width: number; height: number }): number {
    let lift = 0;
    for (const b of boxes) {
        if (!b.width || !b.height || b.right < view.width - COLUMN_PX || b.bottom < view.height - GAP_PX * 2) continue;
        lift = Math.max(lift, Math.round(view.height - b.top));
    }
    return lift;
}

/** Keeps `--toast-lift` on the stack current while it shows toasts. */
export function useToastLift(stack: RefObject<HTMLElement | null>, showing: boolean): void {
    useLayoutEffect(() => {
        const el = stack.current;
        if (!el || !showing) return undefined;
        const place = () => {
            const boxes = [...document.querySelectorAll<HTMLElement>(INPUTS)].map((b) => b.getBoundingClientRect());
            el.style.setProperty('--toast-lift', `${liftOver(boxes, { width: window.innerWidth, height: window.innerHeight })}px`);
        };
        place();
        window.addEventListener('resize', place);
        return () => window.removeEventListener('resize', place);
    }, [stack, showing]);
}
