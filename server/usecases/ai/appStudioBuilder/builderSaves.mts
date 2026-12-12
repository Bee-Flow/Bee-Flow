/**
 * App Studio Builder: the saves of a turn that a builder of the app runs (not its owner). The AI's
 * writes take the same route as the builder's hand changes: the definition part by part
 * (usecases/studioApps/saveParts.mts) and the data model object by object (saveModelParts.mts), as
 * that builder. What only the owner may change (appStudio/ownerOnlyChanges.mts) is not saved but
 * waits for the owner as a pending change, exactly as when the builder saves it by hand.
 *
 *   builderPartSaves(actorId)   the two writers the builder tools call instead of the owner's whole
 *                               saves (appStudio/builderTools/persistence.js persistDraft,
 *                               dataToolsShared.js persistDataModel), in the shape of those saves:
 *                               { ok, version } | { conflict, currentVersion, ... } | { notFound }
 *   markHeldForOwner(...)       after a call, before its step row: the changes that wait for the
 *                               owner go into the tool result the model and the step row read
 *   tellHeldForOwner(...)       then the person reads them, in their language
 *   reportHeldForOwner(...)     both, for a save outside a step row
 *
 * Each writer compares what the turn wants with what is stored now and saves only the parts that
 * differ, each against its revision of now: a part someone else changed meanwhile was already a
 * version conflict, which the caller rebases (the turn's own calls applied again) as it always did.
 * After the save the draft takes what is stored, so the next round sees a held part as it still is.
 */

import { createRequire } from 'node:module';
import { saveParts } from '../../studioApps/saveParts.mts';
import type { App, Checked, PartDeps, PartSave } from '../../studioApps/saveParts.mts';
import { saveModelParts } from '../../studioApps/saveModelParts.mts';
import type { ModelDeps } from '../../studioApps/saveModelParts.mts';
import { defaultPartDeps } from '../../studioApps/partDeps.mts';
import { defaultModelDeps } from '../../studioApps/modelDeps.mts';
import { isPartKey, partHashes, splitDefinition } from '../../../appStudio/definitionParts.mts';
import { isModelPart, modelPartHashes, splitModel } from '../../../appStudio/dataModelParts.mts';
import { currentRevision } from '../../../stores/studioApp/partRevisions.mts';
import type { PartRevision } from '../../../stores/studioApp/partRevisions.mts';
import { sayTurnLine } from './turnLine.mts';

const nodeRequire = createRequire(import.meta.url);
type Obj = Record<string, unknown>;

/** A change a save held for the owner, as the save answers it. */
export type HeldForOwner = { changeId: string; part: string; reasons: string[]; reasonMsgs: unknown[] };

/** The draft fields the writers read and write. */
export type BuilderDraftLike = {
    appId?: string | null; def?: unknown; version?: number | null; dataModel?: unknown; dataModelVersion?: number;
    _heldForOwner?: HeldForOwner[];
};

export type DefinitionWrite = { ok?: boolean; version?: number; definition?: unknown; conflict?: boolean; currentVersion?: number; notFound?: boolean; refused?: { status: number; error: string; code?: string } };
export type ModelWrite = {
    ok?: boolean; version?: number; storedModel?: unknown; definitionVersion?: number; conflict?: boolean; model?: unknown; currentVersion?: number;
    notFound?: boolean; invalid?: boolean; errors?: unknown[]; conversionRefused?: boolean; conversions?: unknown[]; migrationFailed?: boolean; failure?: unknown;
};

/** What the tool asked of the save: values a type change cannot convert are refused (the default) or emptied. */
export type ModelSaveOpts = { onUnconvertible?: unknown };

export interface PartSaves {
    saveDefinition: (draft: BuilderDraftLike, def: unknown, expectedVersion: number | null) => Promise<DefinitionWrite>;
    saveModel: (draft: BuilderDraftLike, model: unknown, expectedVersion: number | null, opts?: ModelSaveOpts) => Promise<ModelWrite>;
}

type Deps = { partDeps?: () => PartDeps; modelDeps?: () => ModelDeps; getApp?: (id: string) => Promise<App | null> };

/** The parts whose fingerprint differs between now and what the turn wants, each against its revision of now. */
function changedParts(now: Map<string, string>, wanted: Map<string, string>, content: Map<string, unknown>, revs: Map<string, PartRevision>): PartSave[] {
    const keys = new Set([...now.keys(), ...wanted.keys()]);
    const out: PartSave[] = [];
    for (const part of keys) {
        if (now.get(part) === wanted.get(part)) continue;
        out.push({ part, baseRevision: currentRevision(revs, part), content: content.has(part) ? content.get(part) : null });
    }
    return out;
}

/**
 * What a builder's AI save checks before it is stored: what the owner's AI save checks (the byte
 * ceiling and the canonical shape). The build loop validates the whole draft after every round, as
 * for the owner; a draft in the middle of a build may still name what the next call makes.
 */
