// @typecheck
/**
 * The content writes of the transcription store: the INSERT and the generic
 * UPDATE, both sealing content columns through transcriptCrypto.encryptRow,
 * and the claim/finish pair a (re)processing run writes through.
 *
 * stores/transcriptCrypto.js sits in the server's big import
 * cycle, so this module does not require it: the barrel
 * (stores/transcriptionStore.js) hands it in, and the cycle does not grow by
 * the files the store was split into.
 */

const crypto = require('crypto');
const { run, getOne, withTransaction } = require('../../db');
const { buildUpdate } = require('../lib/sqlBuilder');
// Request-scoped, via AsyncLocalStorage — so a store this deep does not need
// every caller to thread the client down to it. Returns 'unknown' outside a
// request, which is what a background ingest should record.
const { currentClient } = require('../../telemetry/requestClient');
const log = require('../../telemetry/log');
const { initDB } = require('./schema');
const { toArray } = require('./jsonArrays');
const { lockedConditionalWrites, needsLockedRead, writesArtifacts: touchesArtifacts } = require('./conditionalWrites');
const { stuckMinutesFromEnv } = require('./lifecycle');

/**
 * The generic UPDATE of a note, sealing content columns.
 * @param {Parameters<typeof createWrites>[0]} ctx
 */
function makeUpdateWrites({ transcriptCrypto }) {
    /**
     * The plain assignments of a note: one value in, one column out, one
     * parameter. A factory rather than a constant, because the content columns
     * go through the envelope and that key belongs to the row and its
     * organisation.
     */
    function plainColumns(id, cryptoCtx) {
        /**
         * Seal one content column's value on its way into `params`.
         * @param {string} column
         * @param {string} value
         */
        const seal = (column, value) => transcriptCrypto.encryptRow(id, { [column]: value }, cryptoCtx)[column];
        return {
            title: { col: 'title', transform: v => seal('title', v) },
            tags: { col: 'tags', transform: v => seal('tags', JSON.stringify(toArray(v))) },
            summary: { col: 'summary', transform: v => seal('summary', v) },
            // The stored preview is derived from this column and has to move with
            // it, or the list keeps showing the previous summary indefinitely.
            summarySnippet: { col: 'summary_snippet_enc', transform: v => transcriptCrypto.buildSummarySnippet(id, v || '', cryptoCtx) },
            speakers: { col: 'speakers', transform: v => seal('speakers', JSON.stringify(toArray(v))) },
            segments: { col: 'segments', transform: v => seal('segments', JSON.stringify(toArray(v))) },
            speakerCount: { col: 'speaker_count', transform: v => new Set((v || []).map(s => s.speaker || s.speakerId)).size },
            segmentCount: { col: 'segment_count', transform: v => (v || []).length },
            transcript: { col: 'transcript', transform: v => seal('transcript', v) },
            chapters: { col: 'chapters', transform: v => seal('chapters', JSON.stringify(toArray(v))) },
            attendees: { col: 'attendees', transform: v => seal('attendees', JSON.stringify(toArray(v))) },
            // Fields the async upload pipeline fills in when a 'processing' note completes.
            status: 'status',
            fullText: { col: 'full_text', transform: v => seal('full_text', v) },
            // The stored preview is derived from this column, so it has to move
            // with it. Leaving it behind would show the previous transcript's
            // opening lines against the new one, indefinitely.
            fullTextSnippet: { col: 'full_text_snippet_enc', transform: v => transcriptCrypto.buildSnippet(id, v || '', cryptoCtx) },
            audioPath: 'audio_path',
            // The durable object-storage key. It used to be writable ONLY by the INSERT,
            // so a note created while object storage happened to be unreachable carried
            // a NULL key forever — and on a deployment with no persistent volume (which
            // is ours) that made the recording permanently unrecoverable the moment the
            // pod holding the local copy went away.
            audioStorageKey: { col: 'audio_storage_key', transform: v => v || null },
            durationSeconds: 'duration_seconds',
            provider: 'provider',
            voiceprintMatches: { col: 'voiceprint_matches', transform: v => JSON.stringify(toArray(v)) },
            // The template stamp. Both columns are explicitly OVERWRITABLE with
            // null: whoever has the summary rewritten with a one-off prompt
            // should lose the old stamp, since it would then describe text that
            // template never made. Hence `|| null` instead of "only write when
            // there is a value".
            summaryTemplateId: { col: 'summary_template_id', transform: v => v || null },
            summaryTemplateVersion: { col: 'summary_template_version', transform: v => (Number.isInteger(v) ? v : null) },
        };
    }

    async function updateTranscription(id, userId, updates) {
        await initDB();
        // The org owns the key, and the caller does not pass it — so look it up
        // once, here, rather than threading it through every call site. A row that
        // no longer exists resolves to a plaintext context and the UPDATE below
        // matches nothing anyway.
        const owner = await getOne('SELECT organization_id FROM transcriptions WHERE id = $1', [id]);
        const cryptoCtx = await transcriptCrypto.resolveTranscriptCrypto(owner?.organization_id || null);
        // Two kinds of write sit in this one statement, and only one of them is
        // a plain assignment. Those go through the builder; the CONDITIONAL
        // writes further down — write-if-unchanged, write-if-empty, and the
        // merge window of the artifact columns — depend on the stored value,
        // which is sealed, so they are decided on the row read under a lock.
        //
        // This table says WHICH caller value feeds which column; three keys
        // feed more than one. `undefined` means "leave alone" everywhere, so a
        // field that was not sent simply drops out.
        const write = {
            title: updates.title,
            tags: updates.tags,
            summary: updates.summary,
            summarySnippet: updates.summary,
            speakers: updates.speakers,
            segments: updates.segments,
            speakerCount: updates.segments,
            segmentCount: updates.segments,
            transcript: updates.transcript,
            chapters: updates.chapters,
            attendees: updates.attendees,
            status: updates.status,
            fullText: updates.fullText,
            fullTextSnippet: updates.fullText,
            audioPath: updates.audioPath,
            audioStorageKey: updates.audioStorageKey,
            durationSeconds: updates.durationSeconds,
            provider: updates.provider,
            voiceprintMatches: updates.voiceprintMatches,
            summaryTemplateId: updates.summaryTemplateId,
            summaryTemplateVersion: updates.summaryTemplateVersion,
        };
        const built = buildUpdate({
            table: 'transcriptions',
            updates: write,
            columnMap: plainColumns(id, cryptoCtx),
        });

        const writesArtifacts = touchesArtifacts(updates);
        const locks = needsLockedRead(updates);
        if (!built && !locks && updates.audioStorageKeyIfMissing === undefined) return false;
        // One transaction: the conditional writes (the AI title while the placeholder is there, tags only into an
        // empty list, the merge window of the artifact columns) are decided on the row read FOR UPDATE
        // (./conditionalWrites.js), because those columns are sealed and SQL cannot look inside them.
        return withTransaction(async (/** @type {import('./conditionalWrites').TxClient} */ client) => {
            const locked = locks
                ? await lockedConditionalWrites(client, { id, userId, transcriptCrypto, cryptoCtx, updates })
                : null;
            if (locks && !locked) return false;
            const params = built ? [...built.params] : [];
            /** @type {string[]} */
            const setClauses = [];
            for (const [col, value] of locked ? locked.sets : []) {
                params.push(value);
                setClauses.push(`${col} = $${params.length}`);
            }
            // Repair variant: fill the key only while it is still missing. Two replicas
            // can both notice the same unstored file and race; whoever lands second must
            // not overwrite a key that is already good.
            if (updates.audioStorageKeyIfMissing !== undefined) {
                params.push(updates.audioStorageKeyIfMissing);
                setClauses.push(`audio_storage_key = CASE WHEN audio_storage_key IS NULL THEN $${params.length}::text ELSE audio_storage_key END`);
            }
            const setSql = (built ? `${built.sql}, ` : 'UPDATE transcriptions SET ')
                + [...setClauses, 'updated_at = NOW()'].join(', ');
            params.push(id, userId);
            const { rowCount } = await client.query(
                `${setSql} WHERE id = $${params.length - 1} AND user_id = $${params.length}`, params);
            if (!((rowCount ?? 0) > 0)) return false;
            if (!locked) return true;
            // What LANDED may differ from what the caller sent (a row created during the run stays), and the caller
            // must be able to answer the client with that: otherwise the row disappears from the screen while it
            // sits safely in the database. `tags` comes back whenever this write could have touched it: tagsIfEmpty
            // keeps tags someone set meanwhile, and the caller reports and announces the tags the note ACTUALLY
            // carries. The artifact keys stay absent when the write did not touch them, so
            // `stored.actionItems || fallback` holds.
            const { landed } = locked;
            const reportsTags = writesArtifacts || updates.tags !== undefined || updates.tagsIfEmpty !== undefined;
            // Only a conditional title: nothing landed to report beyond the write itself.
            if (!writesArtifacts && !reportsTags) return true;
            return {
                ok: true,
                ...(writesArtifacts ? { actionItems: landed.actionItems, decisions: landed.decisions, questions: landed.questions } : {}),
                ...(reportsTags ? { tags: landed.tags } : {}),
            };
        });
    }

    /**
     * The write of a (re)processing run that has finished: its content columns (`columns`, already sealed by the
     * caller, as stored) and the artifact columns through the same window as a regeneration, ONLY while the note is
     * still `processing` (the claim is the point of it). Tags fill an empty list only.
     * @param {string} id
     * @param {string} userId
     * @param {{ columns: Record<string, unknown>, actionItems: unknown, decisions: unknown, questions: unknown, tagsIfEmpty: unknown, artifactsSince?: unknown }} input
     * @returns {Promise<false | { tags: unknown[] }>}  false when the claim was lost
     */
    async function completeProcessing(id, userId, { columns, actionItems, decisions, questions, tagsIfEmpty, artifactsSince }) {
        await initDB();
        const owner = await getOne('SELECT organization_id FROM transcriptions WHERE id = $1', [id]);
        const cryptoCtx = await transcriptCrypto.resolveTranscriptCrypto(owner?.organization_id || null);
        return withTransaction(async (/** @type {import('./conditionalWrites').TxClient} */ client) => {
            const locked = await lockedConditionalWrites(client, {
                id, userId, onlyWhileProcessing: true, transcriptCrypto, cryptoCtx,
                updates: { actionItems, decisions, questions, tagsIfEmpty, artifactsSince },
            });
            if (!locked) return false;
            /** @type {unknown[]} */
            const params = [];
            const sets = [...Object.entries(columns), ...locked.sets].map(([col, value]) => {
                params.push(value);
                return `${col} = $${params.length}`;
            });
            params.push(id, userId);
            const { rowCount } = await client.query(
                `UPDATE transcriptions SET ${sets.join(', ')}, updated_at = NOW()
                  WHERE id = $${params.length - 1} AND user_id = $${params.length} AND status = 'processing'`, params);
            return (rowCount ?? 0) > 0 ? { tags: /** @type {unknown[]} */ (locked.landed.tags) } : false;
        });
    }

    return { updateTranscription, completeProcessing };
}

