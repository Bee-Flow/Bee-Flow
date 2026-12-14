import { useEffect, useState } from 'react';
import type { RecipeStep } from '@/api/studioWarehouseModels';
import { readDraft, writeDraft } from './recipeDraft';

/** Keep only recipe instructions, never rows, profiles or the data in a preview. */
interface Position { steps: RecipeStep[]; selected: number }
interface History {
    past: Position[];
    present: Position;
    future: Position[];
    at: number | null;
    published: string;
    conflict: boolean;
}

const LIMIT = 50;

/** The server may reorder object keys, but a change in the order of steps matters. */
function stableText(v: unknown): string {
    return JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x)
        ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]]))
        : x));
}

function changedStepCount(saved: RecipeStep[], steps: RecipeStep[]): number {
    const differ = steps.filter((s, i) => stableText(s) !== stableText(saved[i])).length;
    return differ + Math.max(0, saved.length - steps.length);
}

function start(published: string, steps: RecipeStep[], at: number | null = null): History {
    return { past: [], present: { steps, selected: steps.length - 1 }, future: [], at, published, conflict: false };
}

/** A save elsewhere can update a clean editor. Keep a local draft and flag a conflict until reviewed. */
function follow(h: History, published: string, saved: RecipeStep[]): History {
    const present = stableText(h.present.steps);
    if (present === h.published || present === published) return start(published, saved);
    return { ...h, published, conflict: true };
}

function travel(h: History, direction: 'past' | 'future'): History {
    const list = h[direction];
    const present = list.at(-1);
    if (!present) return h;
    const other = direction === 'past' ? 'future' : 'past';
    return { ...h, [direction]: list.slice(0, -1), [other]: [...h[other], h.present], present, at: Date.now() };
}

export function useRecipeHistory(appId: string, tableId: string, saved: RecipeStep[]) {
    const published = stableText(saved);
    const [history, setHistory] = useState(() => {
        const kept = readDraft(appId, tableId);
        const initial = start(published, kept?.steps ?? saved, kept?.at);
        initial.conflict = !!kept?.conflict || (kept?.base !== undefined && kept.base !== published);
        return initial;
    });
    if (history.published !== published) setHistory(follow(history, published, saved));
    const { present, at, past, future } = history;
    const { steps, selected } = present;
    const changed = stableText(steps) !== published;
    useEffect(() => {
        writeDraft(appId, tableId, changed ? { steps, at: at ?? 0, base: published, conflict: history.conflict } : null);
    }, [appId, tableId, steps, changed, at, published, history.conflict]);

    const commit = (next: RecipeStep[], index: number) => {
        if (stableText(steps) === stableText(next)) return;
        setHistory({ ...history, past: [...past, present].slice(-LIMIT), present: { steps: next, selected: index }, future: [], at: Date.now() });
    };
    return {
        steps, selected, changed, changedSteps: changedStepCount(saved, steps), draftAt: at,
        conflict: changed && history.conflict,
        canUndo: past.length > 0, canRedo: future.length > 0,
        commit,
        select: (index: number) => setHistory((h) => ({ ...h, present: { ...h.present, selected: index } })),
        discard: () => setHistory(start(published, saved)),
        undo: () => setHistory((h) => travel(h, 'past')),
        redo: () => setHistory((h) => travel(h, 'future')),
    };
}
