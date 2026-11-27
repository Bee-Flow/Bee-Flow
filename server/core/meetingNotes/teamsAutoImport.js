// @typecheck
/**
 * Microsoft Teams auto-import engine — the Teams sibling of gmeetAutoImport.js.
 *
 * Two phases, both driven from one 120 s tick in
 * `automationRunner/scheduler/ticks.js` (processTeamsAutoImport):
 *
 *   Phase A — discover() (advisory-locked, metadata only): for every opted-in,
 *   entitled user with a Microsoft credential carrying the Teams scopes, list
 *   recently ENDED Teams meetings the user ORGANIZED and seed
 *   `teams_import_jobs` rows. Organizer only: Graph does not give recordings to
 *   attendees under delegated permissions.
 *
 *   Phase B — processDue() (outside the lock; claims are SKIP LOCKED): run each
 *   due job through `processJobInline`, which the manual `/from-teams` route
 *   shares: join URL → onlineMeeting → recording of this occurrence (or, when
 *   there is none, its transcript) → `ingestTeamsMeeting`.
 *
 * Stable failure codes (job `error_code` + API `code`): not_connected,
 * needs_teams_scopes, needs_reauth, not_organizer, no_recording,
 * recording_too_large, transcript_access_disabled, speaker_attribution_disabled,
 * graph_forbidden, meeting_not_available, application_access_policy_missing,
 * calendar_forbidden, failed. graph_throttled and graph_unavailable retry.
 *
 * A user discovery skips (not licensed, no usable stored connection, missing
 * scopes) is remembered per user in teamsImportSkipState.mts, so the setup
 * screens can say why nothing is imported; it is cleared once a session works.
 *
 * Token source: the user's own delegated grant with the Teams scopes first.
 * Without one, the organisation app token of option B (teamsAppImport/), only
 * for a user it covers, decided again at discovery and at every job claim.
 * It changes nothing about who is a candidate or which meetings are imported.
 */

const { lazyDeps } = require('./lazyDeps');

/**
 * Collaborators, loaded on first use; tests swap them through init(). Each
 * entry is the module or function the code below calls.
 */
const { deps: d, init } = lazyDeps({
    configStore: () => require('../../stores/configStore'),
    teamsImportStore: () => require('../../stores/teamsImportStore'),
    userStore: () => require('../../stores/userStore'),
    meetingPrefs: () => require('../../stores/meetingPrefsStore'),
    recordOptIn: () => require('../../stores/meetingPrefsOptIn'),
    automationAuth: () => require('../../auth/automationAuth'),
    credentialStore: () => require('../../stores/automationCredentialStore'),
    skipState: () => require('./teamsImportSkipState.mts'),
    resolveMicrosoftSession: () => require('../../auth/microsoftSessionHydration').resolveMicrosoftSession,
    hasCapability: () => require('../entitlements/entitlements').hasCapability,
    graphFetch: () => require('../integrations/integrationClients').integrationClient('msGraph').graphFetch,
    resolveTeamsNotesSettings: () => require('./teamsNotesSettings').resolveTeamsNotesSettings,
    hasTeamsScopes: () => require('./teamsNotesSettings').hasTeamsScopes,
    missingTeamsPermissions: () => require('./teamsNotesSettings').missingTeamsPermissions,
    hasTranscriptScope: () => require('./teamsNotesSettings').hasTranscriptScope,
    listRecentlyEndedTeamsMeetings: () => require('./teamsCalendar').listRecentlyEndedTeamsMeetings,
    getOnlineMeetingByJoinUrl: () => require('./teamsArtifacts').getOnlineMeetingByJoinUrl,
    listRecordings: () => require('./teamsArtifacts').listRecordings,
    listTranscripts: () => require('./teamsArtifacts').listTranscripts,
    pickArtifactForSlot: () => require('./teamsArtifacts').pickArtifactForSlot,
    artifactsForSlot: () => require('./teamsArtifacts').artifactsForSlot,
    /** chooseArtifact and transcriptUnusable: which artifact becomes the note */
    artifactChoice: () => require('./teamsArtifactChoice.mts'),
    graphUserBase: () => require('./teamsArtifacts').graphUserBase,
    ingestTeamsMeeting: () => require('./ingestTeamsRecording').ingestTeamsMeeting,
    appImport: () => require('./teamsAppImport/appToken.mts'),
});

