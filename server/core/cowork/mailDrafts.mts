/**
 * The drafts mail runs leave in a mailbox, and what people did with them: still waiting in Drafts, sent as written,
 * sent after an edit, or gone (deleted, or sent in a way we cannot see).
 *
 * A run keeps a record of its draft (stores/coworkRunClose.mts `mail_draft_json`): the draft's id and link, whether it
 * hangs in the thread, the figures not found in the mail, and a fingerprint of its words (a hash and a word count).
 * Never the text, never an address. The status is asked of Microsoft Graph when someone opens the overview
 * (routes/coworkMailDraftRoutes.js), with the owner's own connection:
 *
 *   - the draft is still there and still a draft      -> 'waiting';
 *   - it is not: a message in Sent Items of the same conversation, sent after the run started, is the sent draft.
 *     Its own part (`uniqueBody`, without the quoted history) starts with the same words -> 'sent_unchanged', else
 *     'sent_edited'. A signature added below the text still reads as unchanged.
 *     A mail sent from a shared mailbox is by default kept in the SENDER's Sent Items, so for a shared mailbox both
 *     are looked at.
 *   - neither -> 'gone'.
 *
 * Graph documentation this follows: a sent draft leaves Drafts (its id no longer answers, 404); `uniqueBody` is "the
 * part of the body of the message that is unique to the current message"; Prefer: outlook.body-content-type="text"
 * asks for bodies as plain text.
 */

import { createHash } from 'node:crypto';

export type DraftStatus = 'waiting' | 'sent_unchanged' | 'sent_edited' | 'gone';
export type Fingerprint = { words: number; hash: string };

export type MailDraftRecord = {
    provider: 'gmail' | 'outlook';
    mailbox: string | null;
    draftId: string;
    webLink: string | null;
    inThread: boolean;
    unverified: string[];
    fingerprint: Fingerprint | null;
    status: DraftStatus;
    checkedAt: string | null;
};

type Outcome = { kind?: unknown; draftId?: unknown; webLink?: unknown; inThread?: unknown; unverified?: unknown; fingerprint?: unknown };

