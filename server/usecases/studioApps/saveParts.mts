/**
 * Read and save an app's definition part by part (appStudio/definitionParts.mts): each screen,
 * each action, the screen order and the rest of the app has its own revision
 * (stores/studioApp/partRevisions.mts), and a save names the parts it changes with the revision it
 * started from. Two people on two screens both save; two people on one screen: the second gets a
 * 409 with the part as it is now.
 *
 * The write itself is the one definition writer (studioAppStore.saveDefinition, with its CAS on the
 * whole document, the managed-part lock and the automation index); a save that loses that race to
 * another part's save reads again and retries, so the per-part check is what a person sees.
 *
 * A builder's change that only the owner may make (appStudio/ownerOnlyChanges.mts) is not saved:
 * it waits for the owner as a pending change, and the rest of the save goes through. The owner's
 * confirm applies exactly that part, if it is still at the revision the builder started from.
 */

import { applyPartEdits, partHash, partHashes, splitDefinition, isPartKey } from '../../appStudio/definitionParts.mts';
import { definitionPartSaid } from '../../appStudio/ownerOnlyChanges.mts';
import type { Reason } from '../../appStudio/ownerOnlyChanges.mts';
import { currentRevision, type PartRevision } from '../../stores/studioApp/partRevisions.mts';
import { foldHeldChange } from '../../appStudio/heldMerge.mts';
import { ownerReachReasons } from '../../appStudio/ownerReach.mts';
import type { PendingChange, PendingChangeStore } from '../../stores/studioApp/pendingChanges.mts';

type Obj = Record<string, unknown>;
export type BuildRole = 'owner' | 'builder';
export type App = { id: string; userId: string; name?: string | null; organizationId?: string | null; definition?: unknown; definitionVersion?: number };
export type PartSave = { part: string; baseRevision: number; content: unknown | null };
export type Answer = { status: number; body: Obj };
export type Checked = { ok: true; def: Obj; warnings?: unknown[]; repairs?: unknown[] } | { ok: false; status: number; body: Obj };

export interface PartDeps {
    getApp: (id: string) => Promise<App | null>;
    saveDefinition: (id: string, ownerId: string, def: Obj, opts: { expectedVersion: number; origin?: 'ai' | 'person' }) => Promise<{ ok?: boolean; version?: number; conflict?: boolean; notFound?: boolean }>;
    reconcile: (appId: string, hashes: Map<string, string>, inScope: (part: string) => boolean, actorId: string | null) => Promise<Map<string, PartRevision>>;
    pending: () => PendingChangeStore;
    check: (def: Obj, app: App) => Promise<Checked>;
    audit: (action: string, app: App, actorId: string, details: Obj) => Promise<void>;
    /** Tell the owner that a builder's changes wait for them (appStudio/buildNotices.mts). */
    heldNotice?: (app: App, builderId: string, count: number) => Promise<void>;
    /** Nothing of the app waits any more: the owner's "a change waits" notices go (appStudio/buildNotices.mts). */
    settledNotice?: (app: App) => Promise<void>;
}

/**
 * A held change as a save answers it: the reasons in English and by key; `joined` when this save was
 * folded into the builder's earlier change of the part that still waits (both wait now, as one).
 */
export type HeldAnswer = { changeId: string; part: string; reasons: string[]; reasonMsgs: unknown[]; joined?: boolean };
export const heldAnswer = (c: PendingChange & { joined?: boolean }): HeldAnswer => ({ changeId: c.id, part: c.part, reasons: c.reasons, reasonMsgs: c.reasonMsgs, ...(c.joined ? { joined: true } : {}) });

const MAX_ATTEMPTS = 5;
const inDefinition = (part: string): boolean => isPartKey(part);

function revisionMap(revs: Map<string, PartRevision>): Record<string, { revision: number; by: string | null; at: string | null }> {
    const out: Record<string, { revision: number; by: string | null; at: string | null }> = {};
    for (const [part, r] of revs) out[part] = { revision: r.revision, by: r.by, at: r.at };
    return out;
}

/** The draft with the revision of every part (reconciled first, so a save by any path is counted). */
export async function readDraft(deps: PartDeps, appId: string): Promise<{ definition: unknown; version: number; parts: ReturnType<typeof revisionMap> } | null> {
    const app = await deps.getApp(appId);
    if (!app) return null;
    const revs = await deps.reconcile(app.id, partHashes(app.definition), inDefinition, null);
    return { definition: app.definition, version: Number(app.definitionVersion ?? 1), parts: revisionMap(revs) };
}

