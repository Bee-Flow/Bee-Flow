// The data model saved object by object (server: routes/studioApps/modelParts.mts): a table, its
// recipe, a connector, a measure and the access settings each carry their own revision. The data
// model panel saves the whole model while its owner builds alone. A builder (who reads the model
// from the parts route, as the owner's routes are not theirs) always saves this way, and so does
// an owner whose whole save met a newer version of the model: then only the objects changed here
// go out, and what someone else saved in the meantime stays.

import type { TranslateFn } from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { errorStatus } from '@/utils/caughtError';
import { collabApi } from './collabApi';
import type { BuildRole, HeldPart, ModelSaveAnswers } from './collabApi';
import { PartSession, modelCodec } from './partSession';
import { heldSentence, partText } from './partText';

type Obj = Record<string, unknown>;

export type ModelObjectsResult =
    | { ok: true; version: number; model: Obj; held: HeldPart[]; sent: number }
    | { ok: false; conflictParts: string[]; error: string }
    | { ok: false; invalid: true; errors: unknown[]; error: string }
    | { ok: false; error: string; managed?: { message?: string }; refusal?: Obj };

/** The model as a builder reads it (GET /:id/data-model/parts), or null when there is none to read. */
async function readModelObjects(appId: string): Promise<{ model: Obj; version: number; role: BuildRole } | null> {
    const read = await collabApi.getModelParts(appId);
    if (!read) return null;
    return { model: read.model ?? {}, version: Number(read.modelVersion) || 0, role: read.role };
}

/**
 * The model after a save as it is stored: an object whose change waits for the owner is shown as
 * it is (the panel says so above it), not as the change made it. A next change of it is made on
 * that and joins the change that waits on the server.
 */
function asStored(model: Obj, stored: Obj, held: HeldPart[]): Obj {
    if (!held.length) return model;
    const now = modelCodec.split(stored);
    return modelCodec.apply(model, held.map((h) => ({ part: h.part, content: now.has(h.part) ? now.get(h.part) : null })));
}

/**
 * Save the objects of `edited` that differ from `loaded` (the model as this panel loaded it),
 * on top of the model as it is now. A changed object someone else changed too is refused by
 * name; the panel keeps the edits. `answers` go with the save to the check of the live app.
 */
export async function saveModelObjects(appId: string, loaded: Obj, edited: Obj, answers: ModelSaveAnswers = {}): Promise<ModelObjectsResult> {
    const read = await collabApi.getModelParts(appId);
    const session = new PartSession(modelCodec, {
        save: (saves) => collabApi.saveModelParts(appId, saves, answers),
        read: async () => ({ doc: read.model ?? {}, parts: read.parts, version: Number(read.modelVersion) || 0 }),
    });
    const merged = session.reseed(loaded, { doc: read.model ?? {}, parts: read.parts, version: Number(read.modelVersion) || 0 }, edited);
    // How many objects this save sends: the ones not held for the owner are the ones it stored.
    const sent = session.changes(merged).length;
    const out = await session.save(merged, () => merged);
    if ('partConflicts' in out) {
        return { ok: false, conflictParts: out.partConflicts.map((c) => c.part), error: out.error };
    }
    if (out.ok) return { ok: true, version: out.version, model: asStored(out.adopt ?? merged, read.model ?? {}, out.held), held: out.held, sent };
    if ('invalid' in out) return { ok: false, invalid: true, errors: out.errors, error: out.error };
    return { ok: false, error: out.error, ...('managed' in out ? { managed: out.managed } : {}), ...('body' in out && out.body ? { refusal: out.body } : {}) };
}

/**
 * A refusal of the object save that the panel's dialogs answer, in the shape of the whole save's
 * answer (studioAppsApi.saveSchema): the check of the live app, values a new type cannot hold, a
 * failed migration. Null for any other refusal.
 */
function dialogRefusal(body: Obj, error: string): Obj | null {
    const code = typeof body.code === 'string' ? body.code : '';
    if (code.startsWith('golive.')) return { ok: false, ...body, error };
    if (code === 'conversion_refused') return { ok: false, conversionRefused: true, ...body };
    if (code === 'migration_failed') return { ok: false, migrationFailed: true, ...body };
    return null;
}

/** The objects of both models by kind, the edited one first: a removed object keeps the name it had when loaded. */
export function namedObjectsOf(edited: Obj, loaded: Obj): { tables: unknown[]; connectors: unknown[]; measures: unknown[] } {
    const both = (key: string): unknown[] => [edited, loaded].flatMap((m) => (Array.isArray(m[key]) ? m[key] as unknown[] : []));
    return { tables: both('tables'), connectors: both('connectors'), measures: both('measures') };
}

/** Each change that waits for the owner, by the name of its object and why. */
function sayHeldObjects(held: HeldPart[], edited: Obj, loaded: Obj, t: TranslateFn): void {
    for (const h of held) toast.info(heldSentence(t, h, null, namedObjectsOf(edited, loaded)));
}

