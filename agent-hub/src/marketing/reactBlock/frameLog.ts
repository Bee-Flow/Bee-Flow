/**
 * Where the console of a sealed React block goes, when anything listens.
 *
 * Nothing listens in a browser: there a block's frame keeps its console to itself. The headless
 * screenshot runtime (appRuntimeHeadless.tsx) sets a sink, and then each block's frame forwards
 * its console.error and console.warn lines (runtime/entry.ts, `log` option), the outer frame's
 * relay rebuilds and caps them (./sealedRelay.ts), and AppReactBlock hands them here with the
 * node they came from. The render service reads them back and shows them to the builder as
 * frame data, never as instructions (server appStudio/code/frameConsole.mts).
 */

export interface FrameLogEntry {
    /** The react_block node the line came from. */
    nodeId: string;
    level: 'error' | 'warn';
    text: string;
}

export type FrameLogSink = (entry: FrameLogEntry) => void;

let sink: FrameLogSink | null = null;

/** Set (or with null, clear) the one sink. */
export function setFrameLogSink(next: FrameLogSink | null): void {
    sink = next;
}

/** The sink, or null when nothing listens (every browser). */
export function frameLogSink(): FrameLogSink | null {
    return sink;
}

/** The most lines kept for one render, and the longest line. */
export const FRAME_LOG_MAX_LINES = 50;
const FRAME_LOG_MAX_TEXT = 500;
