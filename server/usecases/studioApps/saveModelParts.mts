/**
 * An app's data model object by object (appStudio/dataModelParts.mts), and its history.
 *
 *   readModelParts      the model with the revision of every table, connection and the access settings
 *   saveModelParts      save some objects, each against the revision it started from: two builders on
 *                       two tables both save, one table twice answers 409 with the table as it is now
 *   confirmModelChange  the owner applies a builder's change that waited for them
 *   restoreModelVersion the owner puts an earlier saved model back (a new save, audited; one that would
 *                       drop tables or fields waits for the owner to confirm it)
 *
 * The write is the one data model save (studioAppDataStore.saveDataModel: CAS on the model version,
 * the schema migration, the type conversions, the history row); a save that loses that race to
 * another object's save reads again and retries. A builder's change of a source, a connection, the
 * access settings or wider rights waits for the owner (appStudio/ownerOnlyChanges.mts).
 */

import { applyModelEditsChecked, droppedObjects, isModelPart, modelPartHashes, parseModelPart, splitModel } from '../../appStudio/dataModelParts.mts';
import { dataModelPartSaid } from '../../appStudio/ownerOnlyChanges.mts';
import type { Reason } from '../../appStudio/ownerOnlyChanges.mts';
import { say } from '../../appStudio/goLive/say.mts';
import { foldHeldChange } from '../../appStudio/heldMerge.mts';
import { currentRevision, type PartRevision } from '../../stores/studioApp/partRevisions.mts';
import type { PendingChange, PendingChangeStore } from '../../stores/studioApp/pendingChanges.mts';
import type { ModelVersion, ModelVersionMeta } from '../../stores/studioAppData/dataModelVersions.mts';
import { confirmHeldChange, heldAnswer, holdAll as holdAllIn, withdrawAll } from './saveParts.mts';
import type { Answer, App, BuildRole, PartSave } from './saveParts.mts';

type Obj = Record<string, unknown>;
export type SaveResult = {
    ok?: boolean; version?: number; conflict?: boolean; notFound?: boolean; invalid?: boolean; errors?: unknown[]; code?: string;
    conversionRefused?: boolean; conversionUnsupported?: boolean; conversions?: unknown[]; migrationFailed?: boolean; failure?: unknown;
    definitionVersion?: number;
};
export type SaveOpts = {
    expectedVersion: number; history: { actorId: string; restoredFrom?: number | null };
    /** What the person answers the check of the live app with (appStudio/goLive/modelGate.mts), and who they are. */
    goLive?: { acks: string[]; reasons: unknown[]; actorId: string };
    onUnconvertible?: 'refuse' | 'clear';
};
/** A person's answers with a save: the lines of the check they acknowledge, reasons for gone names, what unconvertible values do. */
export type SaveAnswers = { acks?: string[]; reasons?: unknown[]; onUnconvertible?: 'refuse' | 'clear' };
/** Who saves: their role on the app, their id, and what they answer the check of the live app with. */
export type Saver = { role: BuildRole; userId: string; answers?: SaveAnswers };

export interface ModelDeps {
    getModel: (app: App) => Promise<{ model: unknown; modelVersion: number } | null>;
    saveModel: (app: App, model: Obj, opts: SaveOpts) => Promise<SaveResult>;
    checkModel: (model: Obj) => string[];
    afterSave: (app: App, model: Obj) => Promise<void>;
    reconcile: (appId: string, hashes: Map<string, string>, inScope: (part: string) => boolean, actorId: string | null) => Promise<Map<string, PartRevision>>;
    pending: () => PendingChangeStore;
    audit: (action: string, app: App, actorId: string, details: Obj) => Promise<void>;
    listVersions: (appId: string) => Promise<ModelVersionMeta[]>;
    getVersion: (appId: string, version: number) => Promise<ModelVersion | null>;
    /**
     * The check of the live app (appStudio/goLive/modelGate.mts) as a dry run: what it would ask a
     * person before this model could be saved (acknowledgements, reasons, a second person), as
     * sentences; empty when it asks nothing or refuses outright. A builder's change it asks
     * something about waits for the owner, who answers it on confirm.
     */
    checkLive?: (app: App, current: unknown, next: unknown) => Promise<Reason[]>;
    /** Tell the owner that a builder's changes wait for them (appStudio/buildNotices.mts). */
    heldNotice?: (app: App, builderId: string, count: number) => Promise<void>;
    /** Nothing of the app waits any more: the owner's "a change waits" notices go (appStudio/buildNotices.mts). */
    settledNotice?: (app: App) => Promise<void>;
}

