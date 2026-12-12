/**
 * The console of the React blocks' frames in a headless render (services/appStudioRender.js).
 *
 * Two sources, one list (`frameLog`), which the builder gets framed as app data
 * (appStudio/code/frameConsole.mts):
 *   - the relay: a sealed React block forwards what its own code writes with console.error and
 *     console.warn to the page, which collects it in `window.__bfFrameLog` (agent-hub
 *     marketing/reactBlock/frameLog.ts), with the node it came from;
 *   - the frames' own console, as Playwright sees it (a srcdoc document): the same lines again,
 *     and the lines the browser itself writes there, such as a request the frame's content
 *     policy refused ("Connecting to '…' violates the following Content Security Policy
 *     directive"), the most common mistake of code in a sealed frame. A custom_block frame has
 *     no relay, so this is all there is of it.
 * mergeFrameLog keeps every relayed line and adds each frame line the relay did not carry, so a
 * line arrives once, and only inside the frame: none of them is among the page's own console errors.
 */

import { createRequire } from 'node:module';

const { fallback } = createRequire(import.meta.url)('../utils/bestEffort.js') as { fallback: <T>(label: string, err: unknown, value?: T) => T };

export interface FrameLogEntry { nodeId?: string; level?: string; text?: string }

interface ConsoleMessageLike { location?: () => { url?: unknown } | null | undefined }
interface PageLike { evaluate: <T>(fn: () => T) => Promise<T> }

/** The longest line the relay keeps (agent-hub runtime/entry.ts MAX_LOG_TEXT). */
const RELAY_TEXT_MAX = 500;
/** The most frame lines the render keeps besides the relayed ones. */
export const FRAME_CONSOLE_KEEP = 50;

/** A console message that came from a srcdoc frame: a React block's frame, not the page. */
export function fromBlockFrame(message: ConsoleMessageLike): boolean {
    try {
        const where = typeof message.location === 'function' ? message.location() : null;
        return !!where && typeof where.url === 'string' && where.url.startsWith('about:srcdoc');
    } catch (err) {
        fallback('services/appStudioRenderFrameLog:fromBlockFrame', err);
        return false;
    }
}

/** A frame's console line as a frameLog entry ('warning' is 'warn'); no node: the frame does not say. */
export function frameConsoleEntry(type: string, text: string): FrameLogEntry {
    return { level: type === 'warning' ? 'warn' : 'error', text: String(text).slice(0, RELAY_TEXT_MAX) };
}

/**
 * The relayed lines, then each frame line the relay did not already carry (same level and
 * text, each relayed line accounting for one frame line), at most FRAME_CONSOLE_KEEP of those.
 */
export function mergeFrameLog(relayed: FrameLogEntry[], frameLines: FrameLogEntry[]): FrameLogEntry[] {
    const carried = new Map<string, number>();
    const keyOf = (e: FrameLogEntry) => `${e.level === 'warn' ? 'warn' : 'error'}\u0000${String(e.text ?? '').slice(0, RELAY_TEXT_MAX)}`;
    for (const e of relayed) carried.set(keyOf(e), (carried.get(keyOf(e)) || 0) + 1);
    const added: FrameLogEntry[] = [];
    for (const e of frameLines) {
        const key = keyOf(e);
        const left = carried.get(key) || 0;
        if (left > 0) { carried.set(key, left - 1); continue; }
        if (added.length < FRAME_CONSOLE_KEEP) added.push(e);
    }
    return [...relayed, ...added];
}

/**
 * The frames' console for one render: `take` keeps a console message when a frame wrote it
 * (and says so, so the page's own errors leave it out); `read` gives the merged frameLog.
 */
export function frameConsoleCollector(max = 200): {
    take: (type: string, message: ConsoleMessageLike & { text: () => string }) => boolean;
    read: (page: PageLike) => Promise<FrameLogEntry[]>;
} {
    const lines: FrameLogEntry[] = [];
    return {
        take(type, message) {
            if (!fromBlockFrame(message)) return false;
            if (lines.length < max) lines.push(frameConsoleEntry(type, message.text()));
            return true;
        },
        read: async (page) => mergeFrameLog(await readFrameLog(page), lines),
    };
}

/** What the page collected from the frames' consoles; [] when nothing did or the page is gone. */
export async function readFrameLog(page: PageLike): Promise<FrameLogEntry[]> {
    try {
        // Runs in the page, where globalThis is its window.
        const lines = await page.evaluate(() => {
            const log = (globalThis as { __bfFrameLog?: unknown }).__bfFrameLog;
            return Array.isArray(log) ? (log as FrameLogEntry[]) : [];
        });
        return Array.isArray(lines) ? lines : [];
    } catch (err) {
        fallback('services/appStudioRenderFrameLog:readFrameLog', err);
        return [];
    }
}
