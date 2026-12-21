/**
 * The check of a data model save of a PUBLISHED app under `warn` or `block` (the same gate as
 * ./gate.mts, the part a model save can break). stores/studioAppData/dataModel.js calls the hook
 * this module installs (boot/lateBoundPorts.js, through stores/studioAppData/modelSaveGate.js),
 * inside its transaction, before it migrates.
 *
 *   - a field the live version reads that the save removes: refused under `block`, one
 *     acknowledgement of the owner under `warn`; the sentence names the field and offers the
 *     change route (keep the field, publish a version that no longer reads it, then remove it);
 *   - a field the live version reads that changes type, becomes required or unique, or gets
 *     another stored rule: refused under `block` with the change route for it (a new field kept
 *     current from the old one, filled, switched to, published, then the old one removed:
 *     ./fieldChangeRoute.mts), an acknowledgement under `warn`. The finish of a switched route,
 *     which gives the new field the rules its change named, is that route's last step and asks
 *     nothing (routeFinishes checks it against the stored route, never against the caller's word);
 *     nor does "Put the values back" of a restore point of cleared values, which turns the field
 *     back to the type its values had (restoresCleared checks the stored point the same way);
 *   - a table, field or role that existed at the last publication and is gone: a reason;
 *   - a weaker access contract (a table opened wider, a role mapping changed): an acknowledgement,
 *     from a second person under `block` (POST /api/studio-apps/:id/golive/approval with the model).
 * Under `off`, on an unpublished app, on an additive save and on an app of a Solution stage it
 * asks nothing. An app that existed before this check shipped and has no baseline yet is only
 * held to the fields its live version reads.
 *
 * Who answers: a person passes `goLive: { acks, reasons }` with the save
 * (routes/studio/appDataAdmin.js). The in-product AI builder passes nothing: its refusal is kept
 * in the save scope (./saveScope.mts) so the builder holds the call for the user's confirmation,
 * and the confirmed call counts the acknowledgements the card listed. Any other caller (MCP, an
 * import) gets a refusal that says a person confirms the change in the app editor.
 *
 * A passing save answers `after`: the reasons and the audit, which the store writes once the save
 * is committed (a save that rolls back leaves no trace of an acknowledgement).
 */

import { createRequire } from 'node:module';
import { hashDefinition } from '../../core/packaging/definitionHash.mts';
import { buildAccessContract, compareContracts } from './accessContract.mts';
import { fieldValue, mergeBooks } from './names.mts';
import type { NameBook } from './names.mts';
import { fieldsOf, indexTables, isObject, tableKeyOf, textOf } from './defWalk.mts';
import { fieldRefsOf, refsByField, screensOfRefs } from './fieldRefs.mts';
import { namesOf, removedNames } from './removedNames.mts';
import type { NameReason } from './removedNames.mts';
import { ackCounts, judge, whereOf } from './judge.mts';
import type { Judgement, LiveRead } from './judge.mts';
import { effectivePolicy, readOrgMinimum } from './policy.mts';
import { scopeOf } from './release.mts';
import type { Policy } from './policy.mts';
import { askSecondPerson, secondAcks } from './secondPerson.mts';
import type { AskResult } from './secondPerson.mts';
import { saveScope } from './saveScope.mts';
import '../code/goLiveInputs.mts'; // what code adds to the access contract
import './reachInputs.mts'; // what else widens who reaches what

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;

export type ModelGateApp = { id: string; userId: string; name?: string | null; organizationId?: string | null; sharedGroups?: string[] | null; isPublished?: boolean; publishedDefinition?: unknown; projectId?: string | null };

type Answers = { acks?: string[]; reasons?: NameReason[]; actorId?: string };

/** A restore point a "Restore" save fills from (stores/studioAppData/dataModel.js `restore`). */
export type RestoreAsk = { pointId: string; tableId: string; fieldId?: string };

export type ModelSaveInput = {
    appId: string; ownerId: string; currentModel: unknown; nextModel: unknown;
    additiveOnly?: boolean; managed?: boolean;
    goLive?: Answers | false | null;
    restore?: RestoreAsk[] | null;
};

export type ModelRefusal = { status: number; code: string; message: string; details: Obj };
export type ModelPass = { ok: true; after: () => Promise<void> };