/** A save that waits for the owner; `into` the builder's waiting change of the part it was folded into. */
type Held = PartSave & { reasons: Reason[]; into?: string };

/**
 * The parts a builder may save now, and the ones that wait for the owner with their reasons. A save
 * of a part whose earlier change still waits (from the same stored revision) is folded into it
 * (appStudio/heldMerge.mts): one waiting change per part, with everything the builder did to it.
 */
async function sortSaves(deps: PartDeps, app: App, who: { role: BuildRole; userId: string }, saves: PartSave[], parts: Map<string, unknown>) {
    const { role, userId } = who;
    const apply: PartSave[] = [];
    const hold: Held[] = [];
    const withdraw: PendingChange[] = [];
    // Who may run the owner's actions, judged on the save as a whole against the stored draft (appStudio/ownerReach.mts).
    const reach = role === 'builder' ? ownerReachReasons(app.definition, saves) : new Map<string, Reason[]>();
    for (const sent of saves) {
        const waiting = role === 'builder' ? await deps.pending().pendingOf(app.id, 'definition', sent.part, userId, sent.baseRevision) : null;
        // Folded only where both can be one change (appStudio/heldMerge.mts); else both stay, next to each other.
        const folded = waiting ? foldHeldChange(parts.get(sent.part) ?? null, waiting.content, sent.content) : undefined;
        const joined = folded === undefined ? null : waiting;
        const s = joined ? { ...sent, content: folded } : sent;
        const reasons = role === 'builder' ? [...definitionPartSaid(s.part, parts.get(s.part) ?? null, s.content), ...(reach.get(s.part) ?? [])] : [];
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
 * The builder's waiting changes their own later save took back (nothing in them waits for the owner
 * any more): withdrawn, and once nothing of the app waits, the owner's "a change waits" notices go.
 */
export async function withdrawAll(deps: Pick<PartDeps, 'pending' | 'settledNotice'>, app: App, userId: string, withdraw: PendingChange[]): Promise<void> {
    if (!withdraw.length) return;
    for (const w of withdraw) await deps.pending().decideChange(app.id, w.id, 'withdrawn', userId);
    if (!(await deps.pending().listChanges(app.id, 'pending')).length) await deps.settledNotice?.(app);
}

/** A builder's changes that wait for the owner are stored as pending changes of `target`, audited, and announced once. */
export async function holdAll(deps: Pick<PartDeps, 'pending' | 'audit' | 'heldNotice'>, app: App, userId: string, hold: Array<PartSave & { reasons: Reason[]; into?: string }>, target: 'definition' | 'data_model' = 'definition'): Promise<Array<PendingChange & { renewed?: boolean; joined?: boolean }>> {
    const held: Array<PendingChange & { renewed?: boolean; joined?: boolean }> = [];
    for (const h of hold) {
        const change = await deps.pending().holdChange({ appId: app.id, target, part: h.part, baseRevision: h.baseRevision, content: h.content, reasons: h.reasons, createdBy: userId, into: h.into });
        await deps.audit('studio_app_change_held', app, userId, { changeId: change.id, part: h.part, reasons: h.reasons.map((r) => r.text), ...(change.renewed ? { joined: true } : {}) });
        held.push({ ...change, ...(change.renewed ? { joined: true } : {}) });
    }
    // The owner hears of new changes only: renewing one the builder keeps editing tells nobody again.
    const fresh = held.filter((c) => !(c as PendingChange & { renewed?: boolean }).renewed).length;
    if (fresh) await deps.heldNotice?.(app, userId, fresh);
    return held;
}

/**
 * The parts this save changed besides the ones it names: what the check of the whole definition
 * rewrote along with it (the schema version a stable step id needs, a repair). The editor adopts
 * them, so its next save starts from what is stored.
 */
function alsoChanged(before: Map<string, unknown>, after: Map<string, unknown>, apply: PartSave[]): string[] {
    const named = new Set(apply.map((s) => s.part));
    const out: string[] = [];
    for (const [part, content] of after) if (!named.has(part) && (!before.has(part) || partHash(before.get(part)) !== partHash(content))) out.push(part);
    for (const part of before.keys()) if (!named.has(part) && !after.has(part)) out.push(part);
    return out;
}

/** One attempt: null when the whole-document write lost a race and the caller reads again. */
async function attempt(deps: PartDeps, app: App, role: BuildRole, userId: string, saves: PartSave[]): Promise<Answer | null> {
    const cur = await deps.getApp(app.id);
    if (!cur) return { status: 404, body: { error: 'App not found' } };
    const version = Number(cur.definitionVersion ?? 1);
    const parts = splitDefinition(cur.definition);
    const revs = await deps.reconcile(app.id, partHashes(cur.definition), inDefinition, null);
    const conflicts = saves.filter((s) => currentRevision(revs, s.part) !== s.baseRevision);
    if (conflicts.length) {
        return {
            status: 409,
            body: {
                error: 'Someone else changed this part of the app since you loaded it.', code: 'part_conflict', version,
                conflicts: conflicts.map((c) => ({ part: c.part, revision: currentRevision(revs, c.part), by: revs.get(c.part)?.by ?? null, content: parts.get(c.part) ?? null })),
            },
        };
    }
    const { apply, hold, withdraw } = await sortSaves(deps, cur, { role, userId }, saves, parts);
    let saved: Obj = { version, saved: [], warnings: [], repairs: [] };
    if (apply.length) {
        const checked = await deps.check(applyPartEdits(cur.definition, apply), cur);
        if (!checked.ok) return { status: checked.status, body: checked.body };
        const out = await deps.saveDefinition(cur.id, cur.userId, checked.def, { expectedVersion: version, ...(role === 'builder' ? { origin: 'ai' } : {}) });
        if (out.notFound) return { status: 404, body: { error: 'App not found' } };
        if (out.conflict) return null;
        const after = splitDefinition(checked.def);
        const now = await deps.reconcile(cur.id, partHashes(checked.def), inDefinition, userId);
        saved = {
            version: out.version, warnings: checked.warnings ?? [], repairs: checked.repairs ?? [],
            saved: apply.map((s) => ({ part: s.part, revision: currentRevision(now, s.part), content: after.get(s.part) ?? null })),
            also: alsoChanged(parts, after, apply).map((part) => ({ part, revision: currentRevision(now, part), content: after.get(part) ?? null })),
        };
    }
    await withdrawAll(deps, cur, userId, withdraw);
    const held = await holdAll(deps, cur, userId, hold);
    return { status: 200, body: { ...saved, held: held.map(heldAnswer) } };
}

/** Save these parts as `role`; the answer is the HTTP status and body a route sends. */
export async function saveParts(deps: PartDeps, app: App, role: BuildRole, userId: string, saves: PartSave[]): Promise<Answer> {
    const unknown = saves.filter((s) => !isPartKey(s.part));
    if (unknown.length) return { status: 400, body: { error: `Unknown part of an app: ${unknown.map((s) => s.part).slice(0, 5).join(', ')}.`, code: 'unknown_part' } };
    if (new Set(saves.map((s) => s.part)).size !== saves.length) return { status: 400, body: { error: 'A part is named twice in one save.', code: 'duplicate_part' } };
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
        const out = await attempt(deps, app, role, userId, saves);
        if (out) return out;
    }
    return { status: 409, body: { error: 'The app is being saved by others right now. Try again.', code: 'app_busy' } };
}

