/**
 * "Ready to go live?" for one automation: GET /api/automation/:id/readiness
 * (routes/automation/aiAct.js, automation/readiness.js computeReadiness; needs
 * view access). Advice, not a gate: the server's activate decides on its own.
 *
 *   stepsComplete  the strict validator found nothing (issues: a count, or the list)
 *   lastTest       the newest FINISHED test run (a dry run or the Test button), or null
 *   aiAct          the AI Act check: whether it applies and how it stands
 *   description    the automation has one (recommended)
 *
 * The web reads the same answer in agent-hub api/queries/automation/readiness.ts
 * (parseReadiness); this reader takes the fields the go-live sheet shows.
 */

import { api } from '@/core/api/client';
import { field, nullable, pick, shapeOf } from '@/core/api/contract';

import { flowPath } from './definition';

export type AiActStatus = 'not_required' | 'missing' | 'valid' | 'expired' | 'outdated' | 'prohibited';

const AI_ACT_STATUSES: readonly AiActStatus[] = ['not_required', 'missing', 'valid', 'expired', 'outdated', 'prohibited'];

export interface Readiness {
    stepsComplete: { ok: boolean; issues: number; firstIssue?: { code: string } | null };
    /** `version`: the working version the test ran on; `status`: the run's own status word. */
    lastTest: { ok: boolean; at: string | null; version: number | null; status: string | null } | null;
    aiAct: { required: boolean; status: AiActStatus };
    description: { ok: boolean };
}

/** A count, or the list of the findings themselves (an older server). */
const issueCount = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Array.isArray(v) ? v.length : 0);

/** An ISO time the phone can read, else null. */
const time = (v: unknown): string | null => (typeof v === 'string' && v && !Number.isNaN(Date.parse(v)) ? v : null);

export const readReadiness: (raw: unknown) => Readiness = shapeOf({
    stepsComplete: (v: unknown) => ({
        ok: pick(v, 'ok') === true,
        issues: issueCount(pick(v, 'issues')),
        firstIssue: nullable(shapeOf({ code: field.str('') }))(pick(v, 'firstIssue')),
    }),
    lastTest: nullable(shapeOf({
        ok: (v: unknown) => v === true,
        at: time,
        version: (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null),
        status: (v: unknown) => (typeof v === 'string' && v ? v : null),
    })),
    aiAct: (v: unknown) => ({ required: pick(v, 'required') === true, status: field.oneOf(AI_ACT_STATUSES, 'not_required')(pick(v, 'status')) }),
    description: (v: unknown) => ({ ok: pick(v, 'ok') === true }),
});

export async function getReadiness(id: string, signal?: AbortSignal): Promise<Readiness> {
    return readReadiness(await api.get<unknown>(`${flowPath(id)}/readiness`, { signal }));
}
