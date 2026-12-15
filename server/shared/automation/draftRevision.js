// @typecheck strict
const { createHash } = require('node:crypto');
const { HttpError } = require('../httpErrors');

/**
 * A version excludes layout edits. updated_at also changes on unrelated
 * writes (execution and chat). Hash the mapped, saved draft
 * instead, including its identity so an ownership change invalidates a tab.
 * Include which version is live, since activating a paused automation
 * restarts that version. A parallel publish must invalidate this decision.
 * Both inputs come from Postgres JSONB through the same row mapper, never
 * directly from the request body.
 * @typedef {{id: string, userId: string, organizationId?: string|null, projectId?: string|null,
 *     version: number, liveVersion?: number|null, isActive?: boolean, title: string, description?: string|null, definition: unknown}} Draft
 * @param {Draft} draft
 */
function draftRevision(draft) {
    const { id, userId, organizationId, projectId, version, liveVersion, isActive, title, description, definition } = draft;
    return createHash('sha256')
        .update(JSON.stringify([id, userId, organizationId, projectId, version, liveVersion, isActive, title, description, definition]))
        .digest('hex');
}

/**
 * @param {Draft|null} draft
 * @param {string|null|undefined} expectedRevision
 */
function assertCurrentDraft(draft, expectedRevision) {
    if (expectedRevision != null && (!draft || draftRevision(draft) !== expectedRevision)) {
        throw new HttpError(409, 'automation_changed', 'This automation has changed. Review the saved version before trying again.');
    }
}

/**
 * Keep a server-side cursor on a builder turn without exposing it through
 * serialized tool state, prompts, conversations or API responses.
 * @template {{ def?: unknown }} T
 * @param {T} wrapper
 * @param {Draft} draft
 */
function rememberDraftRevision(wrapper, draft) {
    Object.defineProperty(wrapper, 'draftRevision', {
        configurable: true, enumerable: false, value: draftRevision(draft),
    });
    return wrapper;
}

module.exports = { draftRevision, assertCurrentDraft, rememberDraftRevision };
