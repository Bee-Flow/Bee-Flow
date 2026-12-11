// @typecheck strict
/**
 * Transcriptions — upload & transcribe.
 *
 * POST / — multipart audio upload → 202 + background pipeline (transcribe →
 * diarize → name speakers → summary / artifacts / chapters), written to the
 * 'processing' note created up front. The intake steps live in uploadIntake.js,
 * the background pipeline in uploadPipeline.js.
 */

const express = require('express');
const log = require('../../telemetry/log');
const { HttpError } = require('../../core/http/errors');
const router = express.Router();
// The multer instance (scratch dir, size cap, audio-only filter): ./audioUpload.js.
const { upload } = require('./audioUpload');
const fs = require('fs');
const transcriptionStore = require('../../stores/transcriptionStore');
const { requireAuth } = require('../../auth/permissions');
const { spendLimiter } = require('../../utils/perUserRateLimit');
const {
    parseSpeakerCount,
    resolveUserOrgFromReq,
} = require('./shared');
const meetingFiling = require('../../projects/meetingFiling');
const { toContextBias } = require('../../core/meetingNotes/summaryHelpers');
const { lookupUserName } = require('../../usecases/transcriptions/speakerNaming');
const { resolveProjectFiling, resolveUploadProvider, persistUploadAudio } = require('./uploadIntake');
const { transcribeUpload, analyseUpload, finishUpload, beatProcessing } = require('./uploadPipeline');
const { failureSummary } = require('../../usecases/transcriptions/noteText.mts');
const { discardSavedAudio } = require('../../core/meetingNotes/savedAudioStore');
const { validate } = require('../../core/http/validate');
const { z, typeError } = require('../../utils/zod');
const { worded, bodyOf, choice } = require('./schemas');
const { envInt } = require('../../utils/envNumber.mts');
const { sessionUser } = require('../../core/http/sessionUser');
const { trackProcessing } = require('../../core/meetingNotes/processingRuns.mts');

// ── What an upload may carry ───────────────────────────────────────
//
// Multipart, so the schema sits BEHIND multer: that reads the stream and only then
// puts the text fields on `req.body` (the file goes to `req.file`, not to the body).
// A `validate()` in front of it would see an empty body.
//
// `.strict()`, because every field below changes what HAPPENS to the recording, and
// every field silently dropped out when misspelled: `{languge:'en'}` let an English
// meeting be transcribed in Dutch, `{atendees:'Tom, Anna'}` dropped the name list
// that speaker recognition relies on, and `{provder:'local'}` sent the audio to the
// default service instead of the self-hosted one.
//
// `capture_mode` was moreover a silent fallback — `=== 'recording' ? 'recording' :
// 'upload'` — so a browser recording that arrived here misspelled was booked as an
// uploaded file. That distinction is exactly what decides whether the "these bytes
// exist nowhere else" warning appears.
//
// Everything is text: FormData carries no other types.
const CAPTURE_TEXT = 'capture_mode is "recording" of "upload".';
const CLIENT_UPLOAD_ID_TEXT = 'client_upload_id is an id of 8 to 100 letters, digits, - or _.';
const UploadBody = bodyOf({
    capture_mode: choice(['recording', 'upload'], CAPTURE_TEXT).optional(),
    language: worded('language is een taalcode.').trim().min(1).optional(),
    title: worded('Een titel is tekst.').optional(),
    context_terms: worded('context_terms is tekst.').optional(),
    attendees: worded('attendees is tekst met namen.').optional(),
    // parseSpeakerCount then clamps it to 1..50; what the schema adds is that "two"
    // is no longer a silent Auto.
    num_speakers: z.coerce.number({ error: typeError({ invalid: 'num_speakers is een getal.' }) })
        .int('num_speakers is een heel getal.').optional(),
    provider: worded('provider is de naam van een transcriptiedienst.').trim().min(1).optional(),
    // Files the new note into a collaborative project (editor or owner there;
    // see projects/meetingFiling.js). Empty means none: a form field is always text.
    projectId: worded('projectId is the id of a project.').trim().max(200, 'projectId is the id of a project.').optional(),
    // The client's own id for this recording (the phone's outbox entry). A
    // retry of the same recording after a lost 202 answers with the note the
    // first attempt created, instead of making a second note and paying for a
    // second transcription.
    client_upload_id: worded(CLIENT_UPLOAD_ID_TEXT).trim()
        .regex(/^[A-Za-z0-9_-]{8,100}$/, CLIENT_UPLOAD_ID_TEXT).optional(),
});

// ── Upload & transcribe ──────────────────────────────────