const log = require('../../telemetry/log');
const kit = require('./importJobKit');
const { makeAutoImportQueue, requestedDuringRun } = require('./importJobPool.mts');
// Who an import runs for and with which session (delegated grant first, then option B).
const access = require('./teamsImportAccess.mts');
const { fallback: fallbackSwallowed } = require('../../utils/bestEffort');
const { envInt } = require('../../utils/envNumber.mts');

const { codedError, backoffMsFor, meetingEndMs } = kit;

// A Teams recording lands in OneDrive/SharePoint shortly after the meeting;
// nothing 48 h after the end means it was not recorded (the common case).
// Processing of long meetings can take a day, so 24 h froze jobs too early.
const NO_RECORDING_DEADLINE_MS = 48 * 3600_000;
const INGEST_LEASE_MINUTES = envInt('TEAMS_INGEST_LEASE_MINUTES', 120, { min: 1 });
const MAX_INGEST_ATTEMPTS = 3;
const MAX_USERS_PER_TICK = 100;
const USER_JITTER_MS = 250;

const TERMINAL_CODES = new Set([
    'not_organizer', 'no_recording', 'recording_too_large',
    'transcript_access_disabled', 'speaker_attribution_disabled', 'needs_teams_scopes',
    'empty_transcription',
    // A colleague's note for this recording that this user cannot read: no
    // retry changes that, and the 409's sentence (ask them to share it) is the
    // answer the user needs instead of "try again in a moment".
    'already_imported', 'provider_not_allowed',
    // Microsoft refused for a reason no retry changes (a permission, licence
    // or Teams policy), has no online meeting for the calendar entry, has no
    // application access policy for the app (option B), or refused the calendar.
    'graph_forbidden', 'meeting_not_available', 'application_access_policy_missing', 'calendar_forbidden',
]);
// Expected outcomes the poller does not log as failures (the members overview
// does not count them as failed imports either).
const QUIET_CODES = new Set(require('../../stores/teamsImportOutcomes.mts').TEAMS_EXPECTED_OUTCOME_CODES);

/**
 * Users with their own Teams settings, plus members of orgs that turned autoImport on,
 * plus users who explicitly marked a meeting "record" (that mark alone is enough).
 */
async function listCandidateUsers() {
    const users = new Set(await kit.listCandidateUsers({
        configStore: d.configStore,
        kind: 'teams_notes',
        resolveSettings: (args) => d.resolveTeamsNotesSettings(args),
        flag: 'autoImport',
        getUserStore: () => d.userStore,
    }));
    try {
        for (const id of await d.recordOptIn.listUsersWithRecordOptIn({ provider: 'teams' })) users.add(id);
    } catch (err) {
        log.warn(`[TeamsAutoImport] record opt-in lookup failed: ${/** @type {Error} */ (err).message}`);
    }
    return Array.from(users);
}

/**
 * @param {string} userId
 */
async function discoverUser(userId) {
    let user = null;
    try { user = await d.userStore.getUser(userId); } catch (err) {
        fallbackSwallowed('core/meetingNotes/teamsAutoImport:discoverUser', err); // [TeamsAutoImport] user lookup failed for :
    }
    // A deleted or deactivated user keeps stale settings and marks; skip them.
    if (!user || (user.status ?? 'active') !== 'active') return;
    const orgId = user.organizationId || null;
    const settings = await d.resolveTeamsNotesSettings({ orgId, userId });
    const meetingPrefs = d.meetingPrefs;
    const prefs = await meetingPrefs.loadMeetingPrefs({ provider: 'teams', userId, orgId });
    // With autoImport off only a live, explicit "record" mark imports a meeting
    // (it overrides an org-level off). Without one, stop before anything that
    // refreshes tokens or calls Graph. A stored skip says nothing about a user
    // who is not a candidate: drop it (a cached read, and a delete only when
    // one is stored). The setup screens apply the same rule to users the
    // poller does not visit at all (teamsSetup/autoImportCandidate.mts).
    if (!settings.autoImport && !d.recordOptIn.hasLiveRecordOptIn(prefs.rows)) {
        await d.skipState.clearSkip(userId);
        return;
    }

    const session = await access.discoverySession(d, userId, orgId);
    if (!session) return;

    const ended = await d.listRecentlyEndedTeamsMeetings({ session, lookbackHours: settings.lookbackHours });
    for (const m of ended) {
        if (!m.organizerSelf) continue;
        const decision = prefs.decide({
            ids: meetingPrefs.teamsIds({ eventId: m.eventId, seriesMasterId: m.seriesMasterId }),
            participantCount: meetingPrefs.participantCountOf(m),
            fallback: !!settings.autoImport,
        });
        if (!decision.record) continue;
        await d.teamsImportStore.seedJob({
            userId,
            orgId,
            calendarEventId: m.eventId,
            seriesMasterId: m.seriesMasterId,
            joinUrl: m.joinUrl,
            title: m.title,
            meetingStart: m.start,
            meetingEnd: m.end,
        });
    }
}

