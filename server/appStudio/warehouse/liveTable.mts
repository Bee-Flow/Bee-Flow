/**
 * Was the raw table of a source part of the app that is live? Removing a name the live publication
 * had asks a person's reason (appStudio/goLive/modelGate.mts compares with the data model of the
 * live publication's snapshot); a source and raw table made after it go without one. The Sources
 * tab shows it per source (warehouseService.mts), so the removal dialog asks the reason only then,
 * and the removal route (wizard.mts) refuses without one before anything is saved.
 *
 * The rule is the gate's: an app that is not published has nothing live; a published app without a
 * kept snapshot counts the model as it is stored now. Nor is a reason asked where the gate would not
 * keep it: under the check policy `off`, or for an app that was published before the check and has
 * no baseline yet (the gate looks at none of its removals).
 */

import { createRequire } from 'node:module';

import { effectivePolicy, readOrgMinimum } from '../goLive/policy.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What is live of an app: whether it is published, and the data model of its live publication (null: none kept). */
export type LiveSide = { published: boolean; model: Obj | null };

type LiveApp = { id: string; organizationId?: string | null; sharedGroups?: string[] | null; isPublished?: boolean; publishedDefinition?: unknown };
type AppCheckState = { policy: string | null; baselineAt: string | null; preexisting: boolean } | null;

const NOTHING_LIVE: LiveSide = Object.freeze({ published: false, model: null }) as LiveSide;

/**
 * Does the save's check look at removals of this app, so a reason is asked and kept? The gate's
 * rule (goLive/modelGate.mts): the effective policy is not `off`, and the app is not one published
 * before the check without a baseline.
 */
export function checkKeepsReasons(app: LiveApp, state: AppCheckState, orgMinimum: unknown): boolean {
    if (state?.preexisting && !state.baselineAt) return false;
    const shared = !!app.organizationId || (app.sharedGroups ?? []).length > 0;
    return effectivePolicy({ shared, managed: false }, orgMinimum, state?.policy).policy !== 'off';
}

/** The live side of an app, from the app row and its live publication snapshot; nothing live where the check keeps no reason. */
export async function liveSideOf(appId: string): Promise<LiveSide> {
    const app = await (nodeRequire('../../stores/studioAppStore') as { getStudioApp(id: string): Promise<LiveApp | null> }).getStudioApp(appId);
    if (!app || !app.isPublished || !app.publishedDefinition) return NOTHING_LIVE;
    const reports = (nodeRequire('../../stores/studioApp/goLiveReports.mts') as typeof import('../../stores/studioApp/goLiveReports.mts')).goLiveReportStore();
    if (!checkKeepsReasons(app, await reports.appState(appId), await readOrgMinimum(app.organizationId ?? null))) return NOTHING_LIVE;
    const snapshot = await reports.lastPublication(appId);
    return { published: true, model: isObject(snapshot?.dataModel) ? snapshot.dataModel : null };
}

/** True when the table key was in the live app: in its snapshot's model, else (no snapshot) in `current`. */
export function tableWasLive(side: LiveSide, current: unknown, tableKey: string): boolean {
    if (!side.published || !tableKey) return false;
    const model = side.model ?? current;
    const tables = isObject(model) && Array.isArray(model.tables) ? model.tables : [];
    return tables.some((t) => isObject(t) && t.key === tableKey);
}
