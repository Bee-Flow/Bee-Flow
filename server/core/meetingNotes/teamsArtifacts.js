// @typecheck strict
/**
 * Microsoft Teams artifact helpers — Graph onlineMeetings, recordings and
 * transcripts (delegated, as the meeting organizer).
 *
 * Resolves a calendar join URL → onlineMeeting → the recording (or transcript)
 * of one occurrence, and streams the recording MP4 to disk without buffering
 * it. The audio is then extracted with the same ffmpeg helper the Meet path
 * uses, so the video is never kept.
 *
 * Why the RECORDING is the primary artifact and the transcript only the
 * fallback: since mid-2026 Graph access to transcripts is off by default per
 * tenant (`EnableGraphTranscriptAccess`, with speaker attribution as a second
 * switch), while recordings are not behind that switch. Transcribing the
 * recording ourselves also keeps diarisation and speaker naming identical to
 * every other Meeting Notes source.
 *
 * All functions take a session-shaped `{ accessToken, refreshToken, save? }`
 * first (live Microsoft session or the shim from resolveMicrosoftSession).
 * Errors callers branch on carry a stable `.code`.
 */

const fs = require('fs');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const { parseTeamsVtt } = require('./teamsVtt');

const { lazyDeps } = require('./lazyDeps');
const { bestEffort, ignoreGone } = require('../../utils/bestEffort');
const { envInt } = require('../../utils/envNumber.mts');

/** Collaborators; tests swap them through init(). */
const { deps, init } = lazyDeps({
    graphRequest: () => require('../integrations/integrationClients').integrationClient('msGraph').graphRequest,
});

/**
 * ffmpeg audio extraction, shared with the Meet path (loaded on first use).
 * @param {string} videoPath
 * @param {string} audioPath
 */
function extractAudioTrack(videoPath, audioPath) {
    return require('./gmeetArtifacts').extractAudioTrack(videoPath, audioPath);
}

// Occurrence match window around the calendar slot, same reasoning as Meet:
// meetings start early and run long, and recurring meetings share ONE
// onlineMeeting, so every occurrence's recordings come back in one list.
const MATCH_PRE_MS = 15 * 60_000;
const MATCH_POST_MS = 6 * 3600_000;

// Teams recordings are video; cap the download well above any real meeting so
// a runaway stream cannot fill the disk.
const DEFAULT_MAX_VIDEO_BYTES = envInt('TEAMS_MAX_RECORDING_BYTES', 6 * 1024 * 1024 * 1024, { min: 1 });

// Opaque Graph ids (base64-ish). encodeURIComponent below keeps any `/` from
// becoming a path separator; this only refuses obvious garbage.
const MEETING_ID_RE = /^[A-Za-z0-9+/_=-]{1,1024}$/;

/**
 * @param {string} message
 * @param {string} code
 * @param {number | null} [status]
 */
function codedError(message, code, status = null) {
    const e = /** @type {Error & {code?: string, status?: number|null}} */ (new Error(message));
    e.code = code;
    if (status) e.status = status;
    return e;
}

/**
 * @param {string} value
 * @param {string} what
 */
function assertId(value, what) {
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- MEETING_ID_RE is a constant anchored class with a bounded {1,1024} repeat: linear
    if (typeof value !== 'string' || !MEETING_ID_RE.test(value)) {
        throw codedError(`Not a valid Teams ${what} id`, 'failed');
    }
    return encodeURIComponent(value);
}

// How deep readGraphError follows nested innerError objects.
const MAX_INNER_ERROR_DEPTH = 5;

// `/users/<object id>`: the only user path a session may carry besides `/me`.
const GRAPH_USER_PATH_RE = /^\/users\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The Graph user segment every Teams path starts with: `/me` for a delegated
 * session, or the `/users/<object id>` an application-token session names
 * (option B). Any other value is refused, so a session can never point a call
 * at an arbitrary Graph path.
 * @param {MsSession | null | undefined} session
 * @returns {string}
 */
function graphUserBase(session) {
    const userPath = session?.graphUserPath;
    if (userPath === undefined || userPath === null) return '/me';
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- GRAPH_USER_PATH_RE is a constant anchored pattern of fixed-length classes: linear
    if (typeof userPath === 'string' && GRAPH_USER_PATH_RE.test(userPath)) return userPath;
    throw codedError('Invalid Graph user path', 'failed');
}

/**
 * @typedef {{ code?: unknown, message?: unknown, innerError?: GraphErrorNode | null, innererror?: GraphErrorNode | null }} GraphErrorNode
 */

/**
 * The error codes and message of a failed Graph response. `codes` holds the
 * lower-cased `error.code` and every nested `innerError.code` /
 * `innererror.code` (Graph's guidance: loop through all nested codes, the
 * specific one is often inside); `message` is `error.message`, or the first
 * 300 characters of a body that is not JSON.
 * @param {Response} response
 * @returns {Promise<{ codes: string[], message: string }>}
 */
