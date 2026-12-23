import { decideOneSpace, reportOneSpace, type PageReceipt } from '@/api/oneSpaceDecision';
import { oneSpaceRecord, type InteractivePage, type PageEvent, type PageTurn } from '@/utils/oneSpacePage';
import {
    nativeRequest, validExpiry, pageAction, outcomes,
    type Context, type NativeRequest, type Preview, type State,
} from './oneSpaceChecks';

// Deliberately narrower than a "nextcloud_*" prefix. A new server-side
// operation remains subject to manual review until it has been checked here.
const automatic = new Set([
    'nextcloud_talk_send_message',
    'nextcloud_notes_create', 'nextcloud_notes_append', 'nextcloud_notes_update', 'nextcloud_notes_delete',
    'nextcloud_tasks_create', 'nextcloud_tasks_update', 'nextcloud_tasks_complete', 'nextcloud_tasks_delete',
    'nextcloud_deck_create_card', 'nextcloud_deck_update_card', 'nextcloud_deck_create_stack',
    'nextcloud_deck_archive_card', 'nextcloud_deck_delete_card', 'nextcloud_deck_add_comment',
    'nextcloud_calendar_create_event', 'nextcloud_create_folder', 'nextcloud_mail_set_flags', 'nextcloud_mail_move',
]);

type Status = PageReceipt['status'];
type Proposal = Preview & { conversationId: string; destination?: string };
type Waiting = { event: PageEvent; data: unknown };
const resultKeys = ['type', 'version', 'id', 'pageId', 'status', 'nextPageId'];
const restricted = /^(?:assistant|settings|personal|admin|passwords?|passman|app_api(?:_.*)?|bee_?flow|beeflow_link|beeflow_native|login|logout|security|oauth2?|auth|authorize|recovery|tokens?|credentials?|twofactor|resetpassword)$/i;

// Only an offered app launcher can bind the next scan to another app.
// Its label and kind have already been matched against the visible control.
function destination(app: string, id: string, kind: string, label: string) {
    const target = /^nav_([a-zA-Z0-9_-]{1,60})$/.exec(id)?.[1];
    if (kind !== 'activate' || !target || restricted.test(target) || target.toLowerCase() === app.toLowerCase()) return;
    return /^(?:App openen|Open app) · .+$/.test(label) ? target : undefined;
}

function overlaps(proposal: Proposal, data: unknown) {
    return proposal.destination && data && typeof data === 'object' && 'id' in data && data.id !== proposal.id;
}

function matches(a: InteractivePage, b: InteractivePage, app = a.app) {
    return a.flow === true && b.flow === true && b.app === app
        && a.approval === b.approval && a.screenOnly === b.screenOnly;
}

function statusOf(raw: Record<string, unknown>, fresh: InteractivePage | undefined): Status | undefined {
    if (typeof raw.status !== 'string' || !Object.hasOwn(outcomes, raw.status)) return;
    if ('nextPageId' in raw && (raw.status !== 'applied' || !fresh || raw.nextPageId !== fresh.pageId)) return 'stale';
    return raw.status as Status;
}

/**
 * A single authenticated streaming turn. One outstanding operation at a
 * time. An SSE frame can outrun the HTTP response that released it, so defer
 * at most one such event and validate it again after receipt acceptance.
 */
class Flow {
    readonly turn: PageTurn;
    private readonly seen = new Set<string>();
    private readonly pages = new Set<string>();
    private closed = false;
    private ended = false;
    private submitting = false;
    private waiting?: Waiting;
    private proposal?: Proposal;
    private pending?: NativeRequest;
    private fresh?: InteractivePage;
    private timer?: ReturnType<typeof setTimeout>;
    private conversation: string | null;
    private shown?: Preview;

    constructor(private snapshot: InteractivePage, private readonly context: Context) {
        this.conversation = context.conversationId;
        this.pages.add(snapshot.pageId);
        this.turn = {
            sessionId: context.sessionId, conversationId: this.conversation,
            receive: (event, data) => this.receive(event, data),
            end: () => this.end(),
        };
    }