/** Phase A: seed jobs from candidates' calendars (caller holds the advisory lock). */
const discover = kit.makeDiscovery({
    label: 'TeamsAutoImport',
    maxUsersPerTick: MAX_USERS_PER_TICK,
    jitterMs: USER_JITTER_MS,
    listCandidateUsers,
    discoverUser,
});

/**
 * Attendees of the job's calendar event (speaker roster + sharing), plus the
 * Teams meeting's own participants with their Entra object id, so a colleague
 * invited under an alias is still matched (core/meetingNotes/attendeeAccess.mts).
 * [] on failure. Rooms and other resources are no participants, and an invitee
 * who DECLINED was not there: neither gets the note shared nor becomes a
 * speaker candidate.
 * @param {any} session
 * @param {any} job
 * @param {string | null} [meetingId]
 */
async function fetchEventAttendees(session, job, meetingId = null) {
    /** @type {{ email: string | null, displayName: string | null, objectId?: string | null }[]} */
    let invited = [];
    try {
        const event = await d.graphFetch(`${d.graphUserBase(session)}/events/${encodeURIComponent(job.calendarEventId)}?$select=attendees`, session);
        invited = (event?.attendees || [])
            .filter(a => String(a?.type || '').toLowerCase() !== 'resource'
                && String(a?.status?.response || '').toLowerCase() !== 'declined')
            .map(a => ({
                email: a.emailAddress?.address || null,
                displayName: a.emailAddress?.name || null,
            }));
    } catch (err) {
        log.warn(`[TeamsAutoImport] attendee lookup failed for job ${job.id}: ${/** @type {Error} */ (err).message}`);
    }
    if (!meetingId) return invited;
    try {
        const meeting = await d.graphFetch(`${d.graphUserBase(session)}/onlineMeetings/${encodeURIComponent(meetingId)}?$select=participants`, session);
        return [...invited, ...require('./attendeeAccess.mts').participantsOf(meeting)];
    } catch (err) {
        log.warn(`[TeamsAutoImport] participant lookup failed for job ${job.id}: ${/** @type {Error} */ (err).message}`);
        return invited;
    }
}

/**
 * The artifact to ingest for this occurrence, by the chosen text source
 * (teamsArtifactChoice.mts): the recording or the Teams transcript, with the
 * other one as the way back; null when there is none yet.
 * @param {unknown} session
 * @param {string} meetingId
 * @param {{ meetingStart?: string | Date | null, meetingEnd?: string | Date | null }} job
 * @param {{ transcriptAllowed: boolean, source?: 'recording' | 'transcript', wait?: boolean }} opts
 * @returns {Promise<import('./teamsArtifactChoice.mts').ChosenArtifact | null>}
 */
function findArtifact(session, meetingId, job, { transcriptAllowed, source = 'recording', wait = true }) {
    return d.artifactChoice.chooseArtifact(d, {
        session, meetingId, source, transcriptAllowed, wait,
        slot: { meetingStart: job.meetingStart, meetingEnd: job.meetingEnd },
    });
}

// Always throws: classified codes freeze the job; anything else retries up to
// MAX_INGEST_ATTEMPTS, then freezes as 'failed'. A run the user is watching
// (`manual`) is not retried behind their back: its failure is final and keeps
// its own code, so the screen and the job agree. A transcription that timed
// out keeps `timeout` on the last attempt too: "took too long" is what the
// user who opens the meeting later has to read, not "failed".
async function failIngest(job, err, { manual = false } = {}) {
    return kit.failIngest({
        store: d.teamsImportStore, job, err,
        terminalCodes: TERMINAL_CODES,
        maxAttempts: manual ? 1 : MAX_INGEST_ATTEMPTS,
        keepCode: manual || err?.code === 'timeout',
        fallbackMessage: 'Teams import failed',
    });
}

