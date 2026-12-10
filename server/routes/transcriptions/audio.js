// @typecheck strict
/**
 * Transcriptions — audio playback.
 *
 * GET /:id/audio — serve the saved recording with byte-range support, from
 * the local copy or the durable object-storage copy.
 */

const express = require('express');
const { sendStream } = require('../../core/http/sendStream');
const log = require('../../telemetry/log');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const transcriptionStore = require('../../stores/transcriptionStore');
const { requireAuth } = require('../../auth/permissions');
const { resolveAccessContext } = require('./shared');
const { validate } = require('../../core/http/validate');
const { z } = require('../../utils/zod');
const { flag } = require('./schemas');
const { bestEffort } = require('../../utils/bestEffort');
const { sessionUser } = require('../../core/http/sessionUser');
const { contentDisposition } = require('../../core/http/contentDisposition');

// `?download=1` is the rescue-hatch parameter and the only one this route reads. Strict, because `?downlaod=1` streamed the recording back `inline`: the browser played it instead of saving it, and for a browser recording without a durable copy, saving it is the only way out.
const DOWNLOAD_TEXT = 'download is true of false.';
const AudioQuery = z.object({ download: flag(DOWNLOAD_TEXT) }).strict();

// ── Serve audio file for playback ────────────────────────

router.get('/:id/audio', requireAuth, validate({ query: AudioQuery }), async (req, /** @type {import('express').Response} */ res, /** @type {import('express').NextFunction} */ next) => {
    const userId = sessionUser(req).id;
    const { orgIds, userGroupIds, isSuperAdmin } = await resolveAccessContext(req);
    const transcription = await transcriptionStore.getTranscription(req.params.id, userId, { orgIds, userGroupIds, isSuperAdmin });
    if (!transcription) return res.status(404).json({ error: 'Not found' });
    const { parseRangeHeader } = require('../../core/http/httpRange');
    const { contentTypeForAudio, repairSavedAudio } = require('../../core/meetingNotes/savedAudioStore');
    // `?download=1` is the rescue hatch: it lets a user save a browser
    // recording that has no durable copy, which is otherwise unrecoverable.
    const asAttachment = /** @type {{download?: boolean}} */ (/** @type {unknown} */ (req.query)).download === true;

    let audioExists = false;
    if (transcription.audioPath) { try { await fs.promises.access(transcription.audioPath); audioExists = true; } catch { audioExists = false; } }

    // Shared by both branches so the local and object-storage paths cannot
    // drift apart — that drift is exactly why a recording served from RustFS
    // could not be seeked and, on iOS Safari, would not play at all.
    const sendHeaders = /** @param {string} contentType @param {string} fileName */ (contentType, fileName) => {
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Type', contentType);
        // The name is the meeting title (a Teams subject, a Drive file name), so
        // it can hold any character. Raw in a quoted header, an en dash or an
        // emoji made setHeader throw: a 500 for the local copy and a false
        // "Audio file not available" for the durable one. ASCII fallback plus
        // the real name in filename*.
        res.setHeader('Content-Disposition', contentDisposition(fileName, { inline: !asAttachment }));
        res.setHeader('Cache-Control', 'private, max-age=3600');
    };

    /**
     * Serve one stored copy, sealed or not (core/meetingNotes/sealedAudio.mts): the player sees the recording's own
     * length, and a range opens only the chunks it covers.
     * @param {import('../../core/meetingNotes/sealedAudio.mts').StoredAudio} stored
     * @param {string} name  the saved file's name (what the sealed bytes are bound to)
     * @param {string} contentType
     * @param {string} fileName
     */
    const serve = async (stored, name, contentType, fileName) => {
        const view = await viewStoredAudio(stored, name);
        const total = view.total;
        const range = /** @type {{start: number, end: number, invalid?: undefined} | {invalid: true, start?: undefined, end?: undefined} | null} */ (parseRangeHeader(req.headers.range, total));
        if (range && range.invalid) {
            res.setHeader('Content-Range', `bytes */${total}`);
            return res.status(416).end();
        }
        const { stream, length } = await view.open(range ? { start: range.start, end: range.end } : null);
        sendHeaders(contentType, fileName);
        if (range) {
            res.status(206);
            res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${total}`);
        }
        res.setHeader('Content-Length', String(length));
        sendStream(stream, res, next);
    };
    const { viewStoredAudio, localStoredAudio } = require('../../core/meetingNotes/sealedAudio.mts');

    if (!audioExists) {
        // Local copy gone (pod restart / other replica) — stream the durable
        // object-storage copy, WITH range support.
        const storageStore = require('../../stores/storageStore');
        if (transcription.audioStorageKey && await storageStore.ensureAvailable()) {
            try {
                const objectKey = transcription.audioStorageKey;
                const head = await storageStore.headFile(objectKey);
                // Extension-derived, never the old `|| 'audio/mpeg'`
                // default — that labelled every WebM recording as MP3
                // and the browser then refused to decode it.
                const contentType = contentTypeForAudio(objectKey, head.contentType);
                const fileName = transcription.fileName || path.basename(objectKey);
                /** @type {import('../../core/meetingNotes/sealedAudio.mts').StoredAudio} */
                const stored = {
                    storedLength: Number(head.contentLength) || 0,
                    read: async (start, end) => (await storageStore.streamFile(objectKey, start === undefined ? {} : { range: { start, end: /** @type {number} */ (end) } })).stream,
                };
                await serve(stored, path.basename(objectKey), contentType, fileName);
                return;
            } catch (e) {
                log.error('[Transcriptions] Object-storage audio fetch failed:', /** @type {Error} */ (e).message);
                if (res.headersSent) return;
            }
        }
        return res.status(404).json({ error: 'Audio file not available' });
    }

    // Local file present. On a multi-replica deploy this pod is the only one
    // that can see it, so a note with no durable copy gets backed up now —
    // every play is a repair opportunity we should not waste.
    if (!transcription.audioStorageKey) {
        repairSavedAudio({
            id: transcription.id,
            ownerId: transcription.ownerId || userId,
            organizationId: transcription.organizationId || null,
            audioPath: transcription.audioPath,
            audioStorageKey: transcription.audioStorageKey,
        }).catch((e) => bestEffort('routes/transcriptions/audio:anon', e));
    }

    const audioPath = transcription.audioPath;
    const ext = path.extname(audioPath).toLowerCase();
    // HTML5 <audio> elements seek/scrub via byte-range requests. Some
    // formats (notably webm/mp4/m4a) refuse to play without
    // `206 Partial Content` + `Accept-Ranges: bytes`.
    // nosemgrep: ajinabraham.njsscan.traversal.path_traversal.generic_path_traversal -- audioPath comes from the access-checked transcription row and was built by the server; the Range header only yields byte offsets bounded by the file size
    await serve(await localStoredAudio(audioPath), path.basename(audioPath), contentTypeForAudio(audioPath), transcription.fileName || `audio${ext}`);
});

module.exports = router;
