/**
 * The tool app_inspect_impact: what the check before publication would say about the draft now,
 * without starting a round or writing anything. "What changes" since the last publication, the
 * access lines per role, dropped names, the tests the change touches and the verdict sentence.
 * Read-only for whoever may edit the app; the policy is shown, never changed (the AI cannot).
 */

import { createRequire } from 'node:module';
import { defaultGateDeps, previewGoLive } from './gate.mts';
import type { GateApp, GateDeps } from './gate.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const MAX_LINES = 100;

type AppPort = { getApp(id: string): Promise<(GateApp & { definition?: unknown }) | null>; canWrite(app: GateApp, userId: string): boolean };

function appPort(): AppPort {
    const store = nodeRequire('../../stores/studioAppStore') as { getStudioApp(id: string): Promise<(GateApp & { definition?: unknown }) | null>; canWriteStudioApp(app: GateApp, userId: string): boolean };
    return { getApp: (id) => store.getStudioApp(id), canWrite: (app, userId) => store.canWriteStudioApp(app, userId) };
}

/** A compact view for a tool result: the sentence first, the lists capped. */
function compact(view: Obj): Obj {
    const impact = isObject(view.impact) ? view.impact : {};
    const policy = isObject(view.policy) ? view.policy.policy : null;
    const cap = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, MAX_LINES) : []);
    return {
        ok: true, outcome: view.outcome, sentence: view.sentence, policy,
        lines: cap(view.lines), missingAcks: cap(view.missingAcks), missingReasons: cap(view.missingReasons),
        changes: cap(impact.changes), typeChanges: cap(impact.typeChanges), affected: impact.affected ?? null,
        round: view.round ?? null,
        note: 'Acknowledgements, reasons and the policy are given by a person in the publish dialog; tell them what waits.',
    };
}

export async function inspectImpact(draftWrap: unknown, _args: unknown, deps: GateDeps = defaultGateDeps(), apps: AppPort = appPort()): Promise<Obj> {
    const d = isObject(draftWrap) ? draftWrap : {};
    const appId = typeof d.appId === 'string' ? d.appId : '';
    const userId = typeof d.userId === 'string' ? d.userId : '';
    if (!appId || !userId) return { error: 'The app is not saved yet, so there is nothing to compare.' };
    const app = await apps.getApp(appId);
    if (!app || !apps.canWrite(app, userId)) return { error: `App "${appId}" not found, or this user cannot edit it.` };
    const def = isObject(d.def) ? d.def : app.definition;
    return compact(await previewGoLive({ app, def, actorId: userId }, deps));
}