/**
 * Shared per-job pipeline (poller + manual route). Returns
 *   { transcription }          note created (or already there)
 *   { pending: true, status }  no artifact yet; the job stays claimable
 * and throws an Error with a stable `.code` for classified failures, after
 * recording the outcome on the job row.
 * `manual`: the run a user started and is watching (the /from-teams route).
 * @param {{ job: any, session: any, settings?: any, language?: string|null, contextTerms?: string, transcriptAllowed?: boolean, accessCtx?: any, manual?: boolean }} args
 */
async function processJobInline({ job, session, settings = null, language = null, contextTerms = '', transcriptAllowed = true, accessCtx = undefined, manual = false }) {
    const effective = settings || await d.resolveTeamsNotesSettings({ orgId: job.orgId, userId: job.userId });

    let meetingId = job.onlineMeetingId;
    /** @type {import('./teamsArtifactChoice.mts').ChosenArtifact | null} */
    let artifact;
    try {
        if (!meetingId) {
            const meeting = await d.getOnlineMeetingByJoinUrl(session, job.joinUrl);
            // The calendar says this user organises it, so an empty lookup is
            // a meeting Graph does not have (expired, or not created as a
            // Teams meeting from the calendar), not "not the organiser".
            if (!meeting) throw codedError('Microsoft has no online meeting for this calendar entry', 'meeting_not_available');
            meetingId = meeting.id;
            await d.teamsImportStore.updateJob(job.id, { onlineMeetingId: meetingId });
        }
        artifact = await findArtifact(session, meetingId, job, { transcriptAllowed, source: effective.source, wait: !manual });
    } catch (err) {
        // The Graph client signals a session it could not use (no token, a
        // refresh Microsoft refused) with a bare NOT_CONNECTED: that is a
        // reconnect, not a retry.
        if (!err?.code && /** @type {Error} */ (err)?.message === 'NOT_CONNECTED') {
            await d.teamsImportStore.parkNeedsReauth(job.id);
            throw codedError('Reconnect your Microsoft account to import this meeting', 'needs_reauth');
        }
        // Classified codes freeze; anything else (a 404 on a cached meeting,
        // a lasting 5xx) retries with backoff until the same 48 h deadline as
        // a missing recording, then freezes as 'failed' with the last error.
        return kit.failLookup({
            store: d.teamsImportStore, job, err,
            terminalCodes: TERMINAL_CODES,
            deadlineMs: NO_RECORDING_DEADLINE_MS,
            fallbackMessage: 'Teams lookup failed',
        });
    }

    if (!artifact) {
        if (Date.now() > meetingEndMs(job) + NO_RECORDING_DEADLINE_MS) {
            await d.teamsImportStore.failJob(job.id, {
                errorCode: 'no_recording', terminal: true,
                lastError: 'No recording or transcript was made for this meeting',
            });
            throw codedError('This meeting has no recording or transcript', 'no_recording');
        }
        await d.teamsImportStore.failJob(job.id, {
            terminal: false, status: 'awaiting_artifacts', backoffMs: backoffMsFor(job.attempts),
        });
        return { pending: true, status: 'awaiting_artifacts' };
    }

    const attendees = await fetchEventAttendees(session, job, meetingId);
    const found = artifact;
    /** @param {import('./teamsArtifactChoice.mts').ChosenArtifact} chosen */
    const ingest = (chosen) => d.ingestTeamsMeeting({
        userId: job.userId,
        session,
        orgId: job.orgId,
        meetingId,
        artifact: chosen,
        title: job.title,
        meetingStart: job.meetingStart,
        language: language || job.requestedLanguage || effective.language,
        contextTerms: contextTerms || job.contextTerms || '',
        attendees,
        accessCtx,
    });
    // A Teams transcript that cannot be used (access or speaker names switched
    // off in the tenant, or no speech in it) is answered with the recording
    // when the meeting has one: the note comes, from the other source.
    const ingestWithWayBack = async () => {
        try {
            return await ingest(found);
        } catch (err) {
            if (found.kind !== 'transcript' || !d.artifactChoice.transcriptUnusable(err)) throw err;
            const recording = await findArtifact(session, meetingId, job, { transcriptAllowed: false, source: 'recording' });
            if (!recording) throw err;
            log.warn(`[TeamsAutoImport] job ${job.id}: the Teams transcript cannot be used (${err.code}), using the recording`);
            return ingest(recording);
        }
    };

    let saved;
    try {
        // The ingest outlives the 10-minute claim lease by far; the lease is
        // extended and kept renewed for as long as it runs, so no tick on
        // another replica starts the same meeting again mid-ingest.
        saved = await kit.withLeaseHeartbeat({
            store: d.teamsImportStore, jobId: job.id, leaseMinutes: INGEST_LEASE_MINUTES, label: 'TeamsAutoImport',
            work: ingestWithWayBack,
        });
    } catch (err) {
        // Microsoft lists a recording before its content can be downloaded:
        // a 404 on the content shortly after the meeting is a recording still
        // being processed. Wait for it like a missing recording (also for a
        // run the user started), up to the same deadline, instead of failing.
        if (err?.code === 'not_found' && Date.now() <= meetingEndMs(job) + NO_RECORDING_DEADLINE_MS) {
            await d.teamsImportStore.failJob(job.id, {
                terminal: false, status: 'awaiting_artifacts', backoffMs: backoffMsFor(job.attempts),
                lastError: 'Microsoft is still processing the recording',
            });
            return { pending: true, status: 'awaiting_artifacts' };
        }
        return failIngest(job, err, { manual: manual || await requestedDuringRun(d.teamsImportStore, job) });
    }
    await d.teamsImportStore.completeJob(job.id, saved.id);
    return { transcription: saved };
}

