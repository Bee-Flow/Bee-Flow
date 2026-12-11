/**
 * How many rows the conversion jobs of the encryption upgrade still have to go through, for the transition notices
 * (./cryptoTransition.mts) and an administrator's view. The counters of that module count events (a legacy read, an
 * unsealed request); this is a level: each job reports what it measured last, and that replaces what it said before.
 *
 *   private_messages   chat messages of a person that are not yet under the key their tier asks for: still in clear
 *                      (a member who belongs through a group only), under the key of the tier before a switch, or
 *                      under the key the server derived for Nextcloud embed sessions (stores/privateContentConversion.mts)
 *   automation_runs    automation run history (step input/output, full outputs) still in clear
 *                      (stores/automationStore/runSealConversion.mts)
 *   meeting_audio      meeting recordings whose copies are not yet known to be sealed
 *                      (core/meetingNotes/audioSealConversion.mts)
 *   transcript_fields  meeting notes whose title, tags, action items, decisions or questions are still in clear
 *                      (stores/transcription/fieldSealConversion.mts)
 *   cowork_runs        Cowork runs and tasks whose prompt, result, review or context is still in clear
 *                      (stores/cowork/coworkSealConversion.mts)
 *   storage_objects    stored files (app files, run files, form uploads, chat files, images) still in clear that
 *                      could not be sealed yet (stores/storage/objectSealConversion.mts)
 *
 * Stored as one config row per job, so replicas reporting different jobs never overwrite each other. Reporting never
 * throws: a conversion goes on whether its count was stored or not.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export const CONVERSION_JOBS = ['private_messages', 'automation_runs', 'meeting_audio', 'transcript_fields', 'cowork_runs', 'storage_objects'] as const;
export type ConversionJob = typeof CONVERSION_JOBS[number];

const KEY_PREFIX = 'crypto_conversion_remaining:';

interface ConfigPort {
    getConfigFresh: (key: string) => Promise<unknown>;
    setConfig: (key: string, value: unknown) => Promise<unknown>;
}
interface LogPort { warn: (...args: unknown[]) => void }

let overrides: { config?: ConfigPort; log?: LogPort } | null = null;
const config = (): ConfigPort => overrides?.config ?? (nodeRequire('../stores/configStore.js') as ConfigPort);
const log = (): LogPort => overrides?.log ?? (nodeRequire('../telemetry/log.js') as LogPort);

export interface RemainingEntry { remaining: number; at: string }
export type RemainingSnapshot = Record<ConversionJob, RemainingEntry | null>;

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** What `job` measured: `remaining` rows still to go. */
export async function reportRemaining(job: ConversionJob, remaining: number, now: Date = new Date()): Promise<void> {
    try {
        await config().setConfig(KEY_PREFIX + job, { remaining: count(remaining), at: now.toISOString() });
    } catch (err) {
        log().warn(`[ConversionProgress] the count of ${job} was not stored:`, (err as Error)?.message || err);
    }
}

/** What every job reported last; null for a job that never reported. `store`: where to read (the config store). */
export async function remainingRows(store: Pick<ConfigPort, 'getConfigFresh'> = config()): Promise<RemainingSnapshot> {
    const out = {} as RemainingSnapshot;
    for (const job of CONVERSION_JOBS) {
        out[job] = null;
        try {
            const stored = await store.getConfigFresh(KEY_PREFIX + job) as Partial<RemainingEntry> | null;
            if (stored && typeof stored === 'object' && typeof stored.at === 'string') out[job] = { remaining: count(stored.remaining), at: stored.at };
        } catch (err) {
            log().warn(`[ConversionProgress] the count of ${job} is unreadable:`, (err as Error)?.message || err);
        }
    }
    return out;
}

const JOB_WORDS: Record<ConversionJob, string> = {
    private_messages: 'chat messages still to be sealed under their owner\'s current key',
    automation_runs: 'automation run records still in clear',
    meeting_audio: 'meeting recordings not yet known to be sealed',
    transcript_fields: 'meeting notes with titles, tags or action items still in clear',
    cowork_runs: 'Cowork runs and tasks still in clear',
    storage_objects: 'stored files not yet sealed',
};

/** One sentence for a notice, or '' when nothing is left (or nothing was measured). */
export function remainingSentence(snapshot: RemainingSnapshot): string {
    const parts = CONVERSION_JOBS.filter((job) => (snapshot[job]?.remaining ?? 0) > 0).map((job) => `${snapshot[job]?.remaining} ${JOB_WORDS[job]}`);
    return parts.length ? `Still to convert: ${parts.join('; ')}.` : '';
}

export function __setForTests(next: { config?: ConfigPort; log?: LogPort } | null): void {
    overrides = next;
}
