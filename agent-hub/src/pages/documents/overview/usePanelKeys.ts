// The file open on the right behaves like a dialog for the keyboard: Escape closes it (unless a menu or dialog inside
// it takes the Escape first), and the focus goes back to the row that opened it (found again by its id: the list
// beside an open file draws other rows than the full list), with its list of versions unfolded again when a version
// from that list was on the right. Over the whole screen (a phone, a big zoom) Tab stays
// inside the panel, so the focus never wanders into the page hidden behind it.
import { useEffect, useRef, type RefObject } from 'react';
import type { FileViewer } from './useFileViewer';

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), iframe, [tabindex]:not([tabindex="-1"])';

/** The row of this item, at its name (the control the arrow keys move between). */
function rowOf(id: string): HTMLElement | null {
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-row-id]')).find((el) => el.getAttribute('data-row-id') === id);
    return row?.querySelector<HTMLElement>('[data-file-open]') ?? null;
}

/** The row's list of versions unfolded again (a version opened from it was on the right), when it has one. */
function unfoldVersions(id: string): void {
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-row-id]')).find((el) => el.getAttribute('data-row-id') === id);
    row?.querySelector<HTMLElement>('[data-testid="file-row-expand"][aria-expanded="false"]')?.click();
}

/** Tab and Shift+Tab go round inside `root`. */
function keepTabInside(e: KeyboardEvent, root: HTMLElement): void {
    const all = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.getClientRects().length > 0 || el === document.activeElement);
    if (!all.length) return;
    const first = all[0] as HTMLElement;
    const last = all[all.length - 1] as HTMLElement;
    const inside = root.contains(document.activeElement);
    if (e.shiftKey && (document.activeElement === first || !inside)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !inside)) { e.preventDefault(); first.focus(); }
}

export function usePanelKeys(viewer: FileViewer, fullScreen: boolean, frame: RefObject<HTMLElement | null>): void {
    const openId = viewer.viewed?.item.id ?? null;
    const last = useRef<string | null>(null);
    // A version picked from the row's list (not simply its newest): closing shows that list again.
    const pickedVersion = useRef(false);
    const shownVersion = viewer.side.file?.version ?? null;
    useEffect(() => {
        if (openId) pickedVersion.current = shownVersion !== null;
    }, [openId, shownVersion]);
    const { close } = viewer.side;
    useEffect(() => {
        if (!openId) return undefined;
        const onKey = (e: KeyboardEvent) => {
            if (e.defaultPrevented) return;
            const target = e.target as HTMLElement | null;
            if (e.key === 'Escape') {
                if (target?.closest('[role="menu"], [role="dialog"], [role="listbox"]')) return;
                e.preventDefault();
                close();
            } else if (e.key === 'Tab' && fullScreen && frame.current) {
                keepTabInside(e, frame.current);
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [openId, fullScreen, frame, close]);
    // Closed: the focus goes back to the row that was open, once the list has drawn it again.
    useEffect(() => {
        const was = last.current;
        last.current = openId;
        if (!was || openId) return undefined;
        const unfold = pickedVersion.current;
        const raf = requestAnimationFrame(() => {
            if (unfold) unfoldVersions(was);
            if (document.activeElement && document.activeElement !== document.body) return;
            rowOf(was)?.focus();
        });
        return () => cancelAnimationFrame(raf);
    }, [openId]);
}