/**
 * A model save's answer as the panel reads it; `savedModel` is the model as stored, with what others
 * saved meanwhile; `heldParts` and `savedParts` how many objects wait for the owner and were stored.
 */
export type ObjectsAnswer = { ok: boolean; version?: number; savedModel?: Obj; heldParts?: number; savedParts?: number; [key: string]: unknown };

/**
 * saveModelObjects with what the person reads about a refusal or a change that waits for the owner
 * (the panel says "saved" itself). A refusal a dialog answers comes back in the whole save's shape.
 */
async function saveModelObjectsSaying(appId: string, loadedJson: string, edited: Obj, t: TranslateFn, answers: ModelSaveAnswers = {}): Promise<ObjectsAnswer> {
    let loaded: Obj = {};
    try { loaded = loadedJson ? JSON.parse(loadedJson) as Obj : {}; } catch { loaded = {}; }
    const out = await saveModelObjects(appId, loaded, edited, answers);
    if (out.ok) {
        sayHeldObjects(out.held, edited, loaded, t);
        return { ok: true, version: out.version, savedModel: out.model, heldParts: out.held.length, savedParts: Math.max(0, out.sent - out.held.length) };
    }
    if ('conflictParts' in out) {
        toast.error(t('studio_builders.model_conflict', 'Someone else changed {names} too. Your other changes are saved; these stay here until you change them again or reload.', { names: objectNames(out.conflictParts, edited, t, loaded) }));
        return { ok: false };
    }
    if ('invalid' in out) {
        const first = out.errors[0];
        toast.error(typeof first === 'string' ? first : ((first as { message?: string } | undefined)?.message || out.error));
        return { ok: false };
    }
    const forDialog = out.refusal ? dialogRefusal(out.refusal, out.error) : null;
    if (forDialog) return forDialog as ObjectsAnswer;
    toast.error(out.managed?.message || out.error);
    return { ok: false };
}

/** What a model save starts from: the version and the model (as JSON) as the panel loaded them, and the reader's role. */
export interface SaveBase { modelVersion: number; loaded: string; t: TranslateFn; role?: BuildRole | null }

/** The whole save met a newer version of the model (409 with the version as it is now), not another refusal. */
const metNewerVersion = (res: { conflict?: boolean; currentVersion?: unknown }): boolean => res.conflict === true && typeof res.currentVersion === 'number';

/**
 * The model save. A builder saves object by object. The owner saves the whole model; where that met
 * a newer version of it, or the owner's route is not there for this person (403, 404), the save goes
 * object by object instead. Another 409 (a table busy, a change that is not additive) is that
 * refusal, said as it is. The answers to the check of the live app go with either save.
 */
export async function wholeOrObjects<R extends { conflict?: boolean; currentVersion?: unknown }>(
    whole: () => Promise<R>, appId: string, base: SaveBase, sent: Obj, answers: ModelSaveAnswers = {},
): Promise<R | ObjectsAnswer> {
    if (base.role === 'builder') return saveModelObjectsSaying(appId, base.loaded, sent, base.t, answers);
    const res = await whole().catch((err: unknown) => {
        const status = errorStatus(err);
        if (status === 403 || status === 404) return null;
        throw err;
    });
    if (res && !res.conflict) return res;
    if (res && !metNewerVersion(res)) return { ...res, conflict: false };
    return saveModelObjectsSaying(appId, base.loaded, sent, base.t, answers);
}

/**
 * The model to edit: the owner's (`readOwner`), or (when that is not there for this person: 403 or
 * 404) the one a builder reads. `role` says which one it is; a builder's saves go object by object.
 */
export async function readEditableModel<R extends { model?: unknown; modelVersion?: number } | null>(appId: string, readOwner: () => Promise<R>, empty: () => Obj): Promise<{ res: R | null; loaded: Obj; version: number; role: BuildRole | null }> {
    try {
        const res = await readOwner();
        const loaded = res && res.model && typeof res.model === 'object' ? res.model as Obj : empty();
        return { res, loaded: { ...loaded, tables: Array.isArray(loaded.tables) ? loaded.tables : [] }, version: res?.modelVersion || 0, role: null };
    } catch (err) {
        const status = errorStatus(err);
        const asBuilder = status === 404 || status === 403 ? await readModelObjects(appId).catch(() => null) : null;
        if (asBuilder?.role !== 'builder') throw err;
        return { res: null, loaded: { ...asBuilder.model, tables: Array.isArray(asBuilder.model.tables) ? asBuilder.model.tables : [] }, version: asBuilder.version, role: 'builder' };
    }
}

/** The names a person reads for the objects someone else changed: each by its name, never its id. */
function objectNames(parts: string[], model: Obj, t: TranslateFn, loaded: Obj = {}): string {
    return parts.map((p) => partText(p, null, namedObjectsOf(model, loaded), t)).join(', ');
}
