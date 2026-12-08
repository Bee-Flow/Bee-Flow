/**
 * A task's target over /api/cowork/:id/goal (server routes/coworkGoalRoutes.js): read it, write its sentence (a new
 * sentence takes the check off), have Cowork draft the check (POST /goal/check), approve the check that was read (its
 * fingerprint), and take the target off. Every answer carries the goal as it now is.
 */

import { api } from '@/core/api/client';
import { field, nullable, pick, shapeListOf, shapeOf } from '@/core/api/contract';

import type { CoworkGoal } from '../model/target';

const path = (id: string) => `/api/cowork/${encodeURIComponent(id)}/goal`;

const readCount = nullable(shapeOf({ met: field.numOrNull, total: field.numOrNull, period: field.strOrNull }));
const readCheck = nullable(
    shapeOf({ readsOnly: field.bool(false), fingerprint: field.str(''), steps: shapeListOf({ id: field.str(''), title: field.str('') }) }),
);

/** `{ goal }`: the goal, or null without one. */
export function readGoal(raw: unknown): CoworkGoal | null {
    const goal = pick(raw, 'goal');
    const sentence = pick(goal, 'sentence');
    if (typeof sentence !== 'string' || !sentence) return null;
    return {
        sentence,
        targetPercent: field.num(100)(pick(goal, 'targetPercent')),
        check: readCheck(pick(goal, 'check')),
        checkSummary: field.strOrNull(pick(goal, 'checkSummary')),
        approved: nullable(shapeOf({ fingerprint: field.str('') }))(pick(goal, 'approved')),
        upToDate: pick(goal, 'upToDate') === true,
        count: readCount(pick(goal, 'count')),
    };
}

export async function getGoal(id: string, signal?: AbortSignal): Promise<CoworkGoal | null> {
    return readGoal(await api.get<unknown>(path(id), { signal }));
}

export async function saveGoal(id: string, sentence: string, targetPercent: number): Promise<CoworkGoal | null> {
    return readGoal(await api.put<unknown>(path(id), { sentence, targetPercent }));
}

export async function draftCheck(id: string): Promise<CoworkGoal | null> {
    return readGoal(await api.post<unknown>(`${path(id)}/check`, {}, { timeoutMs: 120_000 }));
}

export async function approveCheck(id: string, fingerprint: string): Promise<CoworkGoal | null> {
    return readGoal(await api.post<unknown>(`${path(id)}/approve`, { fingerprint }));
}

export async function removeGoal(id: string): Promise<void> {
    await api.delete(path(id));
}