export type ModelGateDeps = {
    getApp: (appId: string) => Promise<ModelGateApp | null>;
    appState: (appId: string) => Promise<{ policy: string | null; baselineAt: string | null; preexisting: boolean } | null>;
    orgMinimum: (orgId: string | null) => Promise<Policy | null>;
    listRemovedNames: (appId: string) => Promise<NameReason[]>;
    recordRemovedNames: (appId: string, names: NameReason[], userId: string | null) => Promise<number>;
    secondAcks: (app: ModelGateApp, subject: string, actorId: string) => Promise<string[]>;
    audit: (event: string, details: Obj, app: ModelGateApp, actorId: string) => Promise<void>;
    /** The app's switched field change routes (their finish gives the new field its rules: routeFinishes). */
    switchedRoutes?: (appId: string) => Promise<SwitchedRoute[]>;
    /**
     * The data model of the live publication (its snapshot), or null when none was kept: a removed
     * name asks a reason only when it was there. Absent or null: the model as it is stored now counts.
     */
    publishedModel?: (appId: string) => Promise<unknown>;
    /** The field as an open restore point of the app keeps it (null: no such open point holds it). */
    pointField?: (appId: string, ask: RestoreAsk & { fieldId: string }) => Promise<Obj | null>;
};

type FieldFacts = { type: string; tableId: string; fieldId: string; required: boolean; unique: boolean; stored: string | null };
type FieldInfo = Map<string, FieldFacts>;

/** The stored rule of a field: the expression of a stored computed field. */
function storedRule(f: Obj): string | null {
    const c = isObject(f.computed) ? f.computed as Obj : null;
    return c && c.stored === true ? textOf(c.expr) : null;
}

function fieldTypes(model: unknown): FieldInfo {
    const out: FieldInfo = new Map();
    for (const t of indexTables(model).tables) {
        for (const f of fieldsOf(t)) {
            out.set(`${tableKeyOf(t)}.${textOf(f.key) || textOf(f.id)}`, {
                type: textOf(f.type), tableId: textOf((t as Obj).id), fieldId: textOf(f.id),
                required: f.required === true, unique: f.unique === true, stored: storedRule(f as Obj),
            });
        }
    }
    return out;
}

/** What a save tightens on a field: required, unique, or its stored rule ('' when nothing). */
function ruleChange(was: FieldFacts, now: FieldFacts): string {
    if (now.required && !was.required) return 'required';
    if (now.unique && !was.unique) return 'unique';
    if (now.stored !== was.stored && (now.stored !== null || was.stored !== null)) return 'stored rule';
    return '';
}

/** The fields the live version reads that this save removes, or whose type it changes. */
export function liveReadsBroken(publishedDef: unknown, current: unknown, next: unknown): LiveRead[] {
    const refs = refsByField(fieldRefsOf(publishedDef, current));
    const was = fieldTypes(current);
    const now = fieldTypes(next);
    const out: LiveRead[] = [];
    for (const [key, list] of refs) {
        if (!was.has(key)) continue;
        const [table, ...rest] = key.split('.');
        const field = rest.join('.');
        const screens = screensOfRefs(publishedDef, list);
        const actions = [...new Set(list.map((r) => r.actionId).filter((x): x is string => !!x))].sort();
        const before = was.get(key) as FieldFacts;
        const after = now.get(key);
        const ids = { tableId: before.tableId, fieldId: before.fieldId };
        if (!after) out.push({ table, field, screens, actions, change: 'removed', ...ids });
        else if (after.type !== before.type) out.push({ table, field, screens, actions, change: 'typeChanged', from: before.type, to: after.type, ...ids });
        else if (ruleChange(before, after)) out.push({ table, field, screens, actions, change: 'ruleChanged', rule: ruleChange(before, after), ...ids });
    }
    return out;
}

/** A switched field change route (stores/studioAppData/fieldChangeStore.mts): what its finish may give the new field. */
export type SwitchedRoute = { tableId: string; fromFieldId: string; toFieldId: string; change: Obj };

/**
 * The finish of a switched route (./fieldChangeRoute.mts) gives the new field the rules its change
 * named, while the live version already reads it: not an in-place change of a read field but the
 * last step of the route. The gate checks it itself: the route is switched, the save removes its
 * old field, and the new field gets exactly the rules of the change (required, unique), nothing else.
 */
export function routeFinishes(read: LiveRead, routes: readonly SwitchedRoute[], current: unknown, next: unknown): boolean {
    if (read.change !== 'ruleChanged') return false;
    const ids = (model: unknown) => new Map([...fieldTypes(model).values()].map((f) => [`${f.tableId}.${f.fieldId}`, f]));
    const was = ids(current);
    const now = ids(next);
    return routes.some((r) => {
        if (r.tableId !== read.tableId || r.toFieldId !== read.fieldId) return false;
        const before = was.get(`${r.tableId}.${r.toFieldId}`);
        const after = now.get(`${r.tableId}.${r.toFieldId}`);
        if (!before || !after || now.has(`${r.tableId}.${r.fromFieldId}`)) return false;
        return after.type === before.type && after.stored === before.stored
            && after.required === (before.required || r.change.required === true)
            && after.unique === (before.unique || r.change.unique === true);
    });
}

