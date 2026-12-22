/** Private, claim-scoped mailbox positions. Only stored after a successful write. */
import type { SyncRun } from './connectorSync.js';

export type MailboxWindow = { since: string, until: string, pageToken: string | null, initial?: boolean, scope?: string | null };
export type ThreadPage = { threadId: string, key: string, token: string, restarted?: boolean };
export type MailboxProgress = {
    offset: number, startedAt: string, window?: MailboxWindow | null,
    threadPages?: ThreadPage[], candidateWatermark?: string | null,
};

export function resumableMailbox({ connector, sync }: SyncRun) {
    return connector.kind === 'mailbox' && [sync, ...(sync.children || [])]
        .every(table => table.mode === 'upsert' && table.keyField);
}

export function furthestWatermark(previous: string | null | undefined, current: string | null) {
    return previous && (!current || Date.parse(previous) > Date.parse(current)) ? previous : current;
}

type MailPageMeta = {
    mailboxWindow?: MailboxWindow, nextMailboxPage?: MailboxWindow | null,
    nextThreadPages?: ThreadPage[], nextThreadOffset?: number,
};

function nextThreadProgress(meta: MailPageMeta | undefined, sweep: MailboxProgress | null) {
    const offset = meta?.nextThreadOffset;
    return sweep && typeof offset === 'number' ? { ...sweep, offset } : null;
}

function pendingMailboxPage(meta: MailPageMeta | undefined, threadPages: ThreadPage[]) {
    const offset = meta?.nextThreadOffset;
    return meta?.mailboxWindow && (threadPages.length || (typeof offset === 'number' && offset > 0)
        ? meta.mailboxWindow : meta.nextMailboxPage);
}

function candidateForWindow(progress: MailboxProgress | null, window: MailboxWindow | undefined, current: string | null) {
    const oldCandidate = progress?.window?.scope === window?.scope ? progress?.candidateWatermark : null;
    return furthestWatermark(oldCandidate, current);
}

/** Commit a candidate high-water mark only when the entire window was written. */
export function finishMailboxPage(meta: MailPageMeta | undefined, progress: MailboxProgress | null,
    sweep: MailboxProgress | null, current: string | null, truncated: boolean) {
    const mailboxWindow = meta?.mailboxWindow;
    const threadPages = meta?.nextThreadPages || [];
    const offset = meta?.nextThreadOffset;
    const pending = pendingMailboxPage(meta, threadPages);
    const candidateWatermark = candidateForWindow(progress, mailboxWindow, current);
    const threadProgress = truncated ? null : mailboxWindow ? {
        startedAt: sweep?.startedAt || mailboxWindow.until,
        offset: typeof offset === 'number' ? offset : 0,
        window: pending || null, threadPages, candidateWatermark: pending ? candidateWatermark : null,
    } : nextThreadProgress(meta, sweep);
    return { pending, candidateWatermark, threadProgress };
}
