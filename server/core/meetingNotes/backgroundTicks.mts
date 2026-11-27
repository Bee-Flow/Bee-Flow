/**
 * Meeting notes' own background work, started from boot by name
 * (boot/startupJobs.js, gated on the `meetingNotes` module) instead of from
 * inside the Automations runner: an install with Meeting Notes but without
 * Automations used to get no automatic Teams, Google Meet or Talk import and
 * no reaper for stuck transcriptions, while every test stayed green.
 *
 *   processTalkAutoRecord     every minute   Nextcloud Talk auto-record
 *   processGmeetAutoImport    every 2 min    Google Meet discovery + ingest
 *   processTeamsAutoImport    every 2 min    Microsoft Teams discovery + ingest
 *   reapStuckTranscriptions   every 15 min   notes stuck in 'processing' fail
 *
 * The passes themselves (locks, discovery, ingest) are unchanged; each tick
 * re-reads the runtime module row (moduleGatedTick) so switching Meeting Notes
 * off in the Modules panel stops the work, and never runs on top of itself.
 * Requiring this module starts nothing.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log.js') as { info: (m: string) => void; error: (...a: unknown[]) => void };

type Pass = () => Promise<unknown>;
export type Tick = [name: string, pass: Pass, everyMs: number];
type Handle = ReturnType<typeof setInterval>;

const handles: Handle[] = [];

/** The passes, by name, with their period. Loaded when start() runs. */
function meetingTicks(): Tick[] {
    const passes = nodeRequire('../automationRunner/scheduler/passes.js') as { processTalkAutoRecord: Pass; processTeamsAutoImport: Pass };
    const { processGmeetAutoImport } = nodeRequire('../automationRunner/scheduler/gmeetImportTick.js') as { processGmeetAutoImport: Pass };
    const { reapStuckTranscriptions } = nodeRequire('../automationRunner/scheduler/reapers.js') as { reapStuckTranscriptions: Pass };
    return [
        ['processTalkAutoRecord', passes.processTalkAutoRecord, 60_000],
        ['processGmeetAutoImport', processGmeetAutoImport, 120_000],
        ['processTeamsAutoImport', passes.processTeamsAutoImport, 120_000],
        ['reapStuckTranscriptions', reapStuckTranscriptions, 15 * 60_000],
    ];
}

/**
 * One tick at a time: a pass that outlasts its period skips the next tick
 * (each pass re-reads its work from the database, so nothing is lost).
 */
function nonOverlapping(fn: Pass, name: string): Pass {
    let inFlight = false;
    return async function guardedTick() {
        if (inFlight) return undefined;
        inFlight = true;
        try {
            return await fn();
        } catch (err) {
            log.error(`[MeetingNotes] ${name} failed:`, (err as Error)?.message);
            return undefined;
        } finally {
            inFlight = false;
        }
    };
}

/**
 * Start the ticks once. Returns the names of the ticks started (empty when
 * already running). `ticks` and `every` are test seams.
 */
export function start({ ticks, every = setInterval }: { ticks?: Tick[]; every?: (fn: () => unknown, ms: number) => Handle } = {}): string[] {
    if (handles.length) return [];
    const { moduleGatedTick } = nodeRequire('../../modules/index.js') as { moduleGatedTick: (module: string, fn: Pass, name: string) => Pass };
    const list = ticks || meetingTicks();
    for (const [name, fn, ms] of list) {
        const handle = every(nonOverlapping(moduleGatedTick('meetingNotes', fn, name), name), ms);
        (handle as { unref?: () => void })?.unref?.();
        handles.push(handle);
    }
    log.info(`[MeetingNotes] background work started: ${list.map(([name]) => name).join(', ')}`);
    return list.map(([name]) => name);
}

/** Stop the ticks (shutdown, tests). */
export function stop(): void {
    for (const h of handles) clearInterval(h);
    handles.length = 0;
}