/** A field of a model by table and field id. */
function fieldById(model: unknown, tableId: string, fieldId: string): Obj | null {
    const table = indexTables(model).tables.find((t) => textOf((t as Obj).id) === tableId);
    return (table ? fieldsOf(table).find((f) => textOf(f.id) === fieldId) as Obj | undefined : undefined) ?? null;
}

const logicalType = (f: Obj | null): string => (f?.type === 'number' && f.subtype === 'integer' ? 'integer' : textOf(f?.type));

/**
 * "Put the values back" of a point of cleared values (./restorePlans.mts) turns a field the live
 * version reads back to the type its values had: the undo of a type change, not a new one. The
 * gate checks it against the stored point, never against the caller's word: the point is open,
 * holds the field, its values were cleared by a change to the type the field has now, and the save
 * gives the field exactly the type the point kept.
 */
export async function restoresCleared(read: LiveRead, input: ModelSaveInput, appId: string, deps: ModelGateDeps): Promise<boolean> {
    if (read.change !== 'typeChanged' || !deps.pointField || !read.tableId || !read.fieldId) return false;
    const asks = (input.restore ?? []).filter((a) => a.tableId === read.tableId && a.fieldId === read.fieldId);
    for (const ask of asks) {
        const kept = await deps.pointField(appId, { ...ask, fieldId: read.fieldId });
        if (!kept || typeof kept.clearedTo !== 'string') continue;
        const before = fieldById(input.currentModel, read.tableId, read.fieldId);
        const after = fieldById(input.nextModel, read.tableId, read.fieldId);
        if (kept.clearedTo === logicalType(before) && logicalType(after) === logicalType(kept)) return true;
    }
    return false;
}

/** The proposed model's identity, including rules that would be activated by this save. */
export function modelSubject(nextModel: unknown): string {
    return `model:${hashDefinition(nextModel ?? {})}`;
}

/** A change of access also depends on the live definition, the existing model and its audience. */
function changeSubject(app: ModelGateApp, input: ModelSaveInput): string {
    return modelSubject({ scope: scopeOf(app), live: app.publishedDefinition, current: input.currentModel, next: input.nextModel });
}

const PERSON_IN_EDITOR = 'Only a person can confirm this, in the app editor: open the data model there and save the change.';

/** How a field the live version reads changes, with the field and the places that read it by their names. */
function routeOf(r: LiveRead, book: NameBook): Obj {
    const named = { table: r.table, field: r.field, screens: r.screens, actions: r.actions, fieldName: fieldValue(r.table, r.field, book), where: whereOf(r, book) };
    if (r.change === 'removed') return { kind: 'retire_field', ...named };
    return { kind: 'change_field', ...named, tableId: r.tableId, fieldId: r.fieldId, ...(r.to ? { to: r.to } : {}), ...(r.rule ? { rule: r.rule } : {}) };
}

function refusalOf(j: Judgement, live: LiveRead[], subject: string, byPerson: boolean, book: NameBook): ModelRefusal {
    const removed = live.filter((r) => r.change === 'removed');
    const route = removed.length && j.outcome !== 'blocked' ? ` ${j.lines.find((l) => l.code === 'live_reads_field')?.text ?? ''}` : '';
    return {
        status: j.outcome === 'blocked' ? 422 : 409,
        code: `golive.${j.outcome}`,
        message: `${j.sentence}${route}${byPerson || j.outcome === 'blocked' ? '' : ` ${PERSON_IN_EDITOR}`}`.trim(),
        details: {
            outcome: j.outcome, policy: j.policy, sentence: j.sentence, sentenceMsg: j.sentenceMsg, lines: j.lines, missingAcks: j.missingAcks, missingReasons: j.missingReasons, counts: j.counts,
            // What a request for a second person about this save names (block).
            subject,
            // The change route for a field the live version reads: keep it until a version that no longer reads it is live.
            changeRoute: live.map((r) => routeOf(r, book)),
        },
    };
}