export async function aiDraftCheck(def: Obj): Promise<Checked> {
    const { LIMITS } = nodeRequire('../../../appStudio/componentSpecs') as { LIMITS: { MAX_DEFINITION_BYTES: number } };
    if (Buffer.byteLength(JSON.stringify(def)) > LIMITS.MAX_DEFINITION_BYTES) {
        return { ok: false, status: 413, body: { error: `The app definition exceeds the ${LIMITS.MAX_DEFINITION_BYTES}-byte limit — trim large static values.` } };
    }
    const { canonicalizeAppDefinition } = nodeRequire('../../../appStudio/canonicalize') as { canonicalizeAppDefinition: (d: unknown) => { def: Obj; refused?: boolean } };
    const { def: canonical, refused } = canonicalizeAppDefinition(def);
    if (refused) return { ok: false, status: 422, body: { error: 'This app was saved by a newer version of Bee Flow.' } };
    return { ok: true, def: canonical };
}

function noteHeld(draft: BuilderDraftLike, body: Obj): void {
    const held = Array.isArray(body.held) ? body.held as HeldForOwner[] : [];
    if (held.length) draft._heldForOwner = [...(draft._heldForOwner ?? []), ...held];
}

const RETRYABLE = new Set(['part_conflict', 'app_busy']);
type SaveOut = { status: number; body: Obj };

/** The answer of a definition save in the shape of the owner's whole save. */
async function definitionAnswer(d: PartDeps, cur: App, def: unknown, draft: BuilderDraftLike, out: SaveOut): Promise<DefinitionWrite> {
    const { status, body } = out;
    if (status === 404) return { notFound: true };
    if (status === 409 && RETRYABLE.has(String(body.code))) {
        const now = await d.getApp(cur.id);
        return now ? { conflict: true, currentVersion: Number(now.definitionVersion ?? 1), definition: now.definition } : { notFound: true };
    }
    if (status !== 200) return { refused: { status, error: String(body.error ?? 'The change was not saved.'), ...(typeof body.code === 'string' ? { code: body.code } : {}) } };
    noteHeld(draft, body);
    const now = await d.getApp(cur.id);
    return { ok: true, version: Number(now?.definitionVersion ?? body.version), definition: now?.definition ?? def };
}

/** A data model save that stored nothing, in the shape of the owner's whole save; null when it stored. */
async function modelRefusal(d: ModelDeps, app: App, out: SaveOut): Promise<ModelWrite | null> {
    const { status, body } = out;
    if (status === 200) return null;
    if (status === 404) return { notFound: true };
    if (status === 409 && RETRYABLE.has(String(body.code))) {
        const now = await d.getModel(app);
        return { conflict: true, model: now?.model ?? {}, currentVersion: now?.modelVersion ?? 0 };
    }
    return modelNotSaved(status, body);
}

function modelNotSaved(status: number, body: Obj): ModelWrite {
    if (status === 422 && Array.isArray(body.errors)) return { invalid: true, errors: body.errors };
    if (body.code === 'conversion_refused') return { conversionRefused: true, conversions: Array.isArray(body.conversions) ? body.conversions : [] };
    if (body.code === 'migration_failed') return { migrationFailed: true, failure: body.failure ?? null };
    // A refusal the person reads as it is (the check of the live app, an object that is not there):
    // the data model save passes a 4xx on with its message.
    throw Object.assign(new Error(String(body.error ?? 'The data model was not saved.')), { status, code: body.code });
}

/** A stored data model save: the draft takes what is stored now, so a held object shows as it still is. */
async function modelStored(d: ModelDeps, app: App, model: unknown, version: number, body: Obj): Promise<ModelWrite> {
    const now = await d.getModel(app);
    const definitionVersion = body.definitionVersion;
    return {
        ok: true, version: now?.modelVersion ?? Number(body.modelVersion ?? version), storedModel: now?.model ?? model,
        ...(typeof definitionVersion === 'number' ? { definitionVersion } : {}),
    };
}

