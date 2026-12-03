import { useEffect, type RefObject } from 'react';
import { ROW_TARGET } from './FileRow';

const KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End']);

/**
 * The arrow keys move between the files of a list (their rows, open versions and pictures), Home and End to the
 * ends; from the search field ArrowDown goes to the first file. Tab still reaches every control on the way.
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
    all[next]?.focus();
}

/** Arrow keys between the files inside `root` while it is mounted; `shown` changes when the list appears or goes. */
export function useRowKeys(root: RefObject<HTMLElement | null>, shown: boolean): void {
    useEffect(() => {
        const el = root.current;
        if (!el) return undefined;
        const onKey = (e: KeyboardEvent) => moveBetweenRows(e, el);
        el.addEventListener('keydown', onKey);
        return () => el.removeEventListener('keydown', onKey);
    }, [root, shown]);
}
