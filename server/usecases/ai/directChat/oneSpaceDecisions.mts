/** Proposals are single-use, short lived, and bound to the connector user,
 * browser frame, conversation and screen. Only a host that explicitly opts in
 * to a live flow waits for a receipt. A buffered host keeps the v2 behaviour. */
import { randomBytes } from 'node:crypto';
import type { Request } from 'express';
import { actionMode, connectorOf, type Decision, type Result, type ToolPage } from '../../../core/conversation/oneSpacePage.mts';
import { commitChange, ownsPrivateChat, type Change } from './oneSpaceNative.mts';
import { replacePreviousFlow, sameFrame, stopDisconnectedFlows, type LiveFlow } from './oneSpaceFlow.mts';
import { expectedApp } from './oneSpaceNavigation.mts';
import { relay } from './oneSpaceRelay.mts';

export interface Identity {
    lease?: string;
    userId: string;
    orgId: string;
    ncUid: string;
    conversationId: string;
    pageId: string;
    oneSpaceSessionId: string;
}
type Entry = { kind: 'native'; tier: string; change: Change } | { kind: 'screen'; app: string; switching: boolean; approval: string; screenOnly?: true };
type Verdict = 'completed' | 'declined' | 'unavailable' | 'uncertain';
export type Receipt = { status: Verdict | Result['status'] | 'expired' | 'stopped'; page?: ToolPage };
interface Pending extends Identity {
    id: string;
    claimed?: string;
    entry: Entry;
    flow?: LiveFlow;
    current: () => boolean;
    finish: (value: Receipt) => void;
}
const pending = new Map<string, Pending>();
export const actionId = (): string => randomBytes(16).toString('hex');

function broker() {
    return relay(handle, address => {
        stopDisconnectedFlows(address);
        for (const item of pending.values()) if (item.lease?.startsWith(address)) item.finish({ status: 'stopped' });
    });
}

export async function startInteraction(req: object, userId: string, conversationId: string, page: ToolPage): Promise<Identity> {
    const connector = connectorOf(req);
    if (!connector || !userId || !conversationId || actionMode() === 'read-only') throw new Error('Open a private chat through Nextcloud.');
    const { orgId, ncUid } = connector;
    const owner: Identity = { orgId, ncUid, userId, conversationId, pageId: page.pageId, oneSpaceSessionId: page.sessionId };
    if (actionMode() === 'shared') {
        owner.lease = await (await broker()).claim(owner);
        if (!await isCurrent(owner)) throw new Error('The previous view has been replaced.');
    } else {
        replacePreviousFlow(owner);
        for (const previous of pending.values()) if (sameFrame(owner, previous)) previous.finish({ status: 'stale' });
    }
    return owner;
}

export async function isCurrent(owner: Identity): Promise<boolean> {
    if (!owner.lease) return actionMode() === 'single';
    try {
        return actionMode() === 'shared' && await (await broker()).owns(owner, owner.lease);
    } catch { return false; }
}

function register(owner: Identity, entry: Entry, flow?: LiveFlow) {
    if (flow?.signal.aborted || pending.size >= 256 || [...pending.values()].filter(item => item.userId === owner.userId).length >= 5) return null;
    const id = actionId();
    const ttl = flow ? 100000 : 300000;
    const expiresAt = Date.now() + ttl;
    const receipt = new Promise<Receipt>(resolve => {
        const current = () => pending.has(id) && !flow?.signal.aborted && Date.now() < expiresAt;
        const timer = setTimeout(() => finish({ status: 'expired' }), ttl);
        timer.unref();
        const abort = () => finish({ status: 'stopped' });
        function finish(value: Receipt) {
            clearTimeout(timer);
            flow?.signal.removeEventListener('abort', abort);
            pending.delete(id);
            resolve(value);
        }
        flow?.signal.addEventListener('abort', abort, { once: true });
        pending.set(id, { ...owner, entry, id, flow, current, finish });
    });
    return { id, expiresAt, receipt };
}

export function prepareScreen(flow: LiveFlow, page: ToolPage, control: ToolPage['controls'][number]) {
    const { screenOnly, approval } = page;
    const app = expectedApp(page, control);
    if (!app || !page.controls.includes(control)) return null;
    return register(flow.owner, { kind: 'screen', app, switching: app !== page.app, approval, screenOnly }, flow);
}

export function prepareChange(owner: Identity, tier: string, change: Change, flow?: LiveFlow) {
    const ticket = register(owner, { kind: 'native', tier, change: structuredClone(change) }, flow);
    if (!ticket) return null;
    const card = {
        id: ticket.id, expiresAt: ticket.expiresAt, conversationId: owner.conversationId, pageId: owner.pageId,
        name: change.name, label: change.label, summary: change.summary,
    };
    return { card, receipt: ticket.receipt };
}

function bound(item: Pending, owner: Identity) {
    return sameFrame(item, owner) && item.lease === owner.lease && item.pageId === owner.pageId
        && item.conversationId === owner.conversationId;
}

/** Claim before any network call. Keep the timer and stream abort armed
 * during revalidation, including when a second process handles the POST. */