async function processClaimedJob(job) {
    // The owner is checked again at claim time (teamsImportAccess.mts ownerBarredReason).
    const barred = await access.ownerBarredReason(d, job);
    if (barred) {
        await d.teamsImportStore.updateJob(job.id, { status: 'skipped', lastError: `Skipped: ${barred}` });
        return;
    }
    // Re-read the settings and the explicit per-meeting choice: an opt-out
    // made after seeding must still win.
    const settings = await d.resolveTeamsNotesSettings({ orgId: job.orgId, userId: job.userId });
    const meetingPrefs = d.meetingPrefs;
    const prefs = await meetingPrefs.loadMeetingPrefs({ provider: 'teams', userId: job.userId, orgId: job.orgId });
    const opinion = prefs.opinionFor(
        meetingPrefs.teamsIds({ eventId: job.calendarEventId, seriesMasterId: job.seriesMasterId }),
    );
    // An explicit opt-out always wins; with autoImport off an explicit opt-in
    // is required — and a meeting the user asked to import BY HAND is one
    // (`requestedByUser`): the poller finishing a manual import that had to
    // wait for Teams must not skip it because auto-import is off.
    if (opinion === false || (!settings.autoImport && opinion !== true && !job.requestedByUser)) {
        await d.teamsImportStore.updateJob(job.id, { status: 'skipped' });
        return;
    }

    const claimed = await access.claimSession(d, job);
    if (!claimed) {
        await d.teamsImportStore.parkNeedsReauth(job.id);
        return;
    }
    await processJobInline({ job, session: claimed.session, settings, transcriptAllowed: claimed.transcriptAllowed });
}

/** Phase B: start the due jobs, up to the limit at once (every pod may run this; importJobPool.mts). */
const { processDue } = makeAutoImportQueue({
    store: () => d.teamsImportStore, label: 'TeamsAutoImport', describe: (job) => String(job.id), processClaimedJob, quietCodes: QUIET_CODES,
});

module.exports = { init, discover, processDue, processJobInline, findArtifact, NO_RECORDING_DEADLINE_MS };

/**
 * @typedef {NonNullable<Awaited<ReturnType<typeof import('../../stores/teamsImportStore').getJob>>>} TeamsImportJob
 * @typedef {Awaited<ReturnType<typeof import('../../auth/microsoftSessionHydration').resolveMicrosoftSession>>} MicrosoftSession
 */