/** The words of a text, as the fingerprint counts them: lower case letters and digits, nothing else. */
export function wordsOf(text: string): string[] {
    return String(text || '').toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** A hash of the first `words` words (all of them when not given). */
export function fingerprintOf(text: string, words?: number): Fingerprint {
    const all = wordsOf(text);
    const take = words === undefined ? all : all.slice(0, words);
    return { words: take.length, hash: createHash('sha256').update(take.join(' ')).digest('hex').slice(0, 32) };
}

function isFingerprint(v: unknown): v is Fingerprint {
    const f = v as Fingerprint | null;
    return !!f && typeof f === 'object' && Number.isInteger(f.words) && typeof f.hash === 'string';
}

/** The record of the run's LAST saved draft (a run that saved two keeps the one it ended on). Null when it saved none. */
export function mailDraftRecord(provider: unknown, mailbox: string | null, outcomes: unknown): MailDraftRecord | null {
    if (provider !== 'gmail' && provider !== 'outlook') return null;
    const list = Array.isArray(outcomes) ? (outcomes as Outcome[]) : [];
    const last = [...list].reverse().find((o) => o && o.kind === 'draft_saved' && typeof o.draftId === 'string' && o.draftId);
    if (!last) return null;
    return {
        provider,
        mailbox,
        draftId: String(last.draftId),
        webLink: typeof last.webLink === 'string' ? last.webLink : null,
        inThread: last.inThread === true,
        unverified: Array.isArray(last.unverified) ? last.unverified.filter((x): x is string => typeof x === 'string').slice(0, 10) : [],
        fingerprint: isFingerprint(last.fingerprint) ? last.fingerprint : null,
        status: 'waiting',
        checkedAt: null,
    };
}

/** A stored record, or null when the column holds something else. */
export function parseMailDraft(raw: unknown): MailDraftRecord | null {
    if (typeof raw !== 'string' || !raw) return null;
    try {
        const r = JSON.parse(raw) as MailDraftRecord;
        return r && typeof r.draftId === 'string' && (r.provider === 'outlook' || r.provider === 'gmail') ? r : null;
    } catch {
        return null;
    }
}

export type GraphGet = (path: string, opts?: { headers?: Record<string, string> }) => Promise<Record<string, unknown>>;

const graphStatusOf = (err: unknown): number | undefined => (err as { graphStatus?: number; status?: number })?.graphStatus ?? (err as { status?: number })?.status;
const base = (mailbox: string | null) => (mailbox && mailbox !== 'me' ? `/users/${encodeURIComponent(mailbox)}` : '/me');
const odata = (v: string) => `'${v.replace(/'/g, "''")}'`;

/** Sent or edited: the sent message's own part starts with the draft's words. */
export function sentVerdict(sentText: string, fingerprint: Fingerprint | null): DraftStatus {
    if (!fingerprint) return 'sent_edited';
    return fingerprintOf(sentText, fingerprint.words).hash === fingerprint.hash ? 'sent_unchanged' : 'sent_edited';
}

/** Is the draft still in Drafts? False when Graph says it is not there (404). */
async function stillDraft(get: GraphGet, record: MailDraftRecord): Promise<boolean> {
    try {
        const draft = await get(`${base(record.mailbox)}/messages/${encodeURIComponent(record.draftId)}?$select=isDraft`);
        return !!draft && draft.isDraft === true;
    } catch (err) {
        if (graphStatusOf(err) !== 404) throw err;
        return false;
    }
}

/** The first message of the conversation in this Sent Items, sent at or after `after`; null when there is none. */
async function sentIn(get: GraphGet, at: string, threadId: string, after: number): Promise<Record<string, unknown> | null> {
    let list: Array<Record<string, unknown>> = [];
    try {
        const res = await get(
            `${at}/mailFolders('sentitems')/messages?$filter=conversationId eq ${encodeURIComponent(odata(threadId))}&$select=sentDateTime,uniqueBody&$top=10`,
            { headers: { Prefer: 'outlook.body-content-type="text"' } },
        );
        list = Array.isArray(res?.value) ? (res.value as Array<Record<string, unknown>>) : [];
    } catch (err) {
        if (graphStatusOf(err) !== 404 && graphStatusOf(err) !== 403) throw err;
    }
    const sentAt = (m: Record<string, unknown>) => Date.parse(String(m.sentDateTime ?? '')) || 0;
    return list.filter((m) => sentAt(m) >= after).sort((a, b) => sentAt(a) - sentAt(b))[0] ?? null;
}

/**
 * What became of an Outlook draft. `threadId` is the conversation the run answered, `since` when the run started.
 * Throws only when Graph refuses for another reason than "not there" (the caller keeps the old status).
 */
export async function outlookDraftStatus(get: GraphGet, record: MailDraftRecord, threadId: string | null, since: string): Promise<DraftStatus> {
    if (await stillDraft(get, record)) return 'waiting';
    if (!threadId) return 'gone';
    const after = Date.parse(since) || 0;
    const folders = record.mailbox && record.mailbox !== 'me' ? [base(record.mailbox), '/me'] : ['/me'];
    for (const at of folders) {
        const sent = await sentIn(get, at, threadId, after);
        if (!sent) continue;
        const body = (sent.uniqueBody as { content?: unknown } | undefined)?.content;
        return sentVerdict(typeof body === 'string' ? body : '', record.fingerprint);
    }
    return 'gone';
}

/** The pilot's counts over a list of records. */
export function draftTotals(records: Array<Pick<MailDraftRecord, 'status' | 'unverified'>>) {
    const totals = { drafts: records.length, waiting: 0, sentUnchanged: 0, sentEdited: 0, gone: 0, withFiguresToCheck: 0 };
    for (const r of records) {
        if (r.status === 'waiting') totals.waiting++;
        else if (r.status === 'sent_unchanged') totals.sentUnchanged++;
        else if (r.status === 'sent_edited') totals.sentEdited++;
        else totals.gone++;
        if (r.unverified.length) totals.withFiguresToCheck++;
    }
    return totals;
}
