import type React from 'react';

/**
 * Arrow keys move through a row of choices (tabs, a segmented control), Home
 * and End jump to the ends, and the choice that gets the focus is chosen, as
 * the ARIA tabs and radio-group patterns describe. Only the chosen one is in
 * the Tab order (tabIndex 0); the others are -1.
 */
export function onRovingKeyDown<T extends string>(
    e: React.KeyboardEvent<HTMLElement>,
    ids: readonly T[],
    current: T,
    choose: (id: T) => void,
): void {
    const at = ids.indexOf(current);
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (at + 1) % ids.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (at - 1 + ids.length) % ids.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = ids.length - 1;
    if (next === null) return;
    e.preventDefault();
    choose(ids[next]);
    // The handler sits on each choice; its row holds them all.
    const row = e.currentTarget.parentElement ?? e.currentTarget;
    const buttons = row.querySelectorAll<HTMLElement>('[data-roving]');
    buttons[next]?.focus();
}
