import { useEffect, type RefObject } from 'react';

/** Marks a control the arrow keys move between (file rows, version lines, pictures). */
export const ROW_TARGET = 'data-file-open';
export const rowTarget = { [ROW_TARGET]: '' } as const;

const KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End']);

/**
 * The arrow keys move between the marked controls inside `root`, Home and End to the ends; from a search field
 * ArrowDown goes to the first one. Tab still reaches every control on the way.
 */
export function moveBetweenRows(e: KeyboardEvent, root: HTMLElement): void {
    if (!KEYS.has(e.key)) return;
    const target = e.target as HTMLElement;
    const all = [...root.querySelectorAll<HTMLElement>(`[${ROW_TARGET}]`)];
    if (all.length === 0) return;
    const fromSearch = target instanceof HTMLInputElement && target.type === 'search';
    if (fromSearch && e.key !== 'ArrowDown') return;
    if (!fromSearch && !target.hasAttribute(ROW_TARGET)) return;
    const at = all.indexOf(target);
    let next = 0;
    if (e.key === 'End') next = all.length - 1;
    else if (e.key === 'ArrowDown') next = fromSearch ? 0 : Math.min(at + 1, all.length - 1);
    else if (e.key === 'ArrowUp') next = Math.max(at - 1, 0);
    e.preventDefault();
    e.stopPropagation();
    all[next]?.focus();
}

/** Arrow keys between the marked controls inside `root` while `active` (it changes when the list appears or goes). */
export function useRowKeys(root: RefObject<HTMLElement | null>, active: boolean): void {
    useEffect(() => {
        const el = root.current;
        if (!el || !active) return undefined;
        const onKey = (e: KeyboardEvent) => moveBetweenRows(e, el);
        el.addEventListener('keydown', onKey);
        return () => el.removeEventListener('keydown', onKey);
    }, [root, active]);
}
