/**
 * Following a Google Meet import after POST /from-gmeet answered 202
 * `{ jobId }`: the server downloads, transcribes and summarises in the
 * background, and the job row on GET /gmeet-imports carries the outcome. This
 * polls that row until it is done (the note), failed (with its stable
 * `errorCode`) or waiting for Google to finish the recording, then reports
 * which — once per follow. The web's useImportJobFollower and
 * utils/meetingImportJob do the same.
 */

import { useEffect, useRef, useState } from 'react';

import { useMeetImportJob } from './queries';
import { importErrorText } from '../model/importErrorText';
import type { MeetImportJob } from '../model/types';

/**
 * running  the server is importing (or about to), also while it retries: a
 *          `pending` row is still queued, its `errorCode` only counts attempts
 * waiting  Google has not finished the recording yet; the server keeps checking
 * done     the note exists (`transcriptionId`)
 * failed   `errorCode` says why
 */
export type MeetImportPhase = 'running' | 'waiting' | 'done' | 'failed';

/** `undefined` is "not read yet" (running), `null` is "the list no longer has the job" (failed). */
export function meetImportPhase(job: MeetImportJob | null | undefined): MeetImportPhase {
    if (job === undefined) return 'running';
    if (job === null) return 'failed';
    if (job.transcriptionId || job.status === 'ingested') return 'done';
    if (job.status === 'awaiting_artifacts') return 'waiting';
    if (job.status === 'pending') return 'running';
    return 'failed';
}

export { importErrorText };

/** A job still running after this long is reported as failed: nothing is going to finish it. */
export const MEET_IMPORT_GIVE_UP_MS = 2 * 60 * 60 * 1000;

export interface MeetImportOutcome {
    /** The job ended with a note (its id, when the row carries it). */
    onDone: (noteId: string | null) => void;
    /** Google is still preparing the recording; the server imports it by itself later. */
    onWaiting: () => void;
    /** The job failed; `code` is the job's errorCode, `timeout` or `failed`. */
    onFailed: (code: string) => void;
}

const stillRunning = (job: MeetImportJob | null | undefined) => meetImportPhase(job) === 'running';

/**
 * Follow one job at a time. `follow(eventId, jobId)` starts; `following` is
 * the event whose import is still running (its row stays busy), null once
 * it has an outcome.
 */
export function useMeetImportFollow(outcome: MeetImportOutcome, source: 'gmeet' | 'teams' = 'gmeet') {
    // Latest callbacks, so callers can pass inline functions.
    const latest = useRef(outcome);
    useEffect(() => {
        latest.current = outcome;
    });
    // `attempt` counts the follows: a re-import of a failed job gets the SAME
    // job id back (gmeet.js reuses the row) and must not settle on the old row.
    const attempts = useRef(0);
    const [watched, setWatched] = useState<{ eventId: string; jobId: string; attempt: number } | null>(null);
    const [timedOutFor, setTimedOutFor] = useState<number | null>(null);
    useEffect(() => {
        if (!watched) return undefined;
        const timer = setTimeout(() => setTimedOutFor(watched.attempt), MEET_IMPORT_GIVE_UP_MS);
        return () => clearTimeout(timer);
    }, [watched]);
    const timedOut = watched !== null && timedOutFor === watched.attempt;
    const job = useMeetImportJob(watched && !timedOut ? watched : null, stillRunning, source);
    let phase: MeetImportPhase | null = null;
    if (watched) phase = timedOut ? 'failed' : meetImportPhase(job.data);

    // The attempt whose outcome has been reported: each follow reports once.
    const reported = useRef(0);
    useEffect(() => {
        if (!watched || phase === null || phase === 'running' || reported.current === watched.attempt) return;
        reported.current = watched.attempt;
        if (phase === 'done') latest.current.onDone(job.data?.transcriptionId ?? null);
        else if (phase === 'waiting') latest.current.onWaiting();
        else latest.current.onFailed(timedOut ? 'timeout' : job.data?.errorCode || 'failed');
    }, [watched, phase, job.data, timedOut]);

    return {
        following: watched && phase === 'running' ? watched.eventId : null,
        follow: (eventId: string, jobId: string) => {
            attempts.current += 1;
            setWatched({ eventId, jobId, attempt: attempts.current });
        },
    };
}
