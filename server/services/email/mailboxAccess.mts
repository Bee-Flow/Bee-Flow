/**
 * Can this connection reach the mailbox and folder a connector names? Called from "Check access"
 * so a misconfiguration shows up at configure time instead of as an empty sync forever. Re-exported
 * by fetch.js, the read layer's front door.
 */

import { createRequire } from 'node:module';
import { mailboxBase, resolveGmailLabel, resolveOutlookFolder, type GmailLabels, type GraphGet } from './mailFolders.mts';

const nodeRequire = createRequire(import.meta.url);

type Tokens = unknown;
type OnRefresh = unknown;
type GmailClient = GmailLabels & {
    users: { settings: { sendAs: { list: (p: { userId: string }) => Promise<{ data: { sendAs?: Array<{ sendAsEmail?: string; verificationStatus?: string; isPrimary?: boolean }> } }> } } };
};
type Clients = {
    gmailClientFromTokens: (tokens: Tokens, onRefresh: OnRefresh) => Promise<GmailClient>;
    graphFetchFromTokens: (tokens: Tokens, onRefresh: OnRefresh, path: string) => Promise<unknown>;
};

/** Read at call time, so a test that replaces the provider clients is honoured. */
const clients = (): Clients => nodeRequire('../../utils/emailProviderClients') as Clients;

type Probe = { ok: boolean; reason: string | null };

/** Gmail send-as aliases. Needs the gmail.settings.basic scope. */
export async function listSendAsAliases({ tokens, onRefresh }: { tokens: Tokens; onRefresh?: OnRefresh }) {
    const gmail = await clients().gmailClientFromTokens(tokens, onRefresh);
    const res = await gmail.users.settings.sendAs.list({ userId: 'me' });
    return (res.data.sendAs || []).map((a) => ({
        email: String(a.sendAsEmail || '').toLowerCase(),
        verified: a.verificationStatus === 'accepted' || Boolean(a.isPrimary),
        isPrimary: Boolean(a.isPrimary),
    }));
}

/** Can this token actually reach `address` as a shared mailbox? */
export async function probeSharedAccess({ provider, tokens, onRefresh, address }: { provider: string; tokens: Tokens; onRefresh?: OnRefresh; address?: string | null }): Promise<Probe> {
    if (!address) return { ok: false, reason: 'no_address' };
    if (provider === 'outlook') {
        try {
            await clients().graphFetchFromTokens(tokens, onRefresh, `/users/${encodeURIComponent(address)}/mailFolders/inbox?$select=id`);
            return { ok: true, reason: null };
        } catch (err) {
            const status = (err as { status?: number }).status;
            if (status === 403) return { ok: false, reason: 'shared_mailbox_denied' };
            if (status === 404) return { ok: false, reason: 'mailbox_not_found' };
            return { ok: false, reason: 'probe_failed' };
        }
    }
    if (provider === 'gmail') {
        // Gmail cannot delegate. The only thing that makes a "shared" Gmail mailbox work is a
        // VERIFIED send-as alias on this account, so that is what is checked.
        try {
            const aliases = await listSendAsAliases({ tokens, onRefresh });
            const hit = aliases.find((a) => a.email === String(address).toLowerCase());
            if (!hit) return { ok: false, reason: 'alias_not_found' };
            if (!hit.verified) return { ok: false, reason: 'alias_not_verified' };
            return { ok: true, reason: null };
        } catch {
            // gmail.settings.basic is not in the scope set, so this lookup may legitimately fail.
            // The save is not blocked on it: the send itself reports a bad From.
            return { ok: true, reason: 'alias_unverifiable' };
        }
    }
    throw new Error(`Unknown provider: ${provider}`);
}

/**
 * The folder (Outlook) or label (Gmail) a connector names, as the provider's id; throws
 * `folder_not_found` (with a few names that do exist) when there is none. A shared Gmail mailbox is
 * a search over the person's own mailbox and has no folder to check: null.
 */
export async function resolveFolder({ provider, tokens, onRefresh, mailbox = {}, folder = 'inbox' }: {
    provider: string; tokens: Tokens; onRefresh?: OnRefresh; mailbox?: { mode?: string; address?: string }; folder?: string | null;
}): Promise<string | null> {
    if (provider === 'gmail') {
        if (mailbox.mode === 'shared') return null;
        return resolveGmailLabel(await clients().gmailClientFromTokens(tokens, onRefresh), folder);
    }
    if (provider === 'outlook') {
        const get = ((p: string) => clients().graphFetchFromTokens(tokens, onRefresh, p)) as GraphGet;
        return resolveOutlookFolder(get, mailboxBase(mailbox), folder);
    }
    throw new Error(`Unknown provider: ${provider}`);
}
