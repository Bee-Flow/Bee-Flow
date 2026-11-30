/**
 * Reading the mail that started a run (./mailTriggerRun.mts): the message itself, with the two headers that mark an
 * automatic mail, and the earlier messages of its conversation, each its own part (no quoted history), so an answer
 * fits what was said before. Through the shared read layer (services/email/fetch.js) with the owner's own connection.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../telemetry/log.js') as { warn: (...a: unknown[]) => void };

type Row = Record<string, unknown>;

/** Where fetchProviderMessage puts the automatic-mail headers on the fetched row. */
export const AUTO_HEADERS = '_autoHeaders';
export type AutoHeaders = { autoSubmitted: string; precedence: string };

const MAX_HEADER_CHARS = 500;
/** Messages of a conversation read, and the earlier ones the prompt shows (each, and all together). */
const MAX_THREAD_READ = 30;
const MAX_EARLIER = 5;
const MAX_EARLIER_ONE = 2000;
const MAX_EARLIER_CHARS = 6000;

export const clip = (v: unknown, max: number): string => String(v ?? '').replace(/\r/g, '').slice(0, max);

/** A readable text from an HTML body, for Outlook mails that only have one. */
export function htmlToText(html: string): string {
    return html
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6])>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
        .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
}

type Tokens = { accessToken: unknown; refreshToken: unknown; scope: unknown };
type HeaderList = Array<{ name?: string | null; value?: string | null }> | null | undefined;

const headerIn = (headers: HeaderList, name: string): string =>
    String((headers || []).find((h) => String(h?.name || '').toLowerCase() === name)?.value || '');

/** The two headers that mark an automatic mail, read straight from the provider (the read layer does not keep them). */
async function automaticHeaders(provider: 'gmail' | 'outlook', tokens: Tokens, messageId: string, shared: string | null): Promise<AutoHeaders> {
    const clients = nodeRequire('../../utils/emailProviderClients.js') as {
        gmailClientFromTokens: (t: Tokens, r: () => void) => Promise<{ users: { messages: { get: (p: Row) => Promise<{ data?: { payload?: { headers?: HeaderList } } }> } } }>;
        graphFetchFromTokens: (t: Tokens, r: () => void, path: string) => Promise<{ internetMessageHeaders?: HeaderList }>;
    };
    let headers: HeaderList = [];
    if (provider === 'gmail') {
        const gmail = await clients.gmailClientFromTokens(tokens, () => undefined);
        const res = await gmail.users.messages.get({ userId: 'me', id: messageId, format: 'metadata', metadataHeaders: ['Auto-Submitted', 'Precedence'] });
        headers = res.data?.payload?.headers;
    } else {
        const base = shared ? `/users/${encodeURIComponent(shared)}` : '/me';
        headers = (await clients.graphFetchFromTokens(tokens, () => undefined, `${base}/messages/${encodeURIComponent(messageId)}?$select=internetMessageHeaders`)).internetMessageHeaders;
    }
    return { autoSubmitted: headerIn(headers, 'auto-submitted'), precedence: headerIn(headers, 'precedence') };
}

type Provider = 'gmail' | 'outlook';

/** The shared read layer (services/email/fetch.js). */
const emailFetch = () => nodeRequire('../../services/email/fetch.js') as {
    getMessage: (o: Row) => Promise<Row>;
    listThreadMessages: (o: Row) => Promise<Row[]>;
};

/** The owner's tokens for the provider, the shared mailbox (Outlook only) and the read layer's mailbox; null without a credential. */
async function access(userId: string, provider: Provider, mailbox: string | null) {
    const automationAuth = nodeRequire('../../auth/automationAuth.js') as { getProviderAuth: (userId: string, provider: string) => Promise<Row | null> };
    const cred = await automationAuth.getProviderAuth(userId, provider === 'gmail' ? 'google' : 'microsoft');
    if (!cred || !cred.accessToken) return null;
    const shared = provider === 'outlook' && !!mailbox && mailbox !== 'me' ? mailbox : null;
    return {
        tokens: { accessToken: cred.accessToken, refreshToken: cred.refreshToken, scope: cred.scope },
        shared,
        readMailbox: shared ? { mode: 'shared', address: shared } : { mode: 'personal' },
    };
}