/** The answers of this save: a person's own, or those of the user who confirmed a held builder call. */
function answersOf(input: ModelSaveInput): Answers | null {
    if (isObject(input.goLive)) return input.goLive as Answers;
    const scope = saveScope();
    return scope?.kind === 'confirmed' ? { acks: scope.acks, actorId: scope.actorId } : null;
}

type Rule = { policy: Policy; exempt: boolean };

/** The access lines of one table, per role and per column (accessContract.mts compareTable). */
const TABLE_ACCESS_CODES = new Set(['table_wider', 'table_narrower', 'column_visible', 'column_hidden', 'column_writable']);

/**
 * The access lines of a table this save removes say, per role, that the role loses it: the one line
 * that the table goes says that already, so they are left out.
 */
function withoutGoneTables<L extends { code: string; subject: string }>(lines: L[], removed: Array<{ kind: string; name: string }>): L[] {
    const gone = new Set(removed.filter((n) => n.kind === 'table').map((n) => n.name));
    if (!gone.size) return lines;
    return lines.filter((l) => !(TABLE_ACCESS_CODES.has(l.code) && gone.has(l.subject.split('.')[0])));
}

async function judgeSave(app: ModelGateApp, input: ModelSaveInput, answers: Answers, { policy, exempt }: Rule, deps: ModelGateDeps) {
    const def = app.publishedDefinition;
    const broken = liveReadsBroken(def, input.currentModel, input.nextModel);
    const routes = broken.some((r) => r.change === 'ruleChanged') && deps.switchedRoutes ? await deps.switchedRoutes(app.id) : [];
    const undone = await Promise.all(broken.map((r) => restoresCleared(r, input, app.id, deps)));
    const live = broken.filter((r, i) => !undone[i] && !routeFinishes(r, routes, input.currentModel, input.nextModel));
    const actorId = answers.actorId ?? input.ownerId;
    const subject = changeSubject(app, input);
    const second = policy === 'block' ? await deps.secondAcks(app, subject, actorId) : [];
    const reasons = [...await deps.listRemovedNames(app.id), ...(answers.reasons ?? [])];
    const before = buildAccessContract(def, input.currentModel);
    const after = buildAccessContract(def, input.nextModel);
    const book = mergeBooks(before.names, after.names);
    // Only a name the live publication had asks a reason: a table made after it and gone again never was live.
    const wasLive = new Set(namesOf(def, (deps.publishedModel ? await deps.publishedModel(app.id) : null) ?? input.currentModel).map((n) => `${n.kind}:${n.name}`));
    const gone = exempt ? [] : removedNames(namesOf(def, input.currentModel), namesOf(def, input.nextModel)).filter((n) => ['table', 'field', 'role'].includes(n.kind));
    const removed = gone.filter((n) => wasLive.has(`${n.kind}:${n.name}`));
    const j = judge({
        policy, exempt: false, action: 'save', names: book,
        contract: exempt ? [] : withoutGoneTables(compareContracts(before, after), gone),
        removed,
        reasons, liveReads: live, acks: answers.acks ?? [], secondAcks: second,
    });
    return { j, live, second, book, subject };
}

async function policyOfSave(app: ModelGateApp, deps: ModelGateDeps): Promise<Rule> {
    const state = await deps.appState(app.id);
    const shared = !!app.organizationId || (app.sharedGroups ?? []).length > 0;
    const policy = effectivePolicy({ shared, managed: false }, await deps.orgMinimum(app.organizationId ?? null), state?.policy).policy;
    return { policy, exempt: !!state?.preexisting && !state?.baselineAt };
}

/** A save the gate looks at: a person's or the AI's change of a published app's model. */
async function gatedApp(input: ModelSaveInput, deps: ModelGateDeps): Promise<ModelGateApp | null> {
    if (input.goLive === false || input.additiveOnly || input.managed) return null;
    const app = await deps.getApp(input.appId);
    return app && app.isPublished && app.publishedDefinition ? app : null;
}

/**
 * The refusal of a save. A builder call's refusal is also kept for its confirmation card
 * (./saveScope.mts); a save nobody answers for says where a person does.
 */
function refuse({ j, live, subject, book }: Awaited<ReturnType<typeof judgeSave>>, answered: boolean): ModelRefusal {
    const scope = saveScope();
    const refusal = refusalOf(j, live, subject, answered || scope?.kind === 'builder', book);
    if (scope?.kind === 'builder') {
        scope.refusal = { code: refusal.code, message: refusal.message, outcome: j.outcome, missingAcks: j.missingAcks, lines: j.lines.map((l) => ({ key: l.key, code: l.code, need: l.need, text: l.text })) };
    }
    return refusal;
}