const MAX_ATTEMPTS = 5;

/** A refusal of the save as the answer a route sends, or null for a save that went through or lost the race. */
function refusal(out: SaveResult): Answer | null {
    if (out.notFound) return { status: 404, body: { error: 'App not found' } };
    if (out.invalid) return { status: 422, body: { error: 'Data model failed validation', errors: out.errors ?? [], ...(out.code ? { code: out.code } : {}) } };
    if (out.conversionRefused || out.conversionUnsupported) return { status: 422, body: { error: 'Values in a changed field cannot be converted.', code: 'conversion_refused', conversions: out.conversions ?? [] } };
    if (out.migrationFailed) return { status: 422, body: { error: 'The change could not be applied to the stored rows.', code: 'migration_failed', failure: out.failure ?? null } };
    return null;
}

function revisionMap(revs: Map<string, PartRevision>): Record<string, { revision: number; by: string | null; at: string | null }> {
    const out: Record<string, { revision: number; by: string | null; at: string | null }> = {};
    for (const [part, r] of revs) out[part] = { revision: r.revision, by: r.by, at: r.at };
    return out;
}

export async function readModelParts(deps: ModelDeps, app: App): Promise<{ model: unknown; modelVersion: number; parts: ReturnType<typeof revisionMap> }> {
    const meta = await deps.getModel(app);
    const model = meta?.model ?? null;
    const revs = await deps.reconcile(app.id, modelPartHashes(model), isModelPart, null);
    return { model, modelVersion: meta?.modelVersion ?? 0, parts: revisionMap(revs) };
}

/** A save that waits for the owner; `into` the builder's earlier waiting change of the part it was folded into. */
type Held = PartSave & { reasons: Reason[]; into?: string };
type Loaded = { model: unknown; version: number; parts: Map<string, unknown> };

/** The 409 for the saves whose object changed since the caller loaded it, or null when none did. */
function conflictAnswer(loaded: Loaded, revs: Map<string, PartRevision>, saves: PartSave[]): Answer | null {
    const conflicts = saves.filter((s) => currentRevision(revs, s.part) !== s.baseRevision);
    if (!conflicts.length) return null;
    return {
        status: 409,
        body: {
            error: 'Someone else changed this part of the data model since you loaded it.', code: 'part_conflict', modelVersion: loaded.version,
            conflicts: conflicts.map((c) => ({ part: c.part, revision: currentRevision(revs, c.part), by: revs.get(c.part)?.by ?? null, content: loaded.parts.get(c.part) ?? null })),
        },
    };
}

const CLEARS = 'studio_builders.reason_clears_values';

/** Whether a field of the table changes type (stored values are converted, or cleared when they do not fit). */
function typeChanges(before: unknown, after: unknown): boolean {
    const fields = (t: unknown): Obj[] => (t && typeof t === 'object' && Array.isArray((t as Obj).fields) ? (t as Obj).fields as Obj[] : []);
    const old = fields(before);
    return fields(after).some((f) => old.some((was) => (was.id === f.id || was['key'] === f['key']) && was.type !== f.type));
}

/**
 * The saves that may be stored now, and a builder's saves that wait for the owner with their
 * reasons: what only the owner may change (appStudio/ownerOnlyChanges.mts), what the check of the
 * live app would ask a person to acknowledge or give a reason for (the owner answers it, never the
 * builder: the weaker role does not get the shorter route), and a type change whose values that do
 * not fit would be cleared.
 */
