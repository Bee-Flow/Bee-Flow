/**
 * Sharing a task with colleagues and handing it to one (server routes/coworkShareRoutes.js and
 * routes/coworkHandOverRoutes.js): who it is shared with and as what, replacing that list, the colleagues it can go to
 * (id and name only), and the hand-over, which answers the colleague's new item.
 */

import { api } from '@/core/api/client';
import { field, pick, shapeListOf } from '@/core/api/contract';

import { grantsOf, type Colleague, type Share } from '../model/people';

const path = (id: string) => `/api/cowork/${encodeURIComponent(id)}`;

const readShareList: (raw: unknown) => Share[] = shapeListOf({
    userId: field.str(''),
    role: field.oneOf(['viewer', 'approver'] as const, 'viewer'),
    name: field.strOrNull,
});

const readShares = (raw: unknown): Share[] => readShareList(pick(raw, 'shares')).filter((s) => s.userId);

const readColleagueList: (raw: unknown) => Colleague[] = shapeListOf({ id: field.str(''), name: field.str('') });

export async function getShares(id: string, signal?: AbortSignal): Promise<Share[]> {
    return readShares(await api.get<unknown>(`${path(id)}/shares`, { signal }));
}

/** Replace who it is shared with; `expected` is the list this change was made on, so a change made meanwhile is refused (409). */
export async function setShares(id: string, shares: readonly Share[], expected: readonly Share[]): Promise<Share[]> {
    return readShares(await api.put<unknown>(`${path(id)}/shares`, { shares: grantsOf(shares), expected: grantsOf(expected) }));
}

export interface HandOverInfo {
    colleagues: Colleague[];
    /** It starts on an event, and that start does not go along. */
    dropsStart: boolean;
}

export async function getColleagues(id: string, signal?: AbortSignal): Promise<HandOverInfo> {
    const raw = await api.get<unknown>(`${path(id)}/hand-over/colleagues`, { signal });
    return { colleagues: readColleagueList(pick(raw, 'colleagues')).filter((c) => c.id), dropsStart: pick(raw, 'dropsStart') === true };
}

export async function handOver(id: string, toUserId: string): Promise<{ itemId: string }> {
    return { itemId: field.str('')(pick(await api.post<unknown>(`${path(id)}/hand-over`, { toUserId }), 'itemId')) };
}
