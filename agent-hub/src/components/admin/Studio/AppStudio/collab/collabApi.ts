// Building an app with others (server: routes/studioApps/builders.mts, draftParts.mts and
// modelParts.mts): the people who build an app next to its owner, the draft saved part by part
// with a revision per part, the data model saved object by object, and the changes that wait for
// the owner. A save answers its refusals as values (a conflict per part, an invalid draft, a part a
// Solution stage manages), never as a throw; everything else throws like every other wrapper.

import { apiFetch, apiJson } from '@/api/typedRequest';
import { fromError } from '@/utils/managedPart';
import type { ManagedBannerInfo } from '@/utils/managedPart';
import type { AppDefinition } from '../inspector/appDefinition';
import type { Msg } from '../tests/sayMsg';

export type BuildRole = 'owner' | 'builder';

/** A person of the app's organisation by id and name, for a person picker (never an e-mail address). */
export interface DirectoryPerson { id: string; name: string }

/** The owner or a builder of the app. */
export interface BuildPerson { userId: string; role: BuildRole; name: string | null; email: string | null; addedAt?: string | null }

/** The revision of one part as the server keeps it, and who wrote it last. */
interface PartRevision { revision: number; by: string | null; at: string | null }
export type PartRevisions = Record<string, PartRevision>;

/** One part a save sends: its key, the revision it was loaded at, its content (null removes it). */
export interface PartSave { part: string; baseRevision: number; content: unknown }

/** A part the server stored, with its new revision and its content as stored. */
export interface StoredPart { part: string; revision: number; content: unknown }

/** A part someone else changed since it was loaded: as it is now, and who changed it. */
export interface PartConflict { part: string; revision: number; by: string | null; content: unknown }

/**
 * A part a builder may not change on their own: it waits for the owner. `reasonMsgs` says each
 * reason as a key with values, in the person's language (null: only the English `reasons` line).
 */
export interface HeldPart {
    changeId: string; part: string; reasons: string[]; reasonMsgs?: Array<Msg | null>;
    /** This save was added to the builder's earlier change of the part that still waits: both wait, as one. */
    joined?: boolean;
}

export type PartSaveResult =
    | { ok: true; version: number; saved: StoredPart[]; also: StoredPart[]; held: HeldPart[]; warnings: unknown[]; repairs: unknown[] }
    | { ok: false; conflicts: PartConflict[]; version?: number; error: string }
    | { ok: false; invalid: true; errors: unknown[]; warnings: unknown[]; error: string }
    | { ok: false; managed: ManagedBannerInfo; error: string }
    | { ok: false; error: string; status: number; body?: Body };

/** The app's meta as the draft route answers it: what GET /:id answers its owner, without the draft. */
interface DraftMeta { id: string; name?: string; [key: string]: unknown }

export interface DraftRead {
    definition: AppDefinition;
    version: number;
    parts: PartRevisions;
    role: BuildRole;
    meta?: DraftMeta;
    budgets?: { screenNodes: number; screenBytes: number; screens: number };
}

/** A model parts read; `authors` (asked for) names, per object, who changed it since the live publication. */
export interface ModelPartsRead { model: Record<string, unknown> | null; modelVersion: number; parts: PartRevisions; role: BuildRole; authors?: Record<string, string[]> }

/** What a person answers the check of the live app with, as on the whole-model save. */
export interface ModelSaveAnswers {
    goLiveAcks?: string[];
    removedNameReasons?: Array<{ kind: string; name: string; reason: string }>;
    onUnconvertible?: 'refuse' | 'clear';
}

/** `withdrawn`: the builder's own later save took back what made it wait. */
export type ChangeStatus = 'pending' | 'confirmed' | 'rejected' | 'withdrawn';

/** A builder's change that waits for the owner. */
export interface PendingChange {
    id: string;
    target: 'definition' | 'data_model';
    part: string;
    reasons: string[];
    /** Each reason as a key with values, in the person's language (null: only the English line). */
    reasonMsgs?: Array<Msg | null>;
    status: ChangeStatus;
    createdBy: string | null;
    decidedBy: string | null;
    createdAt: string | null;
    /** When the builder last added to it (a later save of the same part joins the change that waits). */
    updatedAt?: string | null;
    decidedAt: string | null;
    content?: unknown;
    /** The part as it is stored now (null when not stored yet): the card shows what the change does to it. */
    current?: unknown;
}

type Body = Record<string, unknown>;

const list = <T>(v: unknown): T[] => (Array.isArray(v) ? v as T[] : []);
const text = (v: unknown, fallback: string): string => (typeof v === 'string' && v ? v : fallback);