/** The writers of a builder's turn: every save as `actorId`, a builder of the app. */
export function builderPartSaves(actorId: string, deps: Deps = {}): PartSaves {
    const partDeps = deps.partDeps ?? (() => ({ ...defaultPartDeps(), check: aiDraftCheck }));
    const modelDeps = deps.modelDeps ?? defaultModelDeps;
    const getApp = deps.getApp ?? ((id: string) => (nodeRequire('../../../stores/studioAppStore') as { getStudioApp: (id: string) => Promise<App | null> }).getStudioApp(id));

    async function saveDefinition(draft: BuilderDraftLike, def: unknown, expectedVersion: number | null): Promise<DefinitionWrite> {
        const d = partDeps();
        const cur = await d.getApp(String(draft.appId));
        if (!cur) return { notFound: true };
        const version = Number(cur.definitionVersion ?? 1);
        if (expectedVersion !== null && version !== expectedVersion) return { conflict: true, currentVersion: version, definition: cur.definition };
        const revs = await d.reconcile(cur.id, partHashes(cur.definition), isPartKey, null);
        const saves = changedParts(partHashes(cur.definition), partHashes(def), splitDefinition(def), revs);
        if (!saves.length) return { ok: true, version, definition: cur.definition };
        return definitionAnswer(d, cur, def, draft, await saveParts(d, cur, 'builder', actorId, saves));
    }

    async function saveModel(draft: BuilderDraftLike, model: unknown, expectedVersion: number | null, opts: ModelSaveOpts = {}): Promise<ModelWrite> {
        const d = modelDeps();
        const app = await getApp(String(draft.appId));
        if (!app) return { notFound: true };
        const meta = await d.getModel(app);
        const current = meta?.model ?? {};
        const version = meta?.modelVersion ?? 0;
        if (expectedVersion !== null && version !== expectedVersion) return { conflict: true, model: current, currentVersion: version };
        const revs = await d.reconcile(app.id, modelPartHashes(current), isModelPart, null);
        const saves = changedParts(modelPartHashes(current), modelPartHashes(model), splitModel(model), revs);
        if (!saves.length) return { ok: true, version, storedModel: current };
        // Emptying the values goes with the save, so it waits with its own reason (saveModelParts.mts).
        const answers = opts.onUnconvertible === 'clear' ? { answers: { onUnconvertible: 'clear' as const } } : {};
        const out = await saveModelParts(d, app, { role: 'builder', userId: actorId, ...answers }, saves);
        const refused = await modelRefusal(d, app, out);
        if (refused) return refused;
        noteHeld(draft, out.body);
        return modelStored(d, app, model, version, out.body);
    }

    return { saveDefinition, saveModel };
}

type Send = (event: string, data: Record<string, unknown>) => void;
type Msg = { key: string; values?: Record<string, unknown> };
const isMsg = (v: unknown): v is Msg => v !== null && typeof v === 'object' && typeof (v as Msg).key === 'string';

/** A sentence by key in `locale`; a value that is a sentence itself (a role, a kind word) is said first, a list joined. */
async function sayMsg(locale: string | null | undefined, m: Msg): Promise<string> {
    const value = async (v: unknown): Promise<string> => {
        if (Array.isArray(v)) return (await Promise.all(v.map(value))).join(', ');
        return isMsg(v) ? sayMsg(locale, v) : String(v ?? '');
    };
    const vars: Record<string, string> = {};
    for (const [k, v] of Object.entries(m.values ?? {})) vars[k] = await value(v);
    return sayTurnLine(locale, { key: m.key, vars });
}

/** One held change's reasons in the person's language (each reason by its key, else its English text). */
async function reasonsSaid(held: HeldForOwner, locale: string | null | undefined): Promise<string> {
    const out: string[] = [];
    for (const [i, text] of held.reasons.entries()) {
        const m = held.reasonMsgs[i];
        out.push(isMsg(m) ? await sayMsg(locale, m) : text);
    }
    return out.join(' ');
}

/**
 * After a builder's call, before its step row is sent: the changes its save held for the owner go
 * into the tool result, so the model does not report them as done or try again, and the step row
 * says the change waits. Answers what was held (empty when nothing waits) for tellHeldForOwner.
 */
export function markHeldForOwner(draft: BuilderDraftLike, toolResult: unknown): HeldForOwner[] {
    const held = draft._heldForOwner ?? [];
    if (!held.length) return [];
    draft._heldForOwner = [];
    if (toolResult && typeof toolResult === 'object') {
        const r = toolResult as Obj;
        r.waitsForOwner = held.map((h) => ({ part: h.part, reasons: h.reasons }));
        r._hints = [...(Array.isArray(r._hints) ? r._hints : []),
            'Part of this change was NOT saved: it waits for the owner of the app to confirm it (waitsForOwner says what and why). Do not make it again; tell the person in one sentence that it waits for the owner.'];
    }
    return held;
}

/** The person reads one line per held change, in their language. */
export async function tellHeldForOwner(held: HeldForOwner[], ctx: { send: Send; proseParts?: string[] | null; locale?: string | null }): Promise<void> {
    for (const h of held) {
        const reasons = await reasonsSaid(h, ctx.locale);
        const line = await sayTurnLine(ctx.locale, { key: 'studio_builder_lines.held_for_owner', vars: { reasons } });
        ctx.send('message', { content: `${line}\n\n` });
        ctx.proseParts?.push(`${line}\n\n`);
    }
}

/** Both at once, for a save outside a step row (the turn's closing finalize). Nothing when nothing waits. */
export async function reportHeldForOwner(draft: BuilderDraftLike, toolResult: unknown, ctx: { send: Send; proseParts?: string[] | null; locale?: string | null }): Promise<void> {
    await tellHeldForOwner(markHeldForOwner(draft, toolResult), ctx);
}