    private current() {
        if (this.closed || document.hidden) return null;
        const live = this.context.current();
        if (!live) return null;
        const app = this.fresh === live.page ? this.proposal?.destination : undefined;
        if (!matches(this.snapshot, live.page, app)) return null;
        this.conversation ??= live.conversationId;
        return this.conversation === live.conversationId ? live : null;
    }

    private show(item: Preview, state: State, rememberIn?: string) {
        if (this.closed) return;
        this.shown = item;
        this.context.show({
            id: item.id, label: item.label, summary: item.summary, state, rememberIn,
            decide: approved => {
                if (state === 'pending' && this.pending === item) void this.decide(this.pending, approved);
            },
            dismiss: () => {
                if (this.shown === item && !this.closed && !this.pending) this.context.show(null);
            },
        });
    }

    private reserve(id: string) {
        if (this.seen.has(id) || this.seen.size >= 64) return false;
        this.seen.add(id);
        return true;
    }

    private receive(event: PageEvent, data: unknown) {
        const live = this.current();
        if (!live || this.ended || this.pending) return;
        if (this.proposal) {
            if (overlaps(this.proposal, data)) this.end();
            return;
        }
        if (live.page.pageId !== this.snapshot.pageId) return;
        if (this.submitting) return this.defer(event, data, live.page, live.conversationId);
        if (event === 'onespace_confirm' && !this.snapshot.screenOnly) {
            const item = nativeRequest(data, this.snapshot, live.conversationId);
            if (item && this.reserve(item.id)) this.review(item);
        } else if (event === 'onespace_action') this.offer(data, live.page, live.conversationId);
    }

    private offer(data: unknown, page: InteractivePage, conversationId: string) {
        const request = pageAction(data, this.snapshot, page, conversationId);
        if (!request || !this.reserve(request.message.id)) return;
        const { id, controlId, kind } = request.message;
        const target = destination(this.snapshot.app, controlId, kind, request.label);
        if (controlId.startsWith('nav_') && !target) return;
        this.proposal = { id, conversationId, label: request.label, summary: [], destination: target };
        this.context.publish(request.message);
    }

    private defer(event: PageEvent, data: unknown, page: InteractivePage, conversationId: string) {
        const id = event === 'onespace_action'
            ? pageAction(data, this.snapshot, page, conversationId)?.message.id
            : !page.screenOnly && nativeRequest(data, this.snapshot, conversationId)?.id;
        if (id && !this.seen.has(id)) this.waiting ??= { event, data };
    }

    private grantKey(item: NativeRequest) {
        return this.snapshot.app + ':' + item.name;
    }

    private canRemember(item: NativeRequest) {
        // Explicit review is for this exact operation, never a new grant.
        return !item.askApproval && this.snapshot.approval === 'remember' && automatic.has(item.name);
    }

    private review(item: NativeRequest) {
        this.pending = item;
        const canRemember = this.canRemember(item);
        const permitted = !item.askApproval && this.snapshot.approval === 'all' && automatic.has(item.name);
        if (permitted || (canRemember && this.context.grants?.has(this.grantKey(item)))) {
            void this.decide(item, true);
            return;
        }
        this.show(item, 'pending', canRemember ? this.snapshot.label : undefined);
        this.timer = setTimeout(() => {
            if (this.pending !== item) return;
            this.pending = undefined;
            this.ended = true;
            this.show(item, 'expired');
        }, Math.max(0, item.expiresAt - Date.now()));
    }

    private reference(item: Proposal) {
        return {
            id: item.id, conversationId: item.conversationId, pageId: this.snapshot.pageId,
            oneSpaceSessionId: this.context.sessionId,
        };
    }

