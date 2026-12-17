/** A live question shares the same authenticated browser frame throughout.
 * Its lifetime cannot outlast the stream, a replacement question or Stop.
 * Only one step can run at a time, even when a model batches tool calls. */
import type { Request } from 'express';
import { CalendarSequence } from './oneSpaceCalendar.mts';
import type { Identity } from './oneSpaceDecisions.mts';

export function sameFrame(a: Identity, b: Identity): boolean {
    return a.orgId === b.orgId && a.ncUid === b.ncUid && a.userId === b.userId && a.oneSpaceSessionId === b.oneSpaceSessionId;
}

// The extra room is exclusive to a verified live OneSpace request.
export const LIVE_TOOL_LIMIT = 30;
const active = new Map<object, LiveFlow>();
export const liveLimit = (req: object): number | undefined => active.has(req) ? LIVE_TOOL_LIMIT : undefined;
const ended = new WeakSet<object>();
export const flowEnded = (req: object): boolean => ended.has(req);

export function replacePreviousFlow(owner: Identity | string): void {
    for (const flow of active.values()) {
        if (typeof owner === 'string' ? owner === flow.owner.lease : sameFrame(owner, flow.owner)) flow.stop();
    }
}

export function stopDisconnectedFlows(address: string): void {
    for (const flow of active.values()) if (flow.owner.lease?.startsWith(address)) flow.stop();
}

export class LiveFlow {
    private readonly abort = new AbortController();
    readonly signal = this.abort.signal;
    readonly completed = new Set<string>();
    readonly calendar = new CalendarSequence();
    private tail?: { scope?: string; done: Promise<boolean> };

    // The provider may emit several tool calls in a single round. Only
    // previously offered fields in the same form may wait for one another.
    reserve(scope?: string) {
        const previous = this.tail;
        if (previous && (!scope || scope !== previous.scope)) return;
        let finish!: (ok: boolean) => void;
        const slot = { scope, done: new Promise<boolean>(resolve => { finish = resolve; }) };
        this.tail = slot;
        return {
            ready: previous?.done,
            release: (ok: boolean) => {
                if (this.tail === slot) this.tail = undefined;
                finish(ok && !this.signal.aborted);
            },
        };
    }

    readonly req: Request;
    readonly owner: Identity;
    private readonly client?: AbortSignal;

    constructor(req: Request, owner: Identity, client?: AbortSignal) {
        this.req = req;
        this.owner = owner;
        this.client = client;
        active.set(req, this);
        req.res?.once('finish', this.stop);
        req.res?.once('close', this.stop);
        client?.addEventListener('abort', this.stop, { once: true });
        if (client?.aborted || req.res?.destroyed) this.stop();
    }

    stop = (): void => {
        if (active.get(this.req) !== this) return;
        active.delete(this.req);
        ended.add(this.req);
        this.req.res?.off('finish', this.stop);
        this.req.res?.off('close', this.stop);
        this.client?.removeEventListener('abort', this.stop);
        this.abort.abort();
    };
}