// Uploads per user per minute, each a transcription (minutes of audio on a
// paid provider). TRANSCRIPTION_UPLOAD_RPM sets it (0 = no limit). Before the
// multipart parser, so a refused request never buffers its file.
const uploadLimiter = spendLimiter({ env: 'TRANSCRIPTION_UPLOAD_RPM', fallback: 20, name: 'transcription-upload' });

/**
 * The note an earlier attempt of the same upload created (same user, same
 * client_upload_id), or null.
 * @param {string | null} sourceUri
 * @param {string} userId
 */
async function earlierUpload(sourceUri, userId) {
    if (!sourceUri) return null;
    const earlier = await transcriptionStore.getTranscriptionBySourceUri(sourceUri);
    return earlier && earlier.user_id === userId ? earlier : null;
}

/**
 * Create the 'processing' note for the copies just made. The copies are
 * thrown away when no note will point at them: the INSERT failed (with no row
 * they could never be found, played or deleted again; the backfill keeps such
 * files on purpose), or a concurrent attempt with the same client_upload_id
 * won it (`dedup`).
 * @param {Parameters<typeof transcriptionStore.createTranscription>[0]} fields  the createTranscription row
 * @returns {Promise<{ id: string, dedup?: boolean }>}
 */
async function createProcessingNote(fields) {
    const copies = { audioPath: fields.audioPath || null, audioStorageKey: fields.audioStorageKey || null };
    let note;
    try {
        note = await transcriptionStore.createTranscription(fields);
    } catch (err) {
        await discardSavedAudio(copies);
        throw err;
    }
    if (note.dedup) await discardSavedAudio(copies);
    return note;
}

/**
 * A run that failed after the 202: flip the note to 'failed' with the reason
 * in `summary`; saved audio stays so it can be reprocessed. The reason is read
 * by everyone the note reaches, so it is the redacted one line
 * (noteText.failureSummary), never an upstream response body; the full error
 * is in the log. Before the note existed there is nothing to flip: the client
 * still waits, and gets a 500.
 * @param {string | null} transcriptionId
 * @param {string} userId
 * @param {unknown} err
 * @param {import('express').Response} res
 * @returns {Promise<InstanceType<typeof HttpError> | null>} the error to answer with, if any
 */
async function recordUploadFailure(transcriptionId, userId, err, res) {
    try {
        if (transcriptionId) {
            await transcriptionStore.updateTranscription(transcriptionId, userId, {
                status: 'failed',
                summary: failureSummary(err),
            });
        } else if (!res.headersSent) {
            // Failed before the processing note / 202 — surface synchronously.
            return new HttpError(500, 'transcription_failed', 'Transcription failed');
        }
    } catch (dbErr) {
        log.error('[Transcriptions] Failed to record transcription failure:', /** @type {Error} */ (dbErr).message);
    }
    return null;
}

