import { reportCodeErrors, type CodeErrorEntry, type CodeErrorKind } from '@/components/admin/Studio/AppStudio/code/appCodeApi';

/**
 * Failures of code components on the app page, sent to the server's error counter (the signal of
 * the watch after going live, server/appStudio/code/errorCounter.mts) as classes only: the
 * component, the build it drew from and what went wrong, never a message or a value.
 *
 *   reportCodeError(appId, { component, buildId, kind })   queue one; sent in a batch after a pause
 *   kindOfReply(code)                                       the class of a refused call, or null
 *
 * A batch holds at most REPORT_MAX entries per app: the rest of a burst is dropped (a count, not a
 * log). Sending fails quietly; the page never waits on it. Only a live app reports (the editor's
 * frames answer nothing, so they have nothing to count).
 */

const REPORT_DELAY_MS = 5000;
export const REPORT_MAX = 20;

type Post = (appId: string, errors: CodeErrorEntry[]) => Promise<unknown>;
type Schedule = (fn: () => void, ms: number) => unknown;

export interface ErrorQueue {
    report: (appId: string, entry: CodeErrorEntry) => void;
    /** Send what waits now. */
    flush: () => void;
}

export function createErrorQueue(post: Post, { delayMs = REPORT_DELAY_MS, max = REPORT_MAX, schedule = setTimeout as Schedule } = {}): ErrorQueue {
    const pending = new Map<string, CodeErrorEntry[]>();
    let waiting = false;
    const flush = () => {
        waiting = false;
        const batches = [...pending];
        pending.clear();
        for (const [appId, errors] of batches) void Promise.resolve().then(() => post(appId, errors)).catch(() => undefined);
    };
    return {
        report(appId, entry) {
            const list = pending.get(appId) ?? [];
            if (list.length >= max) return;
            list.push(entry);
            pending.set(appId, list);
            if (!waiting) {
                waiting = true;
                schedule(flush, delayMs);
            }
        },
        flush,
    };
}

const shared = createErrorQueue((appId, errors) => reportCodeErrors(appId, errors));

export function reportCodeError(appId: string, entry: CodeErrorEntry): void {
    shared.report(appId, entry);
}

/**
 * The class of a call the broker refused: its limits by name, a failed or malformed call as
 * `call`. A measure or a capability this viewer may not use is their rights, not a failure: null.
 */
export function kindOfReply(code: string): CodeErrorKind | null {
    if (code === 'too_large' || code === 'rate' || code === 'busy') return code;
    if (code === 'denied' || code === 'unknown_measure') return null;
    return 'call';
}

/** The build a definition's pin names (`code.build`), or null. */
export function pinnedBuild(appCode: unknown): string | null {
    const build = appCode !== null && typeof appCode === 'object' ? (appCode as Record<string, unknown>).build : null;
    return typeof build === 'string' && build ? build : null;
}