async function sortSaves(deps: ModelDeps, app: App, loaded: Loaded, saver: Saver, saves: PartSave[]): Promise<{ apply: PartSave[]; hold: Held[]; withdraw: PendingChange[] }> {
    const apply: PartSave[] = [];
    const hold: Held[] = [];
    const withdraw: PendingChange[] = [];
    for (const sent of saves) {
        const { save: s, joined } = saver.role === 'builder' ? await foldIntoWaiting(deps, app, loaded, saver.userId, sent) : { save: sent, joined: null };
        const reasons = saver.role === 'builder' ? await builderReasons(deps, app, loaded, saver, { save: s, joined }) : [];
        if (reasons.length) hold.push({ ...s, reasons, ...(joined ? { into: joined.id } : {}) });
        else {
            apply.push(s);
            // The builder's own later save took back what made it wait: the waiting change goes.
            if (joined) withdraw.push(joined);
        }
    }
    return { apply, hold, withdraw };
}

/**
 * A builder's save of an object whose earlier change still waits for the owner: the save is folded
 * into that change (appStudio/heldMerge.mts), so the owner sees, and confirms, all of it. Only when
 * both start from the stored object as it is and the two can be one change: otherwise the waiting
 * change stays as it is and the save is a change of its own, next to it in the owner's list.
 */
async function foldIntoWaiting(deps: ModelDeps, app: App, loaded: Loaded, userId: string, s: PartSave): Promise<{ save: PartSave; joined: PendingChange | null }> {
    const waiting = await deps.pending().pendingOf(app.id, 'data_model', s.part, userId, s.baseRevision);
    const folded = waiting ? foldHeldChange(loaded.parts.get(s.part) ?? null, waiting.content, s.content) : undefined;
    return folded === undefined || !waiting ? { save: s, joined: null } : { save: { ...s, content: folded }, joined: waiting };
}

/**
 * Every reason the builder's change of this object waits for the owner: what only the owner may
 * change, values a new type cannot hold that would be cleared, and what the check of the live app
 * would ask. All of them, so a change that does two things (a field removed, another one's type
 * changed) says both. Clearing values is an answer the builder gave with the save that changed the
 * type: a later save folded into that change (`joined`) keeps the reason while the type still changes.
 */
async function builderReasons(deps: ModelDeps, app: App, loaded: Loaded, saver: Saver, sent: { save: PartSave; joined: PendingChange | null }): Promise<Reason[]> {
    const { save: s, joined } = sent;
    const before = loaded.parts.get(s.part) ?? null;
    const out: Reason[] = [...dataModelPartSaid(parseModelPart(s.part)?.kind ?? '', before, s.content)];
    const clearsBefore = !!joined?.reasonMsgs.some((said) => said?.['key'] === CLEARS);
    if ((saver.answers?.onUnconvertible === 'clear' || clearsBefore) && typeChanges(before, s.content)) out.push(say(CLEARS));
    if (deps.checkLive) {
        const { model: next, orphans } = applyModelEditsChecked(loaded.model, [s]);
        if (!orphans.length) out.push(...await deps.checkLive(app, loaded.model, next));
    }
    const seen = new Set<string>();
    return out.filter((r) => !seen.has(r.text) && !!seen.add(r.text));
}

/**
 * Write the model. A builder answers nothing of the live check: what it would ask was held for the
 * owner (builderReasons). A refusal of that check goes back whole (as on PUT /:id/schema), so the
 * person answers its lines where they are (the save dialog, the owner's confirm).
 */