async function readGraphError(response) {
    const body = await response.text().catch(() => '');
    /** @type {{ error?: GraphErrorNode | null } | null} */
    let parsed;
    try {
        parsed = JSON.parse(body);
    } catch (_) {
        return { codes: [], message: body.slice(0, 300) };
    }
    const error = parsed?.error;
    /** @type {string[]} */
    const codes = [];
    /** @type {GraphErrorNode | null | undefined} */
    let node = error;
    for (let depth = 0; node && typeof node === 'object' && depth <= MAX_INNER_ERROR_DEPTH; depth++) {
        if (typeof node.code === 'string' && node.code) codes.push(node.code.toLowerCase());
        node = node.innerError || node.innererror || null;
    }
    return { codes, message: String(error?.message || '') };
}

/**
 * Map a failed Graph response onto a stable code (first match wins).
 *   403 + GraphAccessToTranscriptsDisabled → transcript_access_disabled
 *   403 + SpeakerAttributionNotAllowed     → speaker_attribution_disabled
 *   403 naming an application access policy → application_access_policy_missing
 *   403 mentioning scope / consent          → needs_teams_scopes
 *   403 otherwise                            → graph_forbidden
 *   404                                      → not_found
 *   429 / 503 / 504 (after msGraphClient's own retries) → graph_throttled
 *   anything else                            → failed
 * Every call here is for a meeting the calendar says the user organises, so a
 * plain 403 is a permission, licence or Teams policy, not "not the organiser".
 * @param {Response} response
 * @param {string} context
 */
async function classifyGraphFailure(response, context) {
    const { codes, message } = await readGraphError(response);
    const lowerMessage = message.toLowerCase();
    const text = `${codes.join(' ')} ${lowerMessage}`;
    if (response.status === 403) {
        if (text.includes('graphaccesstotranscriptsdisabled')) {
            return codedError('Your Teams admin has turned off API access to meeting transcripts', 'transcript_access_disabled', 403);
        }
        if (text.includes('speakerattributionnotallowed')) {
            return codedError('Your Teams admin does not allow speaker names in transcripts', 'speaker_attribution_disabled', 403);
        }
        if (lowerMessage.includes('application access policy')) {
            return codedError(`${context}: no Teams application access policy allows this app for this user`, 'application_access_policy_missing', 403);
        }
        // Scope or consent only: "permission" also appears in 403s that no
        // reconnect can fix (a file this account may not open), and labelling
        // those "reconnect to grant access" sent users round in circles.
        if (text.includes('scope') || text.includes('consent')) {
            return codedError(`${context}: Microsoft did not grant the Teams meeting permissions`, 'needs_teams_scopes', 403);
        }
        return codedError(`${context}: Microsoft refused access (a permission, licence or Teams policy blocks it)`, 'graph_forbidden', 403);
    }
    if (response.status === 404) return codedError(`${context}: not found`, 'not_found', 404);
    if (response.status === 429 || response.status === 503 || response.status === 504) {
        return codedError(`${context}: Microsoft Graph is throttling requests`, 'graph_throttled', 503);
    }
    return codedError(`${context}: Microsoft Graph returned ${response.status}${message ? ` (${message})` : ''}`, 'failed', 502);
}

/**
 * @param {string} path
 * @param {MsSession} session
 * @param {string} context
 * @param {{ method?: string, body?: string, headers?: Record<string, string> }} [options]
 * @returns {Promise<any>}
 */
