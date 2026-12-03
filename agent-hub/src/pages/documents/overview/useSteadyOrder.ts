// The list does not move under the pointer. While the person points at the list (about to click a row, a "+2" or a
// menu), an answer that reorders it (a colleague changed a file, a chat made one) keeps the rows where they were: the
// rows already on screen keep their order, a row that came in stands at the top, a row that went is gone, and every
// row shows its newest name and facts. Once the pointer leaves, the list takes its own order again; an order the
// person asks for (a heading, a chip, a search: another `asked`) is never held back.
import { useState } from 'react';

const sameOrder = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, i) => id === b[i]);

/** The items in the order last shown while `held`, else as they come (that order is remembered). */
export function steadyOrder<T extends { id: string }>(items: readonly T[], shown: readonly string[]): T[] {
    const at = new Map(shown.map((id, i) => [id, i]));
    const arrived = items.filter((i) => !at.has(i.id));
    const kept = items.filter((i) => at.has(i.id)).sort((a, b) => (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0));
    return [...arrived, ...kept];
}

export function useSteadyOrder<T extends { id: string }>(items: T[], held: boolean, asked = ''): T[] {
    const ids = items.map((i) => i.id);
    const [shown, setShown] = useState<{ ids: readonly string[]; asked: string }>({ ids, asked });
    // The order on screen follows the list while nobody points at it, or when the person asked for another (state
    // kept from the last render, React's pattern for a value that follows a prop).
    const follow = !held || shown.asked !== asked;
    if (follow && (shown.asked !== asked || !sameOrder(shown.ids, ids))) setShown({ ids, asked });
    return follow ? items : steadyOrder(items, shown.ids);
}