router.post('/', requireAuth, uploadLimiter, upload.single('audio'), validate({ body: UploadBody }), async (req, res) => {
    const userId = sessionUser(req).id;
    const userOrgId = await resolveUserOrgFromReq(req);

    if (!req.file) {
        return res.status(400).json({ error: 'No audio file uploaded' });
    }

    // A project to file the note into is checked BEFORE anything is saved or
    // transcribed: a refusal here must cost nothing and leave nothing behind.
    const filing = await resolveProjectFiling(req, userId, userOrgId);
    if (filing.refusal) return res.status(filing.refusal.status).json(filing.refusal.body);
    const projectId = filing.projectId;

    const language = req.body.language || 'nl';
    const contextTerms = req.body.context_terms || '';
    // Who was in the room. This is the single strongest input to speaker
    // naming: it turns an open-ended "who are these 29 voice IDs?" — which text
    // alone cannot answer — into assignment onto a known, closed set.
    const attendees = toContextBias(req.body.attendees || '');
    // Optional per-meeting speaker-count hint (Auto when absent). Drives
    // pyannote's numSpeakers and Azure Whisper's diarization min/max.
    const numSpeakers = parseSpeakerCount(req.body.num_speakers);
    const title = req.body.title || req.file.originalname || 'Untitled';

    // Async pipeline bookkeeping — declared out here so the catch can reach them.
    // Once the 'processing' note is created and the 202 sent, transcriptionId is
    // set and all further outcomes are written to the note, not the HTTP response.
    let transcriptionId = null;
    // The heartbeat on a timer and the shutdown list, once the note exists.
    let stopTracking = () => {};
    const dropScratch = () => {
        try { if (req.file?.path && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path); } catch (_) { log.warn('temp upload could not be removed', _); }
    };
    // A retry of a recording this user already sent (see client_upload_id).
    const sourceUri = req.body.client_upload_id ? `upload://${userId}/${req.body.client_upload_id}` : null;
    /** @param {{ id: string }} note */
    const answerRepeat = (note) => res.status(202).json({ id: note.id, status: 'processing', title, fileName: /** @type {NonNullable<typeof req.file>} */ (req.file).originalname || 'audio.mp3', projectId, dedup: true }); // checked at the top

    try {
        // The transcription pipeline (transcribe → diarize → summarise) can take
        // many minutes on long recordings; keep the socket alive long enough to
        // send the initial 202, then the work continues in the background.
        const routeTimeout = envInt('TRANSCRIBE_ROUTE_TIMEOUT_MS', 1800000, { min: 0 });
        req.setTimeout(routeTimeout);
        res.setTimeout(routeTimeout);

        // NOT read into memory here. The cap is 500 MB and only ONE provider
        // (Voxtral) wants the bytes in hand — everything else takes a path.
        // Buffering up front meant a 500 MB upload cost 500 MB of heap for the
        // entire multi-minute pipeline, on every replica, whatever the engine.
        const fileName = req.file.originalname || 'audio.mp3';
        const uploadBytes = req.file.size || 0;

        const earlier = await earlierUpload(sourceUri, userId);
        if (earlier) {
            log.info(`[Transcriptions] Upload ${req.body.client_upload_id} was already accepted as ${earlier.id} — answering with that note`);
            dropScratch();
            return answerRepeat(earlier);
        }

        // Fetch the logged-in user's display name for speaker ID anchoring
        const userName = await lookupUserName(userId);

        const chosen = await resolveUploadProvider(req);
        if (chosen.refusal) return res.status(403).json(chosen.refusal);
        const provider = chosen.provider;

        log.info(`[Transcriptions] Transcribing "${log.nameForLog(fileName)}" (${(uploadBytes / (1024 * 1024)).toFixed(1)} MB) via ${provider} for user ${userId}`);

        // ── Go async: save the audio up front (so a crashed/timed-out job can
        // still be reprocessed), create a 'processing' note, and respond 202
        // immediately. The heavy pipeline below keeps running after the response
        // and writes its result to this note (or marks it 'failed' in the catch). ──
        const { savedAudioPath, audioStorageKey } = await persistUploadAudio(/** @type {{ path: string, originalname?: string }} */ (req.file), userId, fileName, userOrgId || null);

        // No note for the copies (failed INSERT, or a repeat that lost the race): they go.
        const processingNote = await createProcessingNote({
            userId, organizationId: userOrgId, title, fileName, language, status: 'processing',
            audioPath: savedAudioPath, audioStorageKey, provider, attendees, numSpeakers,
            // Both used to be 'upload'. The distinction matters only when the
            // audio is later missing: for a recording there is no original file
            // anywhere, so "upload it again" is not something the user can do.
            source: req.body.capture_mode || 'upload',
            projectId,
            ...(sourceUri ? { sourceUri } : {}),
        });
        if (processingNote.dedup) {
            dropScratch();
            return answerRepeat(processingNote);
        }
        transcriptionId = processingNote.id;
        stopTracking = trackProcessing(transcriptionId);
        // Members see the note appear (still processing) the moment it exists.
        if (projectId) await meetingFiling.announce(projectId, userId, transcriptionId);
        // What we just wrote. The AI title lands minutes later, and the note is
        // openable and renameable the whole time — so the final write must only
        // replace this exact placeholder, never a name the user typed meanwhile.
        const placeholderTitle = title;
        res.status(202).json({ id: transcriptionId, status: 'processing', title, fileName, projectId });

        const transcribed = await transcribeUpload({
            // multer's disk storage names the file.
            provider, filePath: /** @type {string} */ (req.file.path), fileName, language, contextTerms, numSpeakers, userOrgId, userId, attendees,
        });
        // Heartbeats between the phases: the stuck-note reaper measures silence,
        // not meeting length. Best-effort.
        await beatProcessing(transcriptionId);
        const analysis = await analyseUpload({
            req, transcriptionId, userId, userOrgId, userName, language, attendees, numSpeakers, title, transcribed,
        });
        await beatProcessing(transcriptionId);

        // Audio was persisted up front (savedAudioPath); clean up the temp upload.
        dropScratch();

        await finishUpload({
            transcriptionId, userId, userOrgId, transcribed, analysis, provider: transcribed.provider, placeholderTitle,
        });
    } catch (err) {
        log.error('[Transcriptions] Transcribe error:', /** @type {Error} */ (err).message);
        dropScratch();
        const failure = await recordUploadFailure(transcriptionId, userId, err, res);
        if (failure) throw failure;
    } finally {
        stopTracking();
    }
});

module.exports = router;