async function graphJson(path, session, context, options = {}) {
    const response = await deps.graphRequest(path, session, {
        ...options,
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
    if (!response.ok) throw await classifyGraphFailure(response, context);
    if (response.status === 204) return {};
    return response.json();
}

/**
 * The onlineMeeting behind a calendar join URL, or null when this account
 * cannot see one (Graph returns an empty list for meetings the user does not
 * organize).
 * @param {MsSession} session
 * @param {string | null | undefined} joinUrl
 */
async function getOnlineMeetingByJoinUrl(session, joinUrl) {
    if (!joinUrl) return null;
    const filter = `JoinWebUrl eq '${String(joinUrl).replace(/'/g, "''")}'`;
    const data = await graphJson(`${graphUserBase(session)}/onlineMeetings?$filter=${encodeURIComponent(filter)}`, session, 'Looking up the Teams meeting');
    const meeting = (data?.value || [])[0] || null;
    return meeting && meeting.id ? meeting : null;
}

/**
 * @param {MsSession} session
 * @param {string} meetingId
 * @param {string} collection
 */
async function listCollection(session, meetingId, collection) {
    const id = assertId(meetingId, 'meeting');
    const items = [];
    let next = `${graphUserBase(session)}/onlineMeetings/${id}/${collection}`;
    for (let page = 0; next && page < 5; page++) {
        const data = await graphJson(next, session, `Listing Teams ${collection}`);
        items.push(...(data?.value || []));
        next = data?.['@odata.nextLink'] || null;
    }
    return items;
}

/**
 * All recordings of an onlineMeeting (every occurrence of a series).
 * @param {MsSession} session
 * @param {string} meetingId
 */
function listRecordings(session, meetingId) { return listCollection(session, meetingId, 'recordings'); }

/**
 * All transcripts of an onlineMeeting (every occurrence of a series).
 * @param {MsSession} session
 * @param {string} meetingId
 */
function listTranscripts(session, meetingId) { return listCollection(session, meetingId, 'transcripts'); }

/**
 * Pick the artifact (recording or transcript) that belongs to one calendar
 * occurrence: largest overlap with [meetingStart, meetingEnd], else the
 * nearest one inside the match window, else null. Pure.
 * @param {Array<{id?: string, createdDateTime?: string, endDateTime?: string}>} items
 * @param {{ meetingStart?: string|Date|null, meetingEnd?: string|Date|null }} slot
 */
function pickArtifactForSlot(items, { meetingStart, meetingEnd } = {}) {
    const list = Array.isArray(items) ? items : [];
    if (!meetingStart) return list.length === 1 ? list[0] : null;
    const startMs = new Date(meetingStart).getTime();
    const endMs = meetingEnd ? new Date(meetingEnd).getTime() : startMs;
    const windowStart = startMs - MATCH_PRE_MS;
    const windowEnd = endMs + MATCH_POST_MS;

    /** @type {{ id?: string; createdDateTime?: string; endDateTime?: string; } | null} */
    let best = null;
    let bestOverlap = -1;
    let bestDistance = Infinity;
    for (const item of list) {
        const itemStart = new Date(item?.createdDateTime || 0).getTime();
        const itemEnd = item?.endDateTime ? new Date(item.endDateTime).getTime() : itemStart;
        if (!Number.isFinite(itemStart) || itemStart > windowEnd || itemEnd < windowStart) continue;
        const overlap = Math.max(0, Math.min(itemEnd, endMs) - Math.max(itemStart, startMs));
        const distance = itemStart >= endMs ? itemStart - endMs : itemEnd <= startMs ? startMs - itemEnd : 0;
        if (overlap > bestOverlap || (overlap === bestOverlap && distance < bestDistance)) {
            best = item; bestOverlap = overlap; bestDistance = distance;
        }
    }
    return best;
}

/**
 * Every artifact that falls in one occurrence's window, in time order. A
 * recording stopped and restarted within one meeting gives one artifact per
 * part. Pure.
 * @param {Array<{id?: string, createdDateTime?: string, endDateTime?: string}>} items
 * @param {{ meetingStart?: string|Date|null, meetingEnd?: string|Date|null }} slot
 */
function artifactsForSlot(items, { meetingStart, meetingEnd } = {}) {
    const list = Array.isArray(items) ? items : [];
    if (!meetingStart) return list.length === 1 ? [list[0]] : [];
    const startMs = new Date(meetingStart).getTime();
    const endMs = meetingEnd ? new Date(meetingEnd).getTime() : startMs;
    const windowStart = startMs - MATCH_PRE_MS;
    const windowEnd = endMs + MATCH_POST_MS;
    return list
        .filter((item) => {
            const itemStart = new Date(item?.createdDateTime || 0).getTime();
            const itemEnd = item?.endDateTime ? new Date(item.endDateTime).getTime() : itemStart;
            return Number.isFinite(itemStart) && itemStart <= windowEnd && itemEnd >= windowStart;
        })
        .sort((a, b) => new Date(a?.createdDateTime || 0).getTime() - new Date(b?.createdDateTime || 0).getTime());
}

/**
 * Stream a recording MP4 to `destPath`. Refuses (code `recording_too_large`)
 * when Content-Length or the running byte count passes `maxBytes`.
 * @param {MsSession} session
 * @param {{ meetingId: string, recordingId: string, destPath: string, maxBytes?: number }} opts
 */
async function downloadRecordingToFile(session, { meetingId, recordingId, destPath, maxBytes = DEFAULT_MAX_VIDEO_BYTES }) {
    const path = `${graphUserBase(session)}/onlineMeetings/${assertId(meetingId, 'meeting')}/recordings/${assertId(recordingId, 'recording')}/content`;
    const response = await deps.graphRequest(path, session, {});
    if (!response.ok) throw await classifyGraphFailure(response, 'Downloading the Teams recording');
    const declared = Number(response.headers.get('content-length')) || 0;
    if (declared && declared > maxBytes) {
        await response.body?.cancel?.().catch((/** @type {unknown} */ e) => bestEffort('core/meetingNotes/teamsArtifacts:downloadRecordingToFile', e));
        throw codedError(`Recording is ${declared} bytes — exceeds the ${maxBytes} byte limit`, 'recording_too_large', 413);
    }
    if (!response.body) throw codedError('Microsoft Graph returned an empty recording', 'download_failed', 502);

    let seen = 0;
    const limiter = new Transform({
        transform(chunk, _enc, done) {
            seen += chunk.length;
            if (seen > maxBytes) done(codedError(`Recording exceeds the ${maxBytes} byte limit`, 'recording_too_large', 413));
            else done(null, chunk);
        },
    });
    try {
        await pipeline(Readable.fromWeb(/** @type {import('stream/web').ReadableStream} */ (response.body)), limiter, fs.createWriteStream(destPath));
    } catch (err) {
        try { fs.unlinkSync(destPath); } catch (_) { ignoreGone('meetingNotes/teamsArtifacts:unlinkPartial', _); }
        if (err?.code === 'recording_too_large') throw err;
        throw codedError(`Recording download failed: ${/** @type {Error} */ (err).message}`, 'download_failed', 502);
    }
    return { size: seen };
}
/**
 * Can the recording's content be read? Its first kilobyte, dropped at once (a 404 is `not_found`: often still processing).
 * @param {MsSession} session @param {{ meetingId: string, recordingId: string }} opts
 */
async function probeRecordingContent(session, { meetingId, recordingId }) {
    const path = `${graphUserBase(session)}/onlineMeetings/${assertId(meetingId, 'meeting')}/recordings/${assertId(recordingId, 'recording')}/content`;
    const response = await deps.graphRequest(path, session, { headers: { Range: 'bytes=0-1023' } });
    if (!response.ok) throw await classifyGraphFailure(response, 'Reading the Teams recording');
    await response.body?.cancel?.().catch((/** @type {unknown} */ e) => bestEffort('core/meetingNotes/teamsArtifacts:probeRecordingContent', e));
    return true;
}
/**
 * The transcript of one occurrence as WebVTT text (with `<v Name>` voice tags).
 * @param {MsSession} session
 * @param {{ meetingId: string, transcriptId: string }} opts
 */
async function fetchTranscriptVtt(session, { meetingId, transcriptId }) {
    const path = `${graphUserBase(session)}/onlineMeetings/${assertId(meetingId, 'meeting')}/transcripts/${assertId(transcriptId, 'transcript')}/content?$format=text/vtt`;
    const response = await deps.graphRequest(path, session, { headers: { Accept: 'text/vtt' } });
    if (!response.ok) throw await classifyGraphFailure(response, 'Downloading the Teams transcript');
    return response.text();
}

/**
 * Turn Teams' own "record automatically" on or off for a meeting the user
 * organizes (needs OnlineMeetings.ReadWrite). Never throws.
 * Reports when Graph refuses the change or leaves transcription disabled.
 * @param {MsSession} session
 * @param {{ joinUrl: string, enabled: boolean, useTeamsTranscript?: boolean }} opts
 */
async function setRecordAutomatically(session, { joinUrl, enabled, useTeamsTranscript = false }) {
    try {
        const meeting = await getOnlineMeetingByJoinUrl(session, joinUrl);
        if (!meeting) return { error: 'not_organizer' };
        const updated = await graphJson(`${graphUserBase(session)}/onlineMeetings/${assertId(meeting.id, 'meeting')}`, session, 'Updating the Teams meeting', {
            method: 'PATCH',
            body: JSON.stringify({ recordAutomatically: enabled, ...(enabled && useTeamsTranscript ? { allowTranscription: true } : {}) }),
        });
        if (typeof updated.recordAutomatically === 'boolean' && updated.recordAutomatically !== enabled) return { error: 'error' };
        if (enabled && useTeamsTranscript && updated.allowTranscription === false) return { error: 'transcription_disabled' };
        return { ok: true };
    } catch (err) {
        const code = err?.code;
        if (code === 'not_organizer' || code === 'needs_teams_scopes' || code === 'not_found') return { error: code };
        return { error: 'error' };
    }
}

module.exports = {
    init,
    probeRecordingContent,
    graphUserBase,
    getOnlineMeetingByJoinUrl,
    listRecordings,
    listTranscripts,
    pickArtifactForSlot,
    artifactsForSlot,
    downloadRecordingToFile,
    fetchTranscriptVtt,
    parseTeamsVtt,
    setRecordAutomatically,
    extractAudioTrack,
};

/** @typedef {import('../../integrations/msGraphClient').MsSession} MsSession */