async function writeModel(deps: ModelDeps, app: App, saver: Saver, version: number, next: Obj): Promise<SaveResult | { refused: Answer }> {
    const answers: SaveAnswers = saver.role === 'builder' ? {} : saver.answers ?? {};
    try {
        return await deps.saveModel(app, next, {
            expectedVersion: version, history: { actorId: saver.userId },
            goLive: { acks: answers.acks ?? [], reasons: answers.reasons ?? [], actorId: saver.userId },
            ...(answers.onUnconvertible ? { onUnconvertible: answers.onUnconvertible } : {}),
        });
    } catch (err) {
        const e = (err ?? {}) as { status?: unknown; code?: unknown; message?: string; details?: unknown };
        if (typeof e.code !== 'string' || !e.code.startsWith('golive.') || typeof e.status !== 'number') throw err;
        return { refused: { status: e.status, body: { error: e.message, code: e.code, goLive: e.details ?? null } } };
    }
}

/** Store the saves that may be stored: what was saved, a refusal, or null when another save won the race. */
async function storeSaves(deps: ModelDeps, app: App, saver: Saver, loaded: Loaded, apply: PartSave[]): Promise<{ saved: Obj } | { refused: Answer } | null> {
    if (!apply.length) return { saved: { modelVersion: loaded.version, saved: [] } };
    const { model: next, orphans } = applyModelEditsChecked(loaded.model, apply);
    if (orphans.length) {
        return { refused: { status: 400, body: { error: `There is no such table for ${orphans.slice(0, 5).join(', ')}; save the table first, or with it.`, code: 'no_such_object' } } };
    }
    const errors = deps.checkModel(next);
    if (errors.length) return { refused: { status: 422, body: { error: 'Data model failed validation', errors } } };
    const { userId } = saver;
    const out = await writeModel(deps, app, saver, loaded.version, next);
    // The check's refusal carries the model it judged: a request to a second person under `block`
    // names that model (POST /:id/golive/approval), so the confirm that follows finds the approval.
    if ('refused' in out) return { refused: { ...out.refused, body: { ...out.refused.body, model: next } } };
    if (out.conflict) return null;
    const refused = refusal(out);
    if (refused) return { refused };
    await deps.afterSave(app, next);
    const now = await deps.reconcile(app.id, modelPartHashes(next), isModelPart, userId);
    const after = splitModel(next);
    return {
        saved: {
            modelVersion: out.version, ...(typeof out.definitionVersion === 'number' ? { definitionVersion: out.definitionVersion } : {}),
            saved: apply.map((s) => ({ part: s.part, revision: currentRevision(now, s.part), content: after.get(s.part) ?? null })),
        },
    };
}

async function attempt(deps: ModelDeps, app: App, saver: Saver, saves: PartSave[]): Promise<Answer | null> {
    const meta = await deps.getModel(app);
    const model = meta?.model ?? {};
    const loaded: Loaded = { model, version: meta?.modelVersion ?? 0, parts: splitModel(model) };
    const revs = await deps.reconcile(app.id, modelPartHashes(model), isModelPart, null);
    const conflict = conflictAnswer(loaded, revs, saves);
    if (conflict) return conflict;
    // A part of no object (the recipe of a table that is not there) is refused before it could wait for the owner.
    const orphans = applyModelEditsChecked(loaded.model, saves.filter((s) => s.content !== null)).orphans;
    if (orphans.length) return { status: 400, body: { error: `There is no such table for ${orphans.slice(0, 5).join(', ')}; save the table first, or with it.`, code: 'no_such_object' } };
    const { apply, hold, withdraw } = await sortSaves(deps, app, loaded, saver, saves);
    const stored = await storeSaves(deps, app, saver, loaded, apply);
    if (stored === null) return null;
    if ('refused' in stored) return stored.refused;
    await withdrawAll(deps, app, saver.userId, withdraw);
    const held = await holdAllIn(deps, app, saver.userId, hold, 'data_model');
    return { status: 200, body: { ...stored.saved, held: held.map(heldAnswer) } };
}

