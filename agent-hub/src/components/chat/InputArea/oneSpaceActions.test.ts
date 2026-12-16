import { afterEach, describe, expect, it, vi } from 'vitest';
import { oneSpacePage, type InteractivePage } from '@/utils/oneSpacePage';
import { createPageTurn, type Approval } from './oneSpaceActions';

const page: InteractivePage = {
    app: 'new_nextcloud_app', pageId: 'page_1', label: 'New app', approval: 'always', sections: [],
    controls: [
        { id: 'c1', kind: 'focus', label: 'First field' },
        { id: 'c2', kind: 'fill', label: 'Filter' },
        { id: 'c3', kind: 'activate', label: 'Open' },
    ],
};
const sessionId = 'c'.repeat(32);
const conversationId = 'chat-1';
const action = {
    id: 'a'.repeat(32), pageId: page.pageId, controlId: 'c2', kind: 'fill', value: 'Monday',
    label: 'Filter', requiresApproval: false, conversationId,
};
function confirmation() {
    return {
        id: 'b'.repeat(32), pageId: page.pageId, conversationId, label: 'Create a task', name: 'nextcloud_create_task',
        summary: ['List: New project', 'Title: Two tickets'], expiresAt: Date.now() + 300000,
    };
}
function start(snapshot = page) {
    const current = vi.fn(() => ({ page: snapshot, conversationId }));
    const publish = vi.fn();
    const show = vi.fn<(approval: Approval | null) => void>();
    const instance = createPageTurn(snapshot, { current, publish, show, conversationId, sessionId });
    return { ...instance, current, publish, show, preview: () => show.mock.lastCall?.[0] };
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('Visible OneSpace controls', () => {
    it('requires v2 opt-in and defaults to approval for new apps', () => {
        expect(oneSpacePage(page)).toBeNull();
        expect(oneSpacePage({ ...page, approval: undefined }, true)).toEqual(page);
        expect(oneSpacePage({ ...page, controls: [] }, true)).toEqual({ ...page, controls: [] });
    });

    it('never promotes screen-only sharing to native tools on unsupported versions', () => {
        const restricted = { ...page, screenOnly: true };
        expect(oneSpacePage(restricted)).toBeNull();
        expect(oneSpacePage(restricted, true)).toBeNull();
        expect(oneSpacePage(restricted, false, true)).toBeNull();
        expect(oneSpacePage(restricted, true, true)).toEqual(restricted);
        expect(oneSpacePage({ ...restricted, controls: [] }, true, true)).toEqual({ ...restricted, controls: [] });
        expect(oneSpacePage({ ...restricted, pageId: undefined }, true, true)).toBeNull();
    });

    it.each([null, 'true', 1, false, undefined])('rejects invalid screen permissions %#', screenOnly => {
        expect(oneSpacePage({ ...page, screenOnly }, true, true)).toBeNull();
    });

    it.each([
        { pageId: '' }, { pageId: '../mail' }, { controls: null }, { controls: undefined },
        { controls: [page.controls[0], page.controls[0]] }, { controls: [{ ...page.controls[0], kind: 'navigate' }] },
        { controls: Array.from({ length: 51 }, (_, n) => ({ ...page.controls[0], id: String(n) })) },
        { controls: [{ ...page.controls[0], selector: '#example' }] }, { approval: 'never' },
        { controls: [{ ...page.controls[0], label: 'https://other.invalid' }] },
        { controls: [{ ...page.controls[0], label: 'n'.repeat(101) }] },
    ])('refuses non-addressable or unsafe pages %#', fields => {
        expect(oneSpacePage({ ...page, ...fields }, true)).toBeNull();
    });

    it.each([
        { id: '?' }, { controlId: '#button' }, { controlId: 'c1' }, { controlId: 'old' }, { kind: 'focus' },
        { pageId: 'other' }, { conversationId: 'chat-2' }, { label: 'Changed' }, { requiresApproval: 'false' },
        { value: '   ' }, { value: true }, { value: 'x'.repeat(501) }, { value: 'first\nsecond' },
        { value: 'one\u2028two' }, { value: 'https://other.invalid' }, { value: 'javascript:example' },
        { value: 'sample@example.invalid' }, { value: 'one\u200etwo' }, { value: 'a'.repeat(48) }, { value: '1 < 3' },
        { value: '<input>' }, { url: '/go' }, { script: 'anything' }, { selector: 'button' },
    ])('does not forward an invalid or mismatched action %#', fields => {
        const { turn, publish } = start();
        turn.receive('onespace_action', { ...action, ...fields });
        expect(publish).not.toHaveBeenCalled();
    });

    it('checks both the submitted and current controls, then publishes one minimal message', () => {
        const { turn, publish, current, result, preview } = start();
        current.mockReturnValueOnce({ conversationId, page: { ...page, controls: [] } });
        turn.receive('onespace_action', action);
        expect(publish).not.toHaveBeenCalled();
        turn.receive('onespace_action', action);
        turn.receive('onespace_action', action);
        expect(publish.mock.calls).toEqual([[{
            type: 'bee-flow:page-action', version: 1, id: action.id, pageId: page.pageId,
            controlId: 'c2', kind: 'fill', value: 'Monday', requiresApproval: true,
        }]]);
        const ack = { id: action.id, pageId: page.pageId, status: 'applied' };
        for (const patch of [{ pageId: 'other' }, { id: 'other' }, { status: 'invalid' }, { text: 'extra' }]) {
            result({ ...ack, ...patch });
        }
        expect(preview()).toBeUndefined();
        result(ack);
        result({ ...ack, status: 'failed' });
        expect(preview()).toMatchObject({ state: 'completed', label: 'Filter' });
    });

    it('never cancels an acknowledged control or replaces its pending native review', () => {
        const { turn, publish, result, close, preview } = start();
        turn.receive('onespace_action', action);
        const request = confirmation();
        turn.receive('onespace_confirm', request);
        result({ id: action.id, pageId: action.pageId, status: 'applied' });
        expect(preview()).toMatchObject({ state: 'pending', id: request.id });
        close(false);
        expect(publish).toHaveBeenCalledTimes(1);
    });

    it.each([true, false])('honours safe mode while retaining server-required checks (%s)', requiresApproval => {
        const { turn, publish } = start({ ...page, approval: 'safe' });
        const { value: _value, ...focus } = { ...action, kind: 'focus', controlId: 'c1', label: 'First field', requiresApproval };
        turn.receive('onespace_action', focus);
        expect(publish).toHaveBeenCalledWith(expect.objectContaining({ requiresApproval }));
        expect(publish.mock.calls[0][0]).not.toHaveProperty('value');
    });
});

describe('Native Nextcloud review', () => {
    it.each([
        { askApproval: true }, { askApproval: false }, { id: 'unknown' }, { conversationId: 'theirs' }, { pageId: 'old' }, { name: 'another_action' },
        { args: { text: 'private' } }, { expiresAt: -1 }, { expiresAt: Number.MAX_SAFE_INTEGER },
        { summary: ['https://untrusted.invalid'] }, { summary: ['<html>'] }, { summary: ['n'.repeat(301)] },
        { summary: [] }, { summary: Array(9).fill('extra') },
    ])('never offers an unsafe or stale request %#', fields => {
        const { turn, publish, show } = start();
        turn.receive('onespace_confirm', { ...confirmation(), ...fields });
        expect(show).not.toHaveBeenCalled();
        expect(publish).not.toHaveBeenCalled();
    });

    it('does not claim completion on failure and consumes the decision before awaiting the response', async () => {
        const network = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ error: 'unavailable' }, { status: 409 }));
        const { turn, show, preview, publish } = start({ ...page, approval: 'safe' });
        turn.receive('onespace_confirm', confirmation());
        const view = preview();
        expect(view?.state).toBe('pending');
        expect(network).not.toHaveBeenCalled();
        view?.decide(true);
        view?.decide(true);
        turn.receive('onespace_confirm', confirmation());
        await vi.waitFor(() => expect(preview()?.state).toBe('failed'));
        expect(show).toHaveBeenCalledTimes(3);
        expect(network).toHaveBeenCalledTimes(1);
        expect(publish).not.toHaveBeenCalled();
    });

    it('expires locally and rejects stale clicks', async () => {
        vi.useFakeTimers();
        const network = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}));
        const { turn, preview } = start();
        turn.receive('onespace_confirm', confirmation());
        const view = preview();
        vi.advanceTimersByTime(300001);
        view?.decide(true);
        expect(preview()?.state).toBe('expired');
        expect(network).not.toHaveBeenCalled();
    });
});
