/**
 * A save of a Studio document's body made from a revision that is no longer the
 * newest: merged with what others saved meanwhile, or refused with everything
 * the editor needs to let the person choose.
 *
 * Built by stores/documentStore.js (`makeStaleMerge(deps)`), inside whose
 * transaction and row lock both functions run.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const crypto = nodeRequire('node:crypto') as typeof import('node:crypto');
const versions = nodeRequire('../documentVersions.js') as typeof import('../documentVersions.js');

type Client = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ body_html?: string | null }> }> };
/** What the store's merge function answers: `html` is null while something conflicts. */
interface MergeResult { html?: string | null; conflicts: number; parts?: unknown; fromOthers?: unknown; othersOutsideSections?: unknown }
interface Stale {
    expectedVersionId?: string | null;
    bodyHtml?: string;
    mergeWith?: (base: string, mine: string, theirs: string) => MergeResult;
}
interface Doc { id: string; versionId?: string | null; bodyHtml: string; docType: string }
/** `sentVersionId`: see keepSentBody. */
export interface MergeAnswer { merged: true; fromOthers: unknown; othersOutsideSections: boolean; sentVersionId?: string }

export interface StaleMergeDeps {
    failure: (message: string, status?: number, errorClass?: string) => Error;
    contentKeys: readonly string[];
    sanitizePageBody: (html: string) => string;
    pageDocType: string;
}

export function makeStaleMerge({ failure, contentKeys, sanitizePageBody, pageDocType }: StaleMergeDeps) {
    /**
     * Only a body save can be merged, and only when the caller handed a merge
     * function (the routes pass core/documents/sectionMerge.mergeBodies; the
     * store does not reach into the feature layer by itself). Anything else is
     * the plain 409. `merge` is null when nothing of others is in the result:
     * only the name or the settings moved on, so it is a plain save. A result
     * other than the body sent always holds others' work: when the merge named
     * none of it, it is reported as outside the sections, which the editor
     * cannot put in place by itself.
     */
    async function mergeStale(client: Client, current: Doc, updates: Stale): Promise<{ bodyHtml: string; merge: MergeAnswer | null }> {
        const conflict = (extra = {}) => Object.assign(
            failure('This document changed while you were editing. Compare the two versions and choose what to keep.', 409, 'document_conflict'),
            extra,
        );
        const bodyOnly = contentKeys.every((k) => k === 'bodyHtml' || k === 'name' || (updates as Record<string, unknown>)[k] === undefined);
        if (typeof updates.mergeWith !== 'function' || typeof updates.bodyHtml !== 'string' || !bodyOnly) throw conflict();
        const { rows } = await client.query('SELECT body_html FROM studio_document_versions WHERE id = $1 AND document_id = $2',
            [updates.expectedVersionId, current.id]);
        if (!rows[0]) throw conflict();
        const result = updates.mergeWith(rows[0].body_html || '', updates.bodyHtml, current.bodyHtml);
        if (result.conflicts > 0 || typeof result.html !== 'string') {
            throw conflict({ conflict: { currentVersionId: current.versionId, parts: result.parts } });
        }
        const fromOthers = Array.isArray(result.fromOthers) && result.fromOthers.length > 0;
        const unlisted = !fromOthers && result.html !== updates.bodyHtml;
        const othersOutsideSections = result.othersOutsideSections === true || unlisted;
        return { bodyHtml: result.html, merge: fromOthers || othersOutsideSections ? { merged: true, fromOthers: result.fromOthers ?? [], othersOutsideSections } : null };
    }

    /**
     * The body a late writer SENT, kept as a revision of its own beside the
     * merged one (folded into it, so the history does not list it), and named in
     * the answer. Until that writer's editor shows what others changed, its text
     * grows from this revision: merged against an older one, its next save would
     * find the writer's own previous save on the other side and conflict with it.
     */
    async function keepSentBody(client: Client, merged: Doc, sentHtml: string | undefined, merge: MergeAnswer, actorId: string | null): Promise<MergeAnswer> {
        const body = sentHtml ?? merged.bodyHtml;
        const sent = { ...merged, bodyHtml: merged.docType === pageDocType ? sanitizePageBody(body) : body, versionId: crypto.randomUUID() };
        await versions.writeRevision(client, sent, { summary: 'Edited', source: 'autosave', actorId });
        await client.query('UPDATE studio_document_versions SET superseded_by = $1 WHERE id = $2 AND document_id = $3', [merged.versionId, sent.versionId, merged.id]);
        return { ...merge, sentVersionId: sent.versionId };
    }

    return { mergeStale, keepSentBody };
}