export async function saveModelParts(deps: ModelDeps, app: App, saver: Saver, saves: PartSave[]): Promise<Answer> {
    const unknown = saves.filter((s) => !isModelPart(s.part));
    if (unknown.length) return { status: 400, body: { error: `Unknown part of a data model: ${unknown.map((s) => s.part).slice(0, 5).join(', ')}.`, code: 'unknown_part' } };
    if (new Set(saves.map((s) => s.part)).size !== saves.length) return { status: 400, body: { error: 'A part is named twice in one save.', code: 'duplicate_part' } };
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
        const out = await attempt(deps, app, saver, saves);
        if (out) return out;
    }
    return { status: 409, body: { error: 'The data model is being saved by others right now. Try again.', code: 'app_busy' } };
}

/**
 * The owner applies a builder's change that waited for them, with the owner's answers to the check
 * of the live app (the acknowledgements, a reason for a name that is gone, what happens to values
 * that do not fit a new type): a refusal of that check answers its lines, so the owner gives them
 * where they confirm and confirms again.
 */
export async function confirmModelChange(deps: ModelDeps, app: App, ownerId: string, change: PendingChange, answers: SaveAnswers = {}): Promise<Answer> {
    return confirmHeldChange(deps, app, ownerId, change, {
        save: () => saveModelParts(deps, app, { role: 'owner', userId: ownerId, answers }, [{ part: change.part, baseRevision: change.baseRevision, content: change.content }]),
        conflictText: 'This part of the data model changed after the builder made this change; ask them to make it again.',
    });
}

/**
 * Put an earlier saved model back: a new save of that model, marked as a restore and audited. A
 * version without a table or field the model has now would drop it with its stored values: that is
 * refused (409 `restore_drops_data`, naming them) unless the owner confirms it with `confirmDrops`.
 * The history keeps the model, not the rows.
 */
export async function restoreModelVersion(deps: ModelDeps, app: App, ownerId: string, version: number, opts: { confirmDrops?: boolean } = {}): Promise<Answer> {
    const old = await deps.getVersion(app.id, version);
    if (!old) return { status: 404, body: { error: `This app has no saved data model version ${version}.`, code: 'not_found' } };
    const model = (old.model && typeof old.model === 'object' ? old.model : {}) as Obj;
    const errors = deps.checkModel(model);
    if (errors.length) return { status: 422, body: { error: 'That version no longer passes validation.', errors } };
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
        const out = await restoreOnce(deps, app, { ownerId, version, model, confirmDrops: opts.confirmDrops === true });
        if (out) return out;
    }
    return { status: 409, body: { error: 'The data model is being saved by others right now. Try again.', code: 'app_busy' } };
}

/** The 409 for a restore that drops tables or fields the model has now, or null when it drops none. */
function dropsAnswer(current: unknown, model: Obj): Answer | null {
    const drops = droppedObjects(current, model);
    if (!drops.tables.length && !drops.fields.length) return null;
    return {
        status: 409,
        body: {
            error: 'Putting this version back removes tables or fields made since, with every value stored in them. Confirm it to go ahead.',
            code: 'restore_drops_data', drops,
        },
    };
}

/** One try of a restore: its answer, or null when another save won the race. */
async function restoreOnce(deps: ModelDeps, app: App, job: { ownerId: string; version: number; model: Obj; confirmDrops: boolean }): Promise<Answer | null> {
    const { ownerId, version, model, confirmDrops } = job;
    const meta = await deps.getModel(app);
    const drops = confirmDrops ? null : dropsAnswer(meta?.model ?? null, model);
    if (drops) return drops;
    const out = await deps.saveModel(app, model, { expectedVersion: meta?.modelVersion ?? 0, history: { actorId: ownerId, restoredFrom: version } });
    if (out.conflict) return null;
    const refused = refusal(out);
    if (refused) return refused;
    await deps.afterSave(app, model);
    await deps.reconcile(app.id, modelPartHashes(model), isModelPart, ownerId);
    await deps.audit('studio_app_data_model_restored', app, ownerId, { fromVersion: version, modelVersion: out.version });
    return { status: 200, body: { restored: true, fromVersion: version, modelVersion: out.version, ...(typeof out.definitionVersion === 'number' ? { definitionVersion: out.definitionVersion } : {}) } };
}
