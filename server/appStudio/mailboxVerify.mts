/**
 * "Check access" for a mailbox connector: can the owner's connection reach the mailbox, and does
 * the folder or label it names exist there?
 *
 * A shared mailbox fails in a way nothing else surfaces: Graph answers 403 and the sync writes
 * zero rows, forever, looking healthy. A folder name that does not exist fails every sync. Gmail
 * is worse for an alias: sending from an unverified one fails only at send time. So the author can
 * ask now. Verification always runs as the OWNER: a runAs:'viewer' mailbox has no viewer at
 * configure time, and the owner is who has to fix a misconfiguration anyway.
 *
 * The answer: { ok, mode, mailbox, sharedMode, reason?, hint?, folder?, folders?, providerCode? }.
 * `reason` is a code the screen words itself; `hint` the same in English.
 */

import { createRequire } from 'node:module';
import { classifyMailboxError, type MailboxError } from './mailboxErrors.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type App = { id: string; userId: string; organizationId?: string | null };
type Identity = { provider: string; tokens: unknown; onRefresh: unknown; mailbox: { address?: string; mode?: string; sharedMode?: string } };

export type VerifyDeps = {
    resolveMailboxIdentity: (connector: Obj, opts: { app: App }) => Promise<Identity>;
    probeSharedAccess: (args: Obj) => Promise<{ ok: boolean; reason: string | null }>;
    resolveFolder: (args: Obj) => Promise<string | null>;
};

function defaultDeps(): VerifyDeps {
    const fetchLayer = nodeRequire('../services/email/fetch');
    return {
        resolveMailboxIdentity: (connector, opts) => nodeRequire('./mailboxIdentity').resolveMailboxIdentity(connector, opts),
        probeSharedAccess: (args) => fetchLayer.probeSharedAccess(args),
        resolveFolder: (args) => fetchLayer.resolveFolder(args),
    };
}

export const VERIFY_HINTS: Readonly<Record<string, string>> = Object.freeze({
    shared_mailbox_denied: 'Your Microsoft administrator must give you Full Access to this mailbox, and the connection needs the Mail.Read.Shared permission — reconnect Microsoft in Settings → Connections.',
    mailbox_not_found: 'No mailbox with that address exists in your organisation.',
    alias_not_found: 'This address is not a send-as alias on your Gmail account. Gmail cannot open another mailbox, so the address must be delivered to yours and verified as an alias.',
    alias_not_verified: 'This send-as alias is not verified yet — confirm it in Gmail settings first.',
    alias_unverifiable: 'We could not check the alias automatically; sending will tell you for certain.',
    probe_failed: 'We could not reach that mailbox. Check the address and try again.',
    no_address: 'A shared mailbox needs an address.',
});

/** The folder check: null when the folder is there, else the failed answer's fields. */
async function folderProblem(connector: Obj, identity: Identity, deps: VerifyDeps): Promise<Obj | null> {
    try {
        await deps.resolveFolder({
            provider: identity.provider, tokens: identity.tokens, onRefresh: identity.onRefresh,
            mailbox: identity.mailbox, folder: connector.folder || 'inbox',
        });
        return null;
    } catch (err) {
        const e: MailboxError = classifyMailboxError(err, connector);
        return {
            reason: e.code, hint: e.message,
            ...(e.folder ? { folder: e.folder } : {}),
            ...(Array.isArray(e.folders) ? { folders: e.folders } : {}),
            ...(e.providerCode ? { providerCode: e.providerCode } : {}),
        };
    }
}

/** The owner's identity for the mailbox, or the failed answer. */
async function ownerIdentity(app: App, connector: Obj, deps: VerifyDeps): Promise<{ identity: Identity } | { status: number; body: Obj }> {
    try {
        return { identity: await deps.resolveMailboxIdentity({ ...connector, runAs: 'owner' }, { app }) };
    } catch (err) {
        const e = err as { status?: number; code?: string; provider?: string; message?: string };
        return { status: e.status || 409, body: { ok: false, code: e.code || 'connection_required', provider: e.provider || connector.provider, error: e.message } };
    }
}

/** A shared mailbox: can the connection open it? The probe's reason, and whether it may go on. */
async function sharedProbe(connector: Obj, identity: Identity, deps: VerifyDeps): Promise<{ ok: boolean; reason: string | null }> {
    if (connector.mode !== 'shared') return { ok: true, reason: null };
    const probe = await deps.probeSharedAccess({ provider: connector.provider, tokens: identity.tokens, onRefresh: identity.onRefresh, address: connector.address });
    return { ok: probe.ok, reason: probe.reason || null };
}

const hintOf = (reason: string | null): string | null => (reason ? (VERIFY_HINTS[reason] || null) : null);

/** Verify one mailbox connector as its owner: the HTTP status and the JSON body. */
export async function verifyMailboxConnector(app: App, connector: Obj, deps: VerifyDeps = defaultDeps()): Promise<{ status: number; body: Obj }> {
    const who = await ownerIdentity(app, connector, deps);
    if (!('identity' in who)) return who;
    const { identity } = who;
    const shared = connector.mode === 'shared';
    const base = { mode: shared ? 'shared' : 'personal', mailbox: shared ? connector.address : identity.mailbox.address, sharedMode: identity.mailbox.sharedMode };
    const probe = await sharedProbe(connector, identity, deps);
    if (!probe.ok) return { status: 200, body: { ok: false, ...base, reason: probe.reason, hint: hintOf(probe.reason) } };
    const folder = await folderProblem(connector, identity, deps);
    if (folder) return { status: 200, body: { ok: false, ...base, ...folder } };
    const note = probe.reason ? { reason: probe.reason, hint: hintOf(probe.reason) } : {};
    return { status: 200, body: { ok: true, ...base, folder: connector.folder || 'inbox', ...note } };
}
