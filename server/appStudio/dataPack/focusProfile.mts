/**
 * The column profile the focus packet carries for the model table that is open in the query
 * editor: the counts of every column after the step in view, read once and kept while the table,
 * its steps, its row count and which of its columns are personal stay the same, so a run of
 * questions about one table reads the rows once, and a column marked personal later never keeps the
 * range it had before.
 *
 * Who: the owner, while the assistant in the query editor is on (the caller passes `recipeOn`);
 * a builder of the app reads no raw rows and gets no profile. Best effort: a refusal, an error or a
 * slow read (FOCUS_PROFILE_MS) leaves the packet without a profile, and the turn goes on.
 *
 * What leaves this file is profileForAi's profile (columnProfile.mts): a personal column has its
 * counts only. The focus packet then drops the values of every text column too.
 */

import { appOf, toolDeps, type Draft, type ToolDeps } from '../warehouse/toolDeps.mts';
import { profileStep, type StepProfile } from '../warehouse/queryPreview.mts';
import { profileForAi } from '../warehouse/columnProfile.mts';
import { recipeToolDeps, type RecipeToolDeps } from '../warehouse/recipeTools.mts';
import { candidateOf } from '../warehouse/modelTables.mts';
import { personalFieldsOf } from '../warehouse/personalKeys.mts';
import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import type { FocusProfile } from './focusPacket.mts';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** A profile read that takes longer is given up for this turn. */
export const FOCUS_PROFILE_MS = 3_000;
const KEEP_MS = 10 * 60_000;
const MAX_KEPT = 32;

const kept = new Map<string, { at: number; profile: FocusProfile }>();

export interface FocusProfileDeps {
    read(draft: Draft, input: { tableId: string; steps: unknown[]; upTo: number }): Promise<StepProfile>;
    now(): number;
}

export const focusProfileDeps: FocusProfileDeps = {
    read: (draft, input) => {
        const deps: ToolDeps = toolDeps;
        const rd: RecipeToolDeps = recipeToolDeps;
        const app = appOf(draft);
        return profileStep(app, app.userId, input, rd.modelDeps(draft, deps));
    },
    now: () => Date.now(),
};

/** Forget every kept profile (tests). */
export function clearFocusProfiles(): void {
    kept.clear();
}

/**
 * What a kept profile is valid for: the app, the table, its steps up to the step in view, its row
 * count, and the personal columns after that step (profileStep marks them so; a personal column's
 * range never leaves profileForAi).
 */
function keyOf(draft: Draft, table: Obj, steps: unknown[], upTo: number): string {
    const tableId = String(table.id);
    const rows = isObject(draft.rowCounts) ? String(draft.rowCounts[tableId] ?? '') : '';
    const model = draft.dataModel as Obj;
    const personal = personalFieldsOf(model, candidateOf(model, table, steps.slice(0, upTo + 1)));
    const marks = Object.keys(personal).sort().map((k) => `${k}:${personal[k]}`);
    return [String(draft.appId), tableId, upTo, rows, JSON.stringify(steps.slice(0, upTo + 1)), JSON.stringify(marks)].join('|');
}

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | null> => new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    p.then((v) => { clearTimeout(timer); resolve(v); }, () => { clearTimeout(timer); resolve(null); });
});

/** Model table `tableId` with its saved steps, or null when it is not a model table with steps. */
function modelStepsOf(draft: Draft, tableId: string): { table: Obj; steps: unknown[] } | null {
    const model = isObject(draft.dataModel) ? draft.dataModel : null;
    const table = model && Array.isArray(model.tables) ? model.tables.find((t) => isObject(t) && t.id === tableId) : null;
    if (!isObject(table) || !isModelTable(table) || !isObject(table.recipe)) return null;
    const steps = table.recipe.steps;
    return Array.isArray(steps) && steps.length ? { table, steps } : null;
}

/** The step a profile is read after: the one pointed at, else the last. */
function stepUpTo(steps: readonly unknown[], stepIndex: unknown): number {
    const last = steps.length - 1;
    return typeof stepIndex === 'number' && Number.isInteger(stepIndex) ? Math.max(0, Math.min(last, stepIndex)) : last;
}

/** Read a profile; null when the read fails, has errors or takes too long. */
async function readProfile(draft: Draft, at: { tableId: string; steps: unknown[]; upTo: number }, deps: FocusProfileDeps): Promise<FocusProfile | null> {
    const read = await withTimeout(deps.read(draft, at), FOCUS_PROFILE_MS);
    if (!read || read.errors.length) return null;
    const safe = profileForAi(read);
    return {
        rows: safe.rows, truncated: safe.truncated, leftOut: safe.leftOut,
        columns: safe.columns.map((c) => ({ key: c.key, type: c.type, filled: c.filled, empty: c.empty, distinct: c.distinct, min: c.min, max: c.max, personal: c.personal })),
    };
}

/**
 * The profile of the model table `tableId` after step `stepIndex` (the last without it), or null.
 * `recipeOn`: the assistant in the query editor is on for this app's organisation.
 */
export async function focusProfile(draft: Draft & { buildRole?: unknown }, o: { tableId: unknown; stepIndex?: unknown; recipeOn: boolean }, deps: FocusProfileDeps = focusProfileDeps): Promise<FocusProfile | null> {
    if (!o.recipeOn || draft.buildRole === 'builder' || !draft.appId || typeof o.tableId !== 'string') return null;
    const found = modelStepsOf(draft, o.tableId);
    if (!found) return null;
    const { steps } = found;
    const upTo = stepUpTo(steps, o.stepIndex);
    const key = keyOf(draft, found.table, steps, upTo);
    const now = deps.now();
    const hit = kept.get(key);
    if (hit && now - hit.at < KEEP_MS) return hit.profile;
    const profile = await readProfile(draft, { tableId: o.tableId, steps, upTo }, deps);
    if (!profile) return null;
    if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value as string);
    kept.set(key, { at: now, profile });
    return profile;
}
