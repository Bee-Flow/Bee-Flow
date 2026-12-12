/**
 * app_propose_field_change: the AI builder and the Studio MCP change a field the live version
 * reads through its change route (appStudio/goLive/fieldChangeRoute.mts), never in place.
 *
 *   { tableId, fieldId, change }               the steps with their counts; nothing is written
 *   { tableId, fieldId, change, start: true }  steps 1 and 2 (new field, rule, fill job); held for
 *                                              the user's confirmation (heldChanges.mts). Over MCP
 *                                              nothing can hold it: refused, a person starts it in
 *                                              the editor (the proposal still answers there)
 *
 * The switch, the publication and the finish are the owner's, in the table panel: the tool says so
 * in its answer. OWNER ONLY, like the routes: the job rewrites the table. Answers count rows and
 * name fields; no row value is in them.
 */

import { createRequire } from 'node:module';
import type { FieldChange, Proposal } from '../goLive/fieldChangeRoute.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type Draft = { appId?: unknown; userId?: unknown };
type App = { id: string; userId: string; organizationId?: string | null };

export type FieldChangeToolDeps = {
    getApp: (appId: string) => Promise<App | null>;
    canWrite: (app: App, userId: string) => boolean;
    propose: (app: App, input: { tableId: string; fieldId: string; change: FieldChange }) => Promise<Proposal>;
    start: (app: App, input: { tableId: string; fieldId: string; change: FieldChange; actorId: string }) => Promise<{ change: { id: string; step: string }; jobId: string | null }>;
};

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

export function defaultDeps(): FieldChangeToolDeps {
    const route = () => nodeRequire('../goLive/fieldChangeRoute.mts') as typeof import('../goLive/fieldChangeRoute.mts');
    return {
        getApp: (appId) => nodeRequire('../../stores/studioAppStore').getStudioApp(appId),
        canWrite: (app, userId) => nodeRequire('../../stores/studioAppStore').canWriteStudioApp(app, userId),
        propose: (app, input) => route().proposeFieldChange(app, input),
        start: (app, input) => route().startFieldChange(app, input),
    };
}

async function ownerApp(draftWrap: Draft, deps: FieldChangeToolDeps): Promise<{ app: App } | { refusal: Obj }> {
    const appId = typeof draftWrap.appId === 'string' ? draftWrap.appId : '';
    const userId = typeof draftWrap.userId === 'string' ? draftWrap.userId : '';
    if (!appId || !userId) return { refusal: { error: 'The app is not saved yet.', _fixHint: 'A new app has no live version: change the field in place with app_upsert_table.' } };
    const app = await deps.getApp(appId).catch(() => null);
    if (!app || !deps.canWrite(app, userId)) return { refusal: { error: 'This app could not be read for you any more.', _fixHint: 'Reload the App Studio page; you may have lost edit access.' } };
    if (app.userId !== userId) {
        return { refusal: { error: 'A field change rewrites the rows of a table, so only the owner of the app can run it.', _fixHint: 'Ask the owner of the app to change the field.' } };
    }
    return { app: { id: app.id, userId: app.userId, organizationId: app.organizationId || null } };
}

/** The change the call names, with only the keys the route knows. */
export function changeOf(v: unknown): FieldChange {
    const c = isObj(v) ? v : {};
    const out: FieldChange = {};
    if (typeof c.type === 'string') out.type = c.type;
    if (typeof c.required === 'boolean') out.required = c.required;
    if (typeof c.unique === 'boolean') out.unique = c.unique;
    if (isObj(c.computed) && typeof c.computed.expr === 'string') out.computed = { expr: c.computed.expr, ...(typeof c.computed.stored === 'boolean' ? { stored: c.computed.stored } : {}) };
    if (typeof c.key === 'string') out.key = c.key;
    if (typeof c.name === 'string') out.name = c.name;
    return out;
}

/** The sentence over MCP: the start of a route waits for a person, who confirms it in the editor. */
export const START_OVER_MCP = 'Only a person can start this field change, in the app editor: open the table panel there and confirm the change.';

/** A call over the Studio MCP (appStudio/mcpBuilder.js names its builder sessions mcp_…): nobody can confirm a held change there. */
function viaMcp(draftWrap: Draft & { builderSessionId?: unknown }): boolean {
    return typeof draftWrap.builderSessionId === 'string' && draftWrap.builderSessionId.startsWith('mcp_');
}

function refusalOf(e: unknown): Obj {
    const err = e as { status?: number; code?: string; message?: string };
    if (err?.status && err.status < 500) return { error: String(err.message || err.code), code: err.code };
    return { error: 'The field change could not be prepared. Try again in a moment.' };
}

/** The proposal (default) or the start of the route (start: true, after the user's confirmation). */
export async function applyProposeFieldChange(draftWrap: Draft, args: Obj, deps: FieldChangeToolDeps = defaultDeps()): Promise<Obj> {
    const owner = await ownerApp(draftWrap, deps);
    if ('refusal' in owner) return owner.refusal;
    if (typeof args.tableId !== 'string' || typeof args.fieldId !== 'string') {
        return { error: 'tableId and fieldId are required: the tbl_… and fld_… ids of the field that changes.', _fixHint: 'app_get_data_model lists them.' };
    }
    const input = { tableId: args.tableId, fieldId: args.fieldId, change: changeOf(args.change) };
    // Over MCP there is no card to hold the start for a person's confirmation: a person starts it in the editor.
    if (args.start === true && viaMcp(draftWrap)) return { error: START_OVER_MCP, code: 'needs_person', _fixHint: 'Call it without start to show the steps and counts; the owner starts the change in the table panel of the app editor.' };
    try {
        if (args.start === true) {
            const out = await deps.start(owner.app, { ...input, actorId: owner.app.userId });
            return {
                started: true, changeId: out.change.id, step: out.change.step, jobId: out.jobId,
                next: 'The job fills the new field in the background. The owner switches the draft to it in the table panel once it is filled, publishes, and finishes the change after the watch is green.',
            };
        }
        const proposal = await deps.propose(owner.app, input);
        return {
            ...proposal,
            awaitingApproval: true,
            next: proposal.busy
                ? 'The table is busy with a job or a sync: propose the change again once it has finished.'
                : 'Show the person these steps and counts. When they agree, call this tool again with the same arguments and start: true; they confirm it once more.',
        };
    } catch (e) {
        return refusalOf(e);
    }
}

/** The one-line question of the confirmation card for a start, or null (a proposal writes nothing). */
export function fieldChangePrompt(args: Obj, tableName: string): string | null {
    if (args.start !== true) return null;
    const c = changeOf(args.change);
    const what = [c.type ? `type ${c.type}` : '', c.required ? 'required' : '', c.unique ? 'unique' : '', c.computed ? 'a new stored rule' : ''].filter(Boolean).join(', ');
    return `Start the change of field ${JSON.stringify(String(args.fieldId))} of table ${tableName}${what ? ` (${what})` : ''}? A new field is added and a job fills it from the old one; the live version keeps working.`;
}