/** A part save's answer as a value: what was stored, or why nothing was. */
function partSaveResult(status: number, body: Body | null): PartSaveResult {
    const b = body ?? {};
    if (status >= 200 && status < 300) {
        return {
            ok: true, version: Number(b.version ?? b.modelVersion ?? 0),
            saved: list<StoredPart>(b.saved), also: list<StoredPart>(b.also), held: list<HeldPart>(b.held),
            warnings: list(b.warnings), repairs: list(b.repairs),
        };
    }
    const managed = fromError(b);
    if (managed) return { ok: false, managed, error: text(b.error, managed.message) };
    if (status === 409 && b.code === 'part_conflict') {
        return { ok: false, conflicts: list<PartConflict>(b.conflicts), version: typeof b.version === 'number' ? b.version : undefined, error: text(b.error, 'Someone else changed this part.') };
    }
    if (status === 422 && Array.isArray(b.errors)) return { ok: false, invalid: true, errors: b.errors, warnings: list(b.warnings), error: text(b.error, 'The app is not valid.') };
    return { ok: false, error: text(b.error, `Saving failed (${status}).`), status, body: b };
}

async function bodyOf(res: Response): Promise<Body | null> {
    try {
        const parsed: unknown = await res.json();
        return parsed && typeof parsed === 'object' ? parsed as Body : null;
    } catch {
        return null;
    }
}

export const collabApi = {
    listBuilders: (id: string) => apiJson<'GET /api/studio-apps/{id}/builders', { role: BuildRole; people: BuildPerson[]; directory?: DirectoryPerson[] }>('GET /api/studio-apps/{id}/builders', { params: { id } }),
    addBuilder: (id: string, userId: string) => apiJson<'POST /api/studio-apps/{id}/builders', { added: boolean; builder: BuildPerson }>('POST /api/studio-apps/{id}/builders', { params: { id }, body: { userId } }),
    removeBuilder: (id: string, userId: string) => apiJson<'DELETE /api/studio-apps/{id}/builders/{userId}', { removed: boolean }>('DELETE /api/studio-apps/{id}/builders/{userId}', { params: { id, userId } }),

    getDraft: (id: string) => apiJson<'GET /api/studio-apps/{id}/draft', DraftRead>('GET /api/studio-apps/{id}/draft', { params: { id } }),
    saveDraftParts: async (id: string, saves: PartSave[]): Promise<PartSaveResult> => {
        const res = await apiFetch('PUT /api/studio-apps/{id}/draft', { params: { id }, body: { saves } });
        return partSaveResult(res.status, await bodyOf(res));
    },

    getModelParts: (id: string, opts: { authors?: 'publication' } = {}) => apiJson<'GET /api/studio-apps/{id}/data-model/parts', ModelPartsRead>('GET /api/studio-apps/{id}/data-model/parts', { params: { id }, ...(opts.authors ? { query: { authors: opts.authors } } : {}) }),
    saveModelParts: async (id: string, saves: PartSave[], answers: ModelSaveAnswers = {}): Promise<PartSaveResult> => {
        const res = await apiFetch('PUT /api/studio-apps/{id}/data-model/parts', { params: { id }, body: { saves, ...answers } });
        return partSaveResult(res.status, await bodyOf(res));
    },

    listPendingChanges: (id: string, status: Exclude<ChangeStatus, 'withdrawn'> | 'all' = 'pending') =>
        apiJson<'GET /api/studio-apps/{id}/pending-changes', { changes: PendingChange[] }>('GET /api/studio-apps/{id}/pending-changes', { params: { id }, query: { status } }),
    /**
     * The owner applies a change; a data model change carries the answers to the check of the live
     * app. `seen` is the change's `updatedAt` as the owner was shown it: one the builder added to
     * since is refused (409 change_moved) and shown again first.
     */
    confirmChange: (id: string, changeId: string, answers: ModelSaveAnswers = {}, seen: string) =>
        apiJson<'POST /api/studio-apps/{id}/pending-changes/{changeId}/confirm', Body>('POST /api/studio-apps/{id}/pending-changes/{changeId}/confirm', { params: { id, changeId }, body: { ...answers, seen } }),
    /** The owner turns a change down; the builder is told, with the reason when there is one. `seen` as on confirm. */
    rejectChange: (id: string, changeId: string, reason: string, seen: string) =>
        apiJson<'POST /api/studio-apps/{id}/pending-changes/{changeId}/reject', Body>('POST /api/studio-apps/{id}/pending-changes/{changeId}/reject', { params: { id, changeId }, body: { ...(reason.trim() ? { reason: reason.trim() } : {}), seen } }),
};

type CollabApi = typeof collabApi;
