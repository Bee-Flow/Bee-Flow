// @typecheck strict
/**
 * Getting a saved recording onto this pod's disk for the transcription engine (split out of ./savedAudioStore.js):
 * the local copy opened into a scratch file in clear, or the durable copy fetched from object storage into the
 * note's slot (or a temp file) and opened the same way. The copies themselves stay sealed (./sealedAudio.mts).
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pipeline: streamPipeline } = require('stream/promises');
const log = require('../../telemetry/log');
const { bestEffort, ignoreGone } = require('../../utils/bestEffort');

/** @returns {typeof import('./sealedAudio.mts')} */
const sealedAudio = () => require('./sealedAudio.mts');

/**
 * The note's saved copy on this pod, opened for the engine: the copy is sealed, so the engine gets it in clear in a
 * scratch file that cleanup() deletes. null when this pod has no copy.
 * @param {string} audioPath
 * @param {string} scratchDir
 */
async function openLocalCopy(audioPath, scratchDir) {
    try {
        await fs.promises.access(audioPath);
    } catch (err) {
        bestEffort('core/meetingNotes/savedAudioStore:resolveSavedAudio', err); /* local copy gone — try object storage */
        return null;
    }
    return { ...(await sealedAudio().openToTemp(audioPath, path.basename(audioPath), scratchDir)), fromStorage: false, cached: false };
}

/**
 * A fetched durable copy at `dest`, made ready for the engine. With `audioPath` it lands in the note's slot (sealed,
 * also when it was stored in clear) and the engine reads a scratch copy in clear; without, the temp file is opened
 * into a scratch file and the sealed one dropped.
 * @param {string} dest
 * @param {string | null} audioPath
 * @param {string} basename
 * @param {{ organizationId?: string | null, ownerId?: string | null }} scope
 * @param {string} scratchDir
 */
async function landFetched(dest, audioPath, basename, scope, scratchDir) {
    if (audioPath) {
        // A durable copy stored in clear (before recordings were sealed) is sealed before it lands in the note's
        // slot, so the local cache never holds a recording in clear.
        if (scope.organizationId || scope.ownerId) {
            await sealedAudio().sealFileInPlace(dest, sealedAudio().audioScope({ orgId: scope.organizationId, userId: scope.ownerId }), basename);
        }
        // Atomic: a concurrent reader never sees a half-written file.
        await fs.promises.rename(dest, audioPath);
        // The cached copy stays (reprocess calls cleanup unconditionally): cleanup() deletes only the scratch
        // file in clear that the engine reads.
        const opened = await sealedAudio().openToTemp(audioPath, basename, scratchDir);
        return { ...opened, fromStorage: true, cached: true };
    }
    const dropStored = () => { try { fs.unlinkSync(dest); } catch (err) { ignoreGone('meetingNotes/savedAudioStore:cleanup', err); } };
    const opened = await sealedAudio().openToTemp(dest, basename, scratchDir);
    // Opened into its own scratch file: the sealed temp copy is not needed any more.
    if (opened.path !== dest) dropStored();
    return { path: opened.path, cleanup: opened.path === dest ? dropStored : opened.cleanup, fromStorage: true, cached: false };
}

/**
 * Errors of THIS pod's filesystem (no such directory, no permission, disk
 * full), as opposed to errors of object storage. Reporting them as
 * `storage_unavailable` told the user to wait a minute for an outage that did
 * not exist, and every retry on the same pod failed the same way.
 * @param {unknown} e
 */
function isLocalFsError(e) {
    const err = /** @type {{ syscall?: unknown, code?: unknown } | null} */ (e);
    if (!err) return false;
    return typeof err.syscall === 'string' || ['ENOENT', 'EACCES', 'EPERM', 'ENOSPC', 'EROFS', 'EDQUOT'].includes(String(err.code));
}

/**
 * Stream one object to local disk: into `audioPath` (the note's own slot,
 * atomically through a `.part` file) or, with `audioPath` null, into a temp
 * file that cleanup() removes.
 * @param {{ streamFile(key: string): Promise<{ stream: NodeJS.ReadableStream }> }} storageStore
 * @param {string} audioStorageKey
 * @param {string | null} audioPath
 * @param {string} ext
 * @param {{ organizationId?: string | null, ownerId?: string | null, scratchDir: string }} where  whose key seals a copy
 *   that was stored in clear, and where the copy in clear the engine reads goes
 * @returns {Promise<{ result?: {path: string, cleanup: () => void, fromStorage: boolean, cached: boolean}, failure?: {path: null, reason: string}, localError?: string }>}
 */
async function fetchToLocal(storageStore, audioStorageKey, audioPath, ext, where) {
    // Millisecond-only entropy collides: two replicas resolving the same note in
    // the same tick wrote to one path and each unlinked it from under the other.
    const dest = audioPath
        ? `${audioPath}.${crypto.randomUUID()}.part`
        : path.join(os.tmpdir(), `saved-audio-${crypto.randomUUID()}${ext}`);
    // Which side failed decides the answer: our disk, or object storage.
    let localStep = true;
    /** @type {'storage' | 'disk' | null} */
    let failedSide = null;
    try {
        // The directory FIRST: on a pod that just started, saved-recordings/
        // does not exist yet, and the write of the `.part` file next to the
        // note's slot failed with ENOENT before the mkdir that came after it.
        await fs.promises.mkdir(path.dirname(dest), { recursive: true });
        localStep = false;
        const { stream } = await storageStore.streamFile(audioStorageKey);
        const out = fs.createWriteStream(dest);
        // pipeline() destroys BOTH ends with the first error, so only the
        // side that errs first tells us where it came from.
        stream.once('error', () => { failedSide ??= 'storage'; });
        out.once('error', () => { failedSide ??= 'disk'; });
        // `pipeline` destroys both ends on error; the hand-rolled promise left
        // the write stream open and, more importantly, left a partial file
        // behind — a failed fetch leaked a multi-megabyte temp file on every
        // attempt, and reprocess retries in a loop.
        await streamPipeline(stream, out);
        localStep = true;

        return { result: await landFetched(dest, audioPath, path.basename(audioStorageKey), where, where.scratchDir) };
    } catch (e) {
        try { await fs.promises.unlink(dest); } catch (err) { bestEffort('core/meetingNotes/savedAudioStore:resolveSavedAudio#2', err); /* never created */ }
        const message = /** @type {Error} */ (e).message;
        // The mkdir, the write or the rename: our disk, not object storage.
        if ((localStep || failedSide === 'disk') && isLocalFsError(e)) {
            return { localError: message };
        }
        log.error('[SavedAudio] Object-storage fetch failed:', message);
        // A key that exists but will not fetch means RustFS lost the object —
        // terminal, and worth noticing separately from an outage.
        const notFound = e && (/** @type {Error} */ (e).name === 'NoSuchKey' || /** @type {{ $metadata?: { httpStatusCode?: number } }} */ (e).$metadata?.httpStatusCode === 404);
        return { failure: { path: null, reason: notFound ? 'fetch_failed' : 'storage_unavailable' } };
    }
}

module.exports = { openLocalCopy, fetchToLocal, isLocalFsError };
