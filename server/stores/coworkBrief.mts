/**
 * The instructions of a Cowork item, and which of them a plan was made from, as a hash: the sentence of the item, the
 * apps it may use and the AI it thinks with, which are what its steps are made from (usecases/coworkPlanner.mts). A plan
 * made from other instructions than the saved ones does something else than its owner reads under What, so it cannot be
 * approved (usecases/coworkPlan.mts). A name, a time or a recipient says nothing about it.
 *
 *   - An approved version keeps the instructions it goes with (`cowork_plans.brief_json`), so bringing the version back
 *     brings them back as well (./coworkPlans.mts approvePlan).
 *   - EDITING them (./coworkStore.js updateSchedule) first writes down what they were, where that is not known yet: the
 *     hash on an item whose steps have none (named by hand, from a template, from before it was kept), and the
 *     instructions on its approved version.
 */

import { createHash } from 'node:crypto';
import type { Client, Row } from './lib/coworkDb.mts';

export interface BriefItem { prompt?: string | null; enabledApps?: readonly string[] | null; modelTier?: string | null }
/** The instructions as an approved version keeps them. */
export interface StoredBrief { prompt: string; enabledApps: string[] | null; modelTier: string | null }

export function briefHashOf(item: BriefItem): string {
    const apps = Array.isArray(item.enabledApps) ? [...item.enabledApps].sort() : null;
    const tier = item.modelTier && item.modelTier !== 'auto' ? item.modelTier : null;
    return createHash('sha256').update(JSON.stringify([(item.prompt ?? '').trim(), apps, tier])).digest('hex');
}

/** The plan was made from other instructions than the item's saved ones. Not known (none recorded) is not older. */
export const madeFromOther = (item: BriefItem, madeFrom: string | null | undefined): boolean => !!madeFrom && madeFrom !== briefHashOf(item);

/** The item's instructions, as they are kept. */
export const storedBriefOf = (item: BriefItem): StoredBrief => ({
    prompt: item.prompt ?? '', enabledApps: Array.isArray(item.enabledApps) ? [...item.enabledApps] : null, modelTier: item.modelTier ?? null,
});

const list = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null);

function parsed(json: unknown): unknown {
    if (typeof json !== 'string' || !json) return null;
    try { return JSON.parse(json) as unknown; } catch { return null; }
}

/** Kept instructions as they were; null when none were kept, or they cannot be read. */
export function storedBriefIn(json: unknown): StoredBrief | null {
    const v = parsed(json) as { prompt?: unknown; enabledApps?: unknown; modelTier?: unknown } | null;
    if (!v || typeof v !== 'object' || typeof v.prompt !== 'string') return null;
    return { prompt: v.prompt, enabledApps: list(v.enabledApps), modelTier: typeof v.modelTier === 'string' ? v.modelTier : null };
}

/** The instructions of a row. */
export const briefOfRow = (r: Row): StoredBrief => ({
    prompt: typeof r.prompt === 'string' ? r.prompt : '', enabledApps: list(parsed(r.enabled_apps)), modelTier: typeof r.model_tier === 'string' ? r.model_tier : null,
});

/** Fields of an update that change the instructions. */
const BRIEF_FIELDS = ['prompt', 'enabledApps', 'modelTier'] as const;
export const changesBrief = (updates: Record<string, unknown>): boolean => BRIEF_FIELDS.some((f) => updates[f] !== undefined);

/**
 * Right before an edit of the instructions, in its transaction: what they were is written down where it is not known yet.
 * `row` is the item's row, held for the edit. An edit that leaves them as they are writes nothing.
 */
export async function keepBriefBefore(q: Client, row: Row, updates: Record<string, unknown>): Promise<void> {
    const before = briefOfRow(row);
    const after = { ...before, ...Object.fromEntries(BRIEF_FIELDS.filter((f) => updates[f] !== undefined).map((f) => [f, updates[f]])) } as BriefItem;
    const hash = briefHashOf(before);
    if (!row.plan_automation_id || briefHashOf(after) === hash) return;
    await q.query('UPDATE cowork_schedules SET plan_brief_hash = $2 WHERE id = $1 AND plan_brief_hash IS NULL', [row.id, hash]);
    await q.query(
        'UPDATE cowork_plans SET brief_json = $2 WHERE id = $1 AND brief_json IS NULL AND (brief_hash IS NULL OR brief_hash = $3)',
        [row.plan_id ?? null, JSON.stringify(before), hash],
    );
}