/**
 * null: the save may go on and nothing is kept; a pass with `after` (reasons, audit) to run once
 * the save is committed; else the refusal (thrown by the store as a 4xx with code and details).
 */
export async function checkModelSave(input: ModelSaveInput, deps: ModelGateDeps = defaultModelGateDeps()): Promise<ModelRefusal | ModelPass | null> {
    const app = await gatedApp(input, deps);
    if (!app) return null;
    const rule = await policyOfSave(app, deps);
    if (rule.policy === 'off') return null;
    const answers = answersOf(input);
    const verdict = await judgeSave(app, input, answers ?? {}, rule, deps);
    const { j, second } = verdict;
    if (j.outcome !== 'pass') return refuse(verdict, !!answers);
    const policy = rule.policy;
    const actorId = answers?.actorId ?? input.ownerId;
    const reasons = answers?.reasons ?? [];
    const acks = ackCounts(j, answers?.acks ?? [], second);
    if (!reasons.length && !Object.keys(acks).length) return null;
    return {
        ok: true,
        after: async () => {
            if (reasons.length) await deps.recordRemovedNames(app.id, reasons, actorId);
            if (Object.keys(acks).length) await deps.audit('studio_app_golive_model_save', { outcome: j.outcome, policy, codes: j.counts, acks }, app, actorId);
        },
    };
}

/**
 * Under `block`: asks the app builders other than the actor to acknowledge `keys` of the save of
 * `nextModel` (the model the editor is about to save) over the model as it is stored now.
 */
export async function askForModelSecondPerson(
    input: { app: ModelGateApp; actorId: string; currentModel: unknown; nextModel: unknown; keys: string[] },
    deps: ModelGateDeps = defaultModelGateDeps(),
    ask: (app: ModelGateApp, actorId: string, req: { subject: string; keys: string[]; codes: Record<string, number>; lines?: import('./secondPerson.mts').AskedLine[] }) => Promise<AskResult> = (a, actor, req) => askSecondPerson(a, actor, req),
): Promise<AskResult> {
    const { askForLines } = nodeRequire('./gate.mts') as typeof import('./gate.mts');
    const rule = await policyOfSave(input.app, deps);
    const save: ModelSaveInput = { appId: input.app.id, ownerId: input.app.userId, currentModel: input.currentModel, nextModel: input.nextModel };
    const { j, subject } = await judgeSave(input.app, save, { actorId: input.actorId }, rule, deps);
    return askForLines({ app: input.app, actorId: input.actorId, subject, j, keys: input.keys }, ask);
}

export function defaultModelGateDeps(): ModelGateDeps {
    const reports = () => (nodeRequire('../../stores/studioApp/goLiveReports.mts') as typeof import('../../stores/studioApp/goLiveReports.mts')).goLiveReportStore();
    return {
        getApp: (appId) => (nodeRequire('../../stores/studioAppStore') as { getStudioApp(id: string): Promise<ModelGateApp | null> }).getStudioApp(appId),
        appState: (appId) => reports().appState(appId),
        orgMinimum: (orgId) => readOrgMinimum(orgId),
        listRemovedNames: (appId) => reports().listRemovedNames(appId),
        recordRemovedNames: (appId, names, userId) => reports().recordRemovedNames(appId, names, userId),
        secondAcks: (app, subject, actorId) => secondAcks(app, subject, actorId),
        audit: async (event, details, app, actorId) => {
            const audit = nodeRequire('../publicationAudit') as { auditGoLive: (e: Obj) => Promise<void> };
            await audit.auditGoLive({ event, app, actorId, details });
        },
        switchedRoutes: (appId) => {
            const changes = nodeRequire('../../stores/studioAppData/fieldChangeStore.mts') as typeof import('../../stores/studioAppData/fieldChangeStore.mts');
            const points = nodeRequire('../../stores/studioAppData/restorePointStore.mts') as typeof import('../../stores/studioAppData/restorePointStore.mts');
            return changes.switchedChanges(points.coreDb(), appId);
        },
        publishedModel: async (appId) => (await reports().lastPublication(appId))?.dataModel ?? null,
        pointField: async (appId, ask) => {
            const points = nodeRequire('../../stores/studioAppData/restorePointStore.mts') as typeof import('../../stores/studioAppData/restorePointStore.mts');
            const point = await points.fieldPointById(points.coreDb(), appId, ask.pointId, ask.tableId, ask.fieldId);
            return (point?.fields.find((f) => f.id === ask.fieldId) as Obj | undefined) ?? null;
        },
    };
}