/** Read the new message through the shared read layer. Null when the credential or the provider cannot answer. */
export async function fetchProviderMessage(p: { provider: Provider; userId: string; messageId: string; mailbox: string | null }): Promise<Row | null> {
    const a = await access(p.userId, p.provider, p.mailbox);
    if (!a) return null;
    const { tokens, shared } = a;
    const message = await emailFetch().getMessage({ provider: p.provider, tokens, onRefresh: () => undefined, mailbox: a.readMailbox, id: p.messageId });
    // Without them the run goes ahead: the reply tools check the same headers again before they answer.
    const auto = await automaticHeaders(p.provider, tokens, p.messageId, shared)
        .catch((e: Error) => { log.warn(`[MailTrigger] could not read the automatic-mail headers: ${e.message}`); return null; });
    return auto ? { ...message, [AUTO_HEADERS]: auto } : message;
}

/** The messages of a conversation through the shared read layer (listThreadMessages). An empty list without a credential. */
export async function fetchProviderThread(p: { provider: Provider; userId: string; threadId: string; mailbox: string | null }): Promise<Row[]> {
    const a = await access(p.userId, p.provider, p.mailbox);
    if (!a) return [];
    return emailFetch().listThreadMessages({ provider: p.provider, tokens: a.tokens, onRefresh: () => undefined, mailbox: a.readMailbox, threadId: p.threadId, max: MAX_THREAD_READ });
}

/** One earlier message of the conversation, as the run sees it. */
export type EarlierMail = { from: string; date: string; text: string };

/** Where the quoted history of a reply starts: what follows repeats earlier messages. */
const QUOTE_START = /^(>|-{2,}\s*(original message|oorspronkelijk bericht)|(from|van|sent|verzonden):\s|on .{3,120} wrote:|op .{3,120} schreef)/i;

/** The new part of a message: its text up to the quoted history. */
export function ownPart(text: string): string {
    const lines = text.split('\n');
    const cut = lines.findIndex((line, i) => i > 0 && QUOTE_START.test(line.trim()));
    return (cut > 0 ? lines.slice(0, cut) : lines).join('\n').trim();
}

/**
 * The messages of the conversation BEFORE the one that started the run, oldest first: the last MAX_EARLIER of them,
 * each its own part only (no quoted history) and clipped, all of them together at most MAX_EARLIER_CHARS.
 */
export function earlierMessages(thread: Row[], current: { messageId: string; date: string }): EarlierMail[] {
    const at = (r: Row) => Date.parse(String(r.received_at ?? '')) || 0;
    const before = Date.parse(current.date) || Number.POSITIVE_INFINITY;
    const list = thread
        .filter((r) => r && r.provider_message_id !== current.messageId && at(r) <= before)
        .sort((a, b) => at(a) - at(b))
        .slice(-MAX_EARLIER);
    const out: EarlierMail[] = [];
    let left = MAX_EARLIER_CHARS;
    for (const r of list.reverse()) {
        const raw = typeof r.body_text === 'string' && r.body_text ? r.body_text
            : typeof r.body_html === 'string' && r.body_html ? htmlToText(r.body_html) : String(r.snippet ?? '');
        const text = clip(ownPart(raw), Math.min(MAX_EARLIER_ONE, left));
        if (!text) continue;
        left -= text.length;
        const from = r.from_email ? `${r.from_name ? `${String(r.from_name)} ` : ''}<${String(r.from_email)}>` : '';
        out.unshift({ from: clip(from, MAX_HEADER_CHARS), date: clip(r.received_at, 100), text });
        if (left <= 0) break;
    }
    return out;
}
