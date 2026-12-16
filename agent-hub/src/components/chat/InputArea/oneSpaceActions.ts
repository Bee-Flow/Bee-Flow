import { decideOneSpace, type OneSpaceDecision } from '@/api/oneSpaceDecision';
import { oneSpaceRecord, type InteractivePage, type PageTurn, type PageEvent } from '@/utils/oneSpacePage';
import { nativeRequest, validExpiry, pageAction, outcomes, type Context, type NativeRequest, type Preview, type State } from './oneSpaceChecks';
import { createFlow } from './oneSpaceFlow';
export type { Approval } from './oneSpaceChecks';

/** Private to one explicitly submitted turn. A new page or turn retires both handles. */
export function createPageTurn(snapshot: InteractivePage, context: Context) {
    if (snapshot.flow) return createFlow(snapshot, context);
    let closed = false;
    let sent = false;
    let received = false;
    let action: Preview | undefined;
    let pending: NativeRequest | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function update(preview: Preview, state: State) {
        if (closed) return;
        context.show({
            id: preview.id, label: preview.label, summary: preview.summary, state,
            decide: answer => { if (state === 'pending') void decide(answer); },
            dismiss: () => { if (!closed && !pending) context.show(null); },
        });
    }
    function decision(item: NativeRequest, approved: boolean): OneSpaceDecision {
        return {
            id: item.id, pageId: snapshot.pageId, conversationId: item.conversationId,
            oneSpaceSessionId: context.sessionId, approved,
        };
    }
    function close(refuse = true) {
        closed = true;
        clearTimeout(timer);
        if (pending && refuse) void decideOneSpace(decision(pending, false));
        pending = undefined;
        // A new turn can replace the proposal without changing the visible page.
        if (action) context.publish({ type: 'bee-flow:page-cancel', version: 1, id: action.id, pageId: snapshot.pageId });
        action = undefined;
    }
    async function decide(approved: boolean) {
        const item = pending;
        if (!item || closed) return;
        const live = context.current();
        if (!live || live.conversationId !== item.conversationId) return;
        pending = undefined;
        clearTimeout(timer);
        if (!validExpiry(item.expiresAt)) return update(item, 'expired');
        update(item, 'submitting');
        const ok = await decideOneSpace(decision(item, approved));
        if (context.current()) update(item, ok ? (approved ? 'completed' : 'declined') : 'failed');
    }
    function offer(request: NativeRequest) {
        received = true;
        pending = request;
        update(request, 'pending');
        timer = setTimeout(() => {
            pending = undefined;
            update(request, 'expired');
        }, Math.max(0, request.expiresAt - Date.now()));
    }
    function receive(event: PageEvent, data: unknown) {
        const current = context.current();
        if (closed || !current) return;
        if (event === 'onespace_confirm' && !snapshot.screenOnly && !received) {
            const request = nativeRequest(data, snapshot, current.conversationId);
            if (request) offer(request);
        }
        if (event === 'onespace_action' && !sent) {
            const proposal = pageAction(data, snapshot, current.page, current.conversationId);
            if (!proposal) return;
            sent = true;
            action = { id: proposal.message.id, label: proposal.label, summary: [] };
            context.publish(proposal.message);
        }
    }
    function result(raw: unknown) {
        if (!action || closed || !context.current()) return;
        if (!oneSpaceRecord(raw, ['type', 'version', 'id', 'pageId', 'status'])) return;
        if (raw.id !== action.id || raw.pageId !== snapshot.pageId) return;
        if (typeof raw.status !== 'string' || !Object.hasOwn(outcomes, raw.status)) return;
        if (!received) update(action, outcomes[raw.status as keyof typeof outcomes]);
        action = undefined;
    }
    const turn: PageTurn = { sessionId: context.sessionId, conversationId: context.conversationId, receive };
    return { turn, result, close, rescan: () => false };
}
