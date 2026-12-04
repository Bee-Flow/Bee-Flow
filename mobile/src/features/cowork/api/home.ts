/**
 * Cowork's home (GET /api/cowork/home?from&to, server usecases/coworkHome.mts): the owner's day (what ran, what is
 * next), what Cowork cost in AI this month, how much of the organisation's monthly budget is used, and how each
 * task's newest finished run ended. The day is the phone's: its start and end go along as ISO times.
 */

import { api } from '@/core/api/client';
import { field, nullable, pick, shapeListOf, shapeOf } from '@/core/api/contract';

import type { CoworkHome } from '../model/home';

const readCost = nullable(
    shapeOf({
        byCurrency: (value: unknown) => readNumbers(value),
        calls: field.num(0),
    }),
);

function readNumbers(value: unknown): Record<string, number> {
    if (!value || typeof value !== 'object') return {};
    return Object.fromEntries(Object.entries(value).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1])));
}

function readStrings(value: unknown): Record<string, string> {
    if (!value || typeof value !== 'object') return {};
    return Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

export function readHome(raw: unknown): CoworkHome {
    const budget = pick(raw, 'budget');
    const percent = field.numOrNull(pick(budget, 'percent'));
    return {
        today: shapeListOf({
            kind: field.oneOf(['ran', 'next'] as const, 'ran'),
            itemId: field.str(''),
            title: field.str(''),
            at: field.strOrNull,
            status: field.strOrNull,
            runId: field.strOrNull,
        })(pick(raw, 'today')).filter((e) => e.itemId),
        cost: readCost(pick(raw, 'cost')),
        budgetPercent: percent,
        outcomes: readStrings(pick(raw, 'outcomes')),
    };
}

/** Today on the phone's clock, as the server wants it. */
export function todayBounds(now: Date = new Date()): { from: string; to: string } {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return { from: start.toISOString(), to: end.toISOString() };
}

export async function getHome(signal?: AbortSignal, now: Date = new Date()): Promise<CoworkHome> {
    return readHome(await api.get<unknown>('/api/cowork/home', { signal, query: todayBounds(now) }));
}