function consume(owner: Identity, id: string, kind: Entry['kind']): Pending | null {
    const item = pending.get(id);
    if (!item || item.claimed || item.entry.kind !== kind || !sameFrame(item, owner) || item.lease !== owner.lease) return null;
    if (!bound(item, owner)) {
        if (item.flow) item.finish({ status: 'stale' });
        return null;
    }
    item.claimed = actionId();
    if (item.current()) return item;
    item.finish({ status: 'expired' });
    return null;
}

function matches(item: Pending, result: Result): boolean {
    const { oneSpacePage: page, status } = result;
    if (!page) return true;
    const entry = item.entry;
    return entry.kind === 'screen' && status === 'applied' && !!page.flow && page.app === entry.app
        && (!entry.switching || page.pageId !== item.pageId)
        && page.approval === entry.approval && page.screenOnly === entry.screenOnly;
}

async function report(owner: Identity, result: Result): Promise<boolean> {
    const item = consume(owner, result.id, 'screen');
    if (!item) return false;
    try {
        if (matches(item, result) && await ownsPrivateChat(item) && await isCurrent(item) && item.current()) {
            const page = result.oneSpacePage && { ...result.oneSpacePage, sessionId: item.oneSpaceSessionId };
            item.finish({ status: result.status, page });
            return true;
        }
    } catch { /* a failed access check stops the chain */ }
    item.finish({ status: 'stale' });
    return false;
}

type Claim = { claim: string; tier: string; change: Change };
type Command = { type: 'screen'; result: Result } | { type: 'native'; decision: Decision }
    | { type: 'check' | 'finish'; id: string; claim: string; status?: Verdict };
type Message = { type: 'replace'; lease: string } | (Command & { owner: Identity });

async function takeChange(owner: Identity, decision: Decision) {
    const item = consume(owner, decision.id, 'native');
    if (!item || !item.claimed || item.entry.kind !== 'native') return null;
    if (!decision.approved) {
        item.finish({ status: 'declined' });
        return true;
    }
    if (!await isCurrent(item) || !item.current()) {
        item.finish({ status: 'stale' });
        return null;
    }
    return { claim: item.claimed, tier: item.entry.tier, change: item.entry.change };
}

/** Runs on the process holding the stream. An authenticated peer can
 * request a claim, but only the original ticket can supply its arguments. */
async function handle(value: unknown): Promise<Claim | boolean | null> {
    const message = value as Message;
    if (message.type === 'replace') {
        if (!message.lease) return false;
        replacePreviousFlow(message.lease);
        for (const item of pending.values()) if (item.lease === message.lease) item.finish({ status: 'stale' });
        return true;
    }
    const { owner } = message;
    if (message.type === 'screen') return report(owner, message.result);
    if (message.type === 'native') return takeChange(owner, message.decision);
    const item = pending.get(message.id);
    if (!item || !message.claim || item.claimed !== message.claim || !bound(item, owner)
        || !await isCurrent(item) || !item.current()) return false;
    if (message.type === 'finish' && message.status) item.finish({ status: message.status });
    return true;
}

// The HTTP endpoint has already parsed the body. Project only the verified
// identity, never the incoming session, credential or headers, onto the relay.
async function destination(req: Request, choice: Decision | Result) {
    const account = connectorOf(req);
    const userId = req.session?.user?.id;
    const mode = actionMode();
    if (!account || !userId || mode === 'read-only') return null;
    const { orgId, ncUid } = account;
    const { conversationId, pageId, oneSpaceSessionId } = choice;
    const owner: Identity = { orgId, ncUid, userId, conversationId, pageId, oneSpaceSessionId };
    if (mode === 'single') return { owner, send: (message: Command) => handle({ ...message, owner }) };
    const channel = await broker();
    const lease = await channel.owner(owner);
    if (!lease) return null;
    owner.lease = lease;
    return { owner, send: (message: Command) => channel.request(lease, { ...message, owner }) };
}

export async function receiveOneSpaceResult(req: Request, result: Result): Promise<boolean> {
    try {
        const target = await destination(req, result);
        return await target?.send({ type: 'screen', result }) === true;
    } catch { return false; }
}

export async function decideOneSpaceAction(req: Request, decision: Decision): Promise<Verdict> {
    let dispatching = false;
    try {
        const target = await destination(req, decision);
        if (!target) return 'unavailable';
        const response = await target.send({ type: 'native', decision });
        if (!decision.approved) return response === true ? 'declined' : 'unavailable';
        if (!response || typeof response !== 'object' || !('claim' in response)) return 'unavailable';
        const { claim, tier, change } = response as Claim;
        const id = decision.id;
        // Recheck the waiting stream immediately before dispatch. Permissions,
        // grants and the destination use the freshly authenticated HTTP request.
        const current = async () => await target.send({ type: 'check', id, claim }) === true;
        dispatching = true;
        let status: Verdict;
        try {
            status = await commitChange(req, target.owner, tier, change, current) ? 'completed' : 'unavailable';
        } catch { status = 'uncertain'; }
        if (await target.send({ type: 'finish', id, claim, status }) !== true && status === 'completed') return 'uncertain';
        return status;
    } catch { return dispatching ? 'uncertain' : 'unavailable'; }
}
