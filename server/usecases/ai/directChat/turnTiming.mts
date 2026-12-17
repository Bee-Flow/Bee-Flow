/**
 * Where the time of a direct-chat turn goes, as one log line when the turn ends:
 *
 *   [DirectChat] timing firstText=3500ms total=4200ms rounds=2 roundMs=[900,1000] tools=[[agent_search:2100,read_url:300],[]]
 *
 *   firstText   from the start of the request to the first `content` event the person sees ("-" when none)
 *   rounds      the model calls of the turn, with the duration of each in roundMs
 *   tools       per round, the tools it asked for and how long each took
 *
 * The line holds tool names and numbers only: nothing the person or the model wrote. Measuring changes nothing
 * about a turn: a turn built without a timing runs the same and logs nothing.
 *
 *   createTurnTiming(startedAt)   the turn's record (routes/ai/directChat/turnState.js)
 *   timedSend(timing, send, response)   the turn's `send`, noting the first visible `content` event
 *   timedRound(timing, run)       one model call
 *   timedTool(timing, call)       one tool call of the round that just ended
 *   logTurnTiming(timing)         the line, at the end of the turn (routes/ai/directChat/streamTurn.js)
 */

import { createRequire } from 'node:module';
import { recordFirstText } from '../../../telemetry/capacity.mts';

const nodeRequire = createRequire(import.meta.url);

interface RoundTiming { ms: number; tools: Array<{ name: string; ms: number }> }
export interface TurnTiming {
    startedAt: number;
    firstTextAt: number | null;
    rounds: RoundTiming[];
    now: () => number;
}
type MaybeTiming = TurnTiming | null | undefined;

export function createTurnTiming(startedAt?: number, now: () => number = Date.now): TurnTiming {
    return { startedAt: typeof startedAt === 'number' ? startedAt : now(), firstTextAt: null, rounds: [], now };
}

export function timedSend<S extends (event: string, ...rest: never[]) => unknown>(
    timing: MaybeTiming, send: S, response?: { destroyed: boolean; writableEnded: boolean },
): S {
    if (!timing) return send;
    const noting = (event: string, ...rest: never[]): unknown => {
        const result = send(event, ...rest);
        if (event === 'content' && timing.firstTextAt === null && !response?.destroyed && !response?.writableEnded) {
            const text = (rest[0] as { text?: unknown } | undefined)?.text;
            if (typeof text === 'string' && text.trim()) {
                timing.firstTextAt = timing.now();
                recordFirstText(timing.firstTextAt - timing.startedAt);
            }
        }
        return result;
    };
    return noting as S;
}

export async function timedRound<T>(timing: MaybeTiming, run: () => Promise<T>): Promise<T> {
    if (!timing) return await run();
    const started = timing.now();
    try {
        return await run();
    } finally {
        timing.rounds.push({ ms: timing.now() - started, tools: [] });
    }
}

export async function timedTool<R extends { _toolName?: string }>(timing: MaybeTiming, call: Promise<R>): Promise<R> {
    if (!timing) return await call;
    const started = timing.now();
    // The tools belong to the round that asked for them, the last one that ended, in the order they were called.
    if (!timing.rounds.length) timing.rounds.push({ ms: 0, tools: [] });
    const tool = { name: '?', ms: 0 };
    timing.rounds[timing.rounds.length - 1]!.tools.push(tool);
    try {
        const result = await call;
        if (typeof result?._toolName === 'string' && result._toolName) tool.name = result._toolName;
        return result;
    } finally {
        tool.ms = timing.now() - started;
    }
}

export function timingLine(timing: MaybeTiming): string | null {
    if (!timing) return null;
    const firstText = timing.firstTextAt === null ? '-' : `${timing.firstTextAt - timing.startedAt}ms`;
    const tools = timing.rounds.map((round) => `[${round.tools.map((tool) => `${tool.name}:${tool.ms}`).join(',')}]`);
    return `[DirectChat] timing firstText=${firstText} total=${timing.now() - timing.startedAt}ms rounds=${timing.rounds.length} `
        + `roundMs=[${timing.rounds.map((round) => round.ms).join(',')}] tools=[${tools.join(',')}]`;
}

export function logTurnTiming(timing: MaybeTiming, write?: (line: string) => void): void {
    const line = timingLine(timing);
    if (!line) return;
    if (write) write(line);
    else (nodeRequire('../../../telemetry/log') as { info: (line: string) => void }).info(line);
}