    private async decide(item: NativeRequest, approved: boolean) {
        const live = this.current();
        if (!live || this.pending !== item || live.page.pageId !== this.snapshot.pageId || live.page.screenOnly) return;
        clearTimeout(this.timer);
        this.pending = undefined;
        if (!validExpiry(item.expiresAt)) {
            this.ended = true;
            return this.show(item, 'expired');
        }
        this.submitting = true;
        this.show(item, 'submitting');
        const ok = await decideOneSpace({ ...this.reference(item), approved });
        if (!this.current()) return;
        if (approved && ok && this.canRemember(item)) {
            this.context.grants?.add(this.grantKey(item));
        }
        this.show(item, ok ? (approved ? 'completed' : 'declined') : 'failed');
        this.finishStep(ok && approved);
    }

    // OneSpace publishes the newly scanned page immediately before its
    // acknowledgment. A navigation on its own cannot advance the turn.
    rescan(page: InteractivePage) {
        const target = this.proposal?.destination;
        if (this.closed || !matches(this.snapshot, page, target)) return false;
        if (!this.proposal) return page.pageId === this.snapshot.pageId;
        if (!this.current()) return false;
        if (target && (this.fresh || this.pages.has(page.pageId))) return false;
        if (page.pageId !== this.snapshot.pageId) {
            if (this.fresh && this.fresh.pageId !== this.snapshot.pageId) return false;
            this.timer = setTimeout(() => this.end(), 750);
        }
        this.fresh = page;
        return true;
    }

    result(raw: unknown) {
        const proposal = this.proposal;
        const live = this.current();
        if (!proposal || !live || !oneSpaceRecord(raw, resultKeys)) return;
        if (raw.id !== proposal.id || raw.pageId !== this.snapshot.pageId) return;
        const fresh = this.fresh === live.page ? this.fresh : undefined;
        const status = statusOf(raw, fresh);
        if (!status) return;
        if (proposal.destination && raw.status === 'applied' && (!fresh || raw.nextPageId !== fresh.pageId)) return this.end();
        clearTimeout(this.timer);
        this.proposal = undefined;
        this.fresh = undefined;
        const next = status === 'applied' && raw.nextPageId ? fresh : undefined;
        void this.report(proposal, status, next);
    }

    private async report(item: Proposal, status: Status, next?: InteractivePage) {
        const body = { ...this.reference(item), status, ...(next ? { oneSpacePage: next } : {}) };
        this.submitting = true;
        if (next) {
            this.snapshot = next;
            this.pages.add(next.pageId);
        }
        const ok = await reportOneSpace(body);
        if (!this.current()) return;
        this.show(item, ok ? outcomes[status] : 'failed');
        this.finishStep(ok && !!next);
    }

    private finishStep(more: boolean) {
        this.submitting = false;
        const queued = this.waiting;
        this.waiting = undefined;
        if (!more) this.ended = true;
        if (!this.ended && queued) this.receive(queued.event, queued.data);
    }

    private end() {
        // The stream's last frame can precede the decision HTTP response.
        // Settle already submitted work, but never leave a review actionable.
        this.ended = true;
        this.waiting = undefined;
        if (this.proposal || this.pending) {
            this.close();
            this.context.show(null);
        }
    }

    close(refuse = true) {
        if (this.closed) return;
        this.closed = true;
        clearTimeout(this.timer);
        const { pending, proposal } = this;
        this.pending = undefined;
        this.proposal = undefined;
        this.fresh = undefined;
        this.waiting = undefined;
        if (pending && refuse) void decideOneSpace({ ...this.reference(pending), approved: false });
        if (proposal) {
            this.context.publish({ type: 'bee-flow:page-cancel', version: 1, id: proposal.id, pageId: this.snapshot.pageId });
            if (refuse) void reportOneSpace({ ...this.reference(proposal), status: 'stale' });
        }
    }
}

export function createFlow(snapshot: InteractivePage, context: Context) {
    const flow = new Flow(snapshot, context);
    return {
        turn: flow.turn,
        rescan: (page: InteractivePage) => flow.rescan(page),
        result: (message: unknown) => flow.result(message),
        close: (refuse?: boolean) => flow.close(refuse),
    };
}