/**
 * The owner confirms a pending change: `save` applies exactly that part (as the owner), and the
 * change is decided only when it went through. `conflictText` is what a part that moved on says.
 */
export async function confirmHeldChange(deps: Pick<PartDeps, 'pending' | 'audit'>, app: App, ownerId: string, change: PendingChange, { save, conflictText }: { save: () => Promise<Answer>; conflictText: string }): Promise<Answer> {
    if (change.status !== 'pending') return { status: 409, body: { error: 'This change was already decided.', code: 'already_decided' } };
    const out = await save();
    if (out.status !== 200) {
        return out.status === 409 && out.body.code === 'part_conflict'
            ? { status: 409, body: { ...out.body, error: conflictText } }
            : out;
    }
    // Only the change as it was read and applied: one the builder added to meanwhile stays pending.
    await deps.pending().decideChange(app.id, change.id, 'confirmed', ownerId, change.updatedAt);
    await deps.audit('studio_app_change_confirmed', app, ownerId, { changeId: change.id, part: change.part, builderId: change.createdBy });
    return out;
}

/** The owner confirms a pending change: exactly that part, if it is still where the builder started. */
export function confirmChange(deps: PartDeps, app: App, ownerId: string, change: PendingChange): Promise<Answer> {
    return confirmHeldChange(deps, app, ownerId, change, {
        save: () => saveParts(deps, app, 'owner', ownerId, [{ part: change.part, baseRevision: change.baseRevision, content: change.content }]),
        conflictText: 'This part of the app changed after the builder made this change; ask them to make it again.',
    });
}