/**
 * The INSERT, and the claim/finish pair a (re)processing run writes through.
 * @param {Parameters<typeof createWrites>[0]} ctx
 * @param {ReturnType<typeof makeUpdateWrites>['updateTranscription']} updateTranscription  what finishProcessing writes through
 */
function makeCreateWrites({ transcriptCrypto }, updateTranscription) {
    // ── CRUD ─────────────────────────────────────────────────

    // NOTE: this destructure IS the write contract. A caller can pass anything, but
    // only the keys named here reach the INSERT — `sharedWith` was missing for a
    // long time, so Google Meet's "share the note with the attendees" feature
    // silently discarded its share list on every single import, with no error.
    // Adding a column means adding it in THREE places: here, the column list, and
    // the values array. A column holding CONTENT means a fourth: the list in
    // stores/transcriptCrypto.js, or it goes to disk in plaintext.
    /** @param {{ userId: string, [field: string]: any }} fields */
    async function createTranscription({ userId, organizationId, title, fileName, language, durationSeconds, speakerCount, segmentCount, fullText, transcript, segments, speakers, summary, status, audioPath, provider, actionItems, source, sourceUri, talkRoomToken, meetMeetingCode, attendees, chapters, numSpeakers, audioStorageKey, decisions, questions, tags, sharedWith, client, summaryTemplateId, summaryTemplateVersion, projectId }) {
        await initDB();
        const id = crypto.randomUUID();
        // Content columns are sealed here, before anything reaches the driver. The
        // counters and the preview are computed from the PLAINTEXT first — after
        // encryption there is nothing left to count or truncate.
        const ctx = await transcriptCrypto.resolveTranscriptCrypto(organizationId || null);
        const snippet = transcriptCrypto.buildSnippet(id, fullText || '', ctx);
        const summarySnippet = transcriptCrypto.buildSummarySnippet(id, summary || '', ctx);
        const sealed = transcriptCrypto.encryptRow(id, {
            full_text: fullText || '',
            transcript: transcript || '',
            summary: summary || '',
            segments: JSON.stringify(toArray(segments)),
            speakers: JSON.stringify(toArray(speakers)),
            attendees: JSON.stringify(toArray(attendees)),
            chapters: JSON.stringify(toArray(chapters)),
            title: String(title || fileName || 'Untitled'),
            tags: JSON.stringify(toArray(tags)),
            action_items: JSON.stringify(toArray(actionItems)),
            decisions: JSON.stringify(toArray(decisions)),
            questions: JSON.stringify(toArray(questions)),
        }, ctx);
        const counts = transcriptCrypto.actionCounts(toArray(actionItems));
        const { rowCount } = await run(
            `INSERT INTO transcriptions (id, user_id, organization_id, title, file_name, language, duration_seconds, speaker_count, segment_count, full_text, transcript, segments, speakers, summary, status, audio_path, provider, action_items, source, source_uri, talk_room_token, meet_meeting_code, attendees, chapters, num_speakers, audio_storage_key, decisions, questions, tags, shared_with, client, summary_template_id, summary_template_version, full_text_snippet_enc, summary_snippet_enc, project_id, action_items_total, action_items_open)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37, $38)
             ON CONFLICT (source_uri) WHERE source_uri IS NOT NULL DO NOTHING`,
            [id, userId, organizationId || null, sealed.title, fileName, language || 'nl', durationSeconds || 0, speakerCount || 0, segmentCount || 0, sealed.full_text, sealed.transcript, sealed.segments, sealed.speakers, sealed.summary, status || 'completed', audioPath || '', provider || 'voxtral', sealed.action_items, source || 'upload', sourceUri || null, talkRoomToken || null, meetMeetingCode || null, sealed.attendees, sealed.chapters, Number.isFinite(numSpeakers) && numSpeakers >= 1 ? Math.round(numSpeakers) : null, audioStorageKey || null, sealed.decisions, sealed.questions, sealed.tags, JSON.stringify(toArray(sharedWith)), client || currentClient(), summaryTemplateId || null, Number.isInteger(summaryTemplateVersion) ? summaryTemplateVersion : null, snippet, summarySnippet, projectId || null, counts.total, counts.open]
        );
        // Lost the race (same source_uri already ingested concurrently) — return the winner.
        if (rowCount === 0 && sourceUri) {
            const existing = await getOne('SELECT id, user_id, organization_id FROM transcriptions WHERE source_uri = $1', [sourceUri]);
            if (existing) {
                log.info(`[TranscriptionStore] Dedup hit for ${sourceUri} → existing ${existing.id}`);
                return { id: existing.id, userId: existing.user_id, organizationId: existing.organization_id || null, dedup: true };
            }
        }
        log.info(`[TranscriptionStore] Created transcription "${title}" (${status || 'completed'}) via ${provider || 'voxtral'} for user ${userId}`);
        return { id, userId, organizationId: organizationId || null, title, fileName, language, durationSeconds, speakerCount, segmentCount, status: status || 'completed', provider: provider || 'voxtral', source: source || 'upload', sourceUri: sourceUri || null, talkRoomToken: talkRoomToken || null, meetMeetingCode: meetMeetingCode || null, projectId: projectId || null, createdAt: new Date().toISOString() };
    }

    /**
     * Take exclusive ownership of a note for a (re)processing run.
     *
     * Reprocess used to read the status, then blind-write `processing`, so two
     * concurrent runs both believed they owned the note — a double-click on Retry
     * was enough. Whichever finished LAST won, and a loser that merely errored
     * (e.g. a 429 caused by the other run) wrote `status:'failed'` over the
     * winner's completed note, destroying the generated summary. Both runs were
     * billed in full.
     *
     * The claim is a single conditional UPDATE, so exactly one caller can win even
     * across replicas.
     *
     * A claim that has been silent longer than the reaper's threshold is taken
     * over: its run died with its pod (a live run beats every minute), and
     * without this Retry answered "already being processed" until the reaper
     * came round. The old run, should it wake, finds its claim gone at its
     * next heartbeat and writes nothing.
     *
     * @returns {Promise<boolean>} true when this caller now owns the run.
     */
    async function claimForProcessing(id, userId, { stuckMinutes = stuckMinutesFromEnv() } = {}) {
        await initDB();
        const { rowCount } = await run(
            `UPDATE transcriptions SET status = 'processing', updated_at = NOW()
              WHERE id = $1 AND user_id = $2
                AND (status IS DISTINCT FROM 'processing'
                     OR ($3::int > 0 AND updated_at < NOW() - ($3::int * INTERVAL '1 minute')))`,
            [id, userId, Math.max(0, Math.floor(Number(stuckMinutes) || 0))]
        );
        return rowCount > 0;
    }

    /**
     * Write the outcome of a run ONLY while this caller still owns it.
     *
     * Guards the mirror image of the race above: a slow failing run must not stamp
     * its error over a note that has since been completed (or re-claimed) by
     * someone else. `status` is part of the predicate, not just the payload.
     *
     * @returns {Promise<boolean>} false when the claim was lost and nothing was written.
     */
    async function finishProcessing(id, userId, updates) {
        await initDB();
        const owned = await getOne(
            `SELECT id FROM transcriptions WHERE id = $1 AND user_id = $2 AND status = 'processing'`,
            [id, userId]
        );
        if (!owned) return false;
        await updateTranscription(id, userId, updates);
        return true;
    }

    return { createTranscription, claimForProcessing, finishProcessing };
}

/**
 * @param {{ transcriptCrypto: any }} deps  the module stores/transcriptCrypto.js
 */
function createWrites(deps) {
    const { updateTranscription, completeProcessing } = makeUpdateWrites(deps);
    return { ...makeCreateWrites(deps, updateTranscription), updateTranscription, completeProcessing };
}

module.exports = { createWrites };

/**
 * @typedef {{
 *   title?: unknown, tags?: unknown, summary?: unknown, speakers?: unknown, segments?: unknown,
 *   transcript?: unknown, chapters?: unknown, attendees?: unknown, status?: unknown, fullText?: unknown,
 *   audioPath?: unknown, audioStorageKey?: unknown, durationSeconds?: unknown, provider?: unknown,
 *   voiceprintMatches?: unknown, summaryTemplateId?: unknown, summaryTemplateVersion?: unknown,
 *   titleIfUnchanged?: { title: unknown, expected: unknown }, actionItems?: unknown, decisions?: unknown,
 *   questions?: unknown, artifactsSince?: unknown, tagsIfEmpty?: unknown, audioStorageKeyIfMissing?: unknown,
 * }} TranscriptionUpdates
 */
