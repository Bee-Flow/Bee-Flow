/**
 * Cowork's proposals for a task's steps (server routes/coworkProposalRoutes.js): list them, approve the one that was
 * looked at (its fingerprint), put one aside ("Not now"), or bring an earlier approved version back (Undo). Approve
 * and dismiss answer the list as it is then.
 */

import { api } from '@/core/api/client';
import { field, nullable, pick, shapeListOf, shapeOf } from '@/core/api/contract';

import type { CoworkProposal } from '../model/proposals';

const path = (id: string) => `/api/cowork/${encodeURIComponent(id)}`;

const readChange = (raw: unknown) => ({
    id: field.str('')(pick(raw, 'id')),
    title: field.str('')(pick(raw, 'title')),
    change: field.oneOf(['added', 'changed', 'removed'] as const, 'changed')(pick(raw, 'change')),
    text: shapeListOf({ before: field.str(''), after: field.str('') })(pick(raw, 'text')),
});

const readList: (raw: unknown) => CoworkProposal[] = shapeListOf({
    id: field.str(''),
    kind: field.oneOf(['repair', 'fixed_step'] as const, 'repair'),
    reasonCode: field.str(''),
    stepTitle: field.strOrNull,
    status: field.oneOf(['open', 'approved', 'dismissed', 'stale'] as const, 'stale'),
    fingerprint: field.str(''),
    decidedAt: field.strOrNull,
    changes: field.list(readChange),
    widens: field.strArray,
    replay: nullable(shapeOf({ same: field.num(0), differs: field.num(0), partial: field.num(0) })),
    undoVersion: field.numOrNull,
    steps: shapeListOf({ id: field.str(''), title: field.str('') }),
});

/** `{ proposals }`; an entry without an id cannot be decided and is dropped. */
export function readProposals(raw: unknown): CoworkProposal[] {
    return readList(pick(raw, 'proposals')).filter((p) => p.id);
}

export async function listProposals(id: string, signal?: AbortSignal): Promise<CoworkProposal[]> {
    return readProposals(await api.get<unknown>(`${path(id)}/proposals`, { signal }));
}

export async function approveProposal(id: string, proposalId: string, fingerprint: string): Promise<CoworkProposal[]> {
    return readProposals(await api.post<unknown>(`${path(id)}/proposals/${encodeURIComponent(proposalId)}/approve`, { fingerprint }));
}

export async function dismissProposal(id: string, proposalId: string): Promise<CoworkProposal[]> {
    return readProposals(await api.post<unknown>(`${path(id)}/proposals/${encodeURIComponent(proposalId)}/dismiss`, {}));
}

/** Approve an earlier version of the steps again. */
export async function restorePlan(id: string, version: number): Promise<void> {
    await api.post(`${path(id)}/plan/restore`, { version });
}
