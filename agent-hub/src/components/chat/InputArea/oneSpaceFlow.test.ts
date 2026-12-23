import { afterEach, describe, expect, it, vi } from 'vitest';
import { oneSpacePage, takeOneSpacePage, type InteractivePage } from '@/utils/oneSpacePage';
import { attachSession, clearSession, replacePage, sendFromPage, suspendPage } from './oneSpaceSession';
import type { Approval } from './oneSpaceChecks';

const teams: InteractivePage = {
    app: 'circles', label: 'Teams', pageId: 'teams-1', flow: true, screenOnly: true, approval: 'always',
    controls: [{ kind: 'activate', id: 'c1', label: 'Create a team' }], sections: [],
};
const dialog: InteractivePage = {
    ...teams, pageId: 'dialog-2', title: 'New team',
    controls: [{ kind: 'fill', id: 'c1', label: 'Team name' }],
};
const filled: InteractivePage = {
    ...dialog, pageId: 'details-3', controls: [{ kind: 'activate', id: 'c1', label: 'Create' }],
};
const owner = { userId: 's1', conversationId: 'chat-1', tools: true, screenSupport: true, flowSupport: true };
const talk: InteractivePage = {
    app: 'spreed', label: 'Talk', pageId: 'chat-1', flow: true, approval: 'remember',
    controls: [], sections: [],
};
const receipt = (id: string, pageId: string, nextPageId?: string) => ({
    type: 'onespace:page-action-result', version: 1, id, pageId, status: 'applied', ...(nextPageId ? { nextPageId } : {}),
});
function control(page: InteractivePage, id: string) {
    const { id: controlId, label, kind } = page.controls[0];
    return { id, pageId: page.pageId, controlId, label, kind, requiresApproval: true, conversationId: owner.conversationId,
        ...(kind === 'fill' ? { value: 'Design' } : {}) };
}
function native(id: string, page = talk, name = 'nextcloud_talk_send_message') {
    return {
        id: id.repeat(32), pageId: page.pageId, conversationId: owner.conversationId, expiresAt: Date.now() + 100000,
        name, label: 'Send a Talk message', summary: ['Room: Example', 'Text: Synthetic test ' + id],
    };
}

function panel(page: InteractivePage = teams) {
    const frame = document.createElement('iframe');
    const publish = vi.fn();
    const trusted = vi.fn(() => true);
    let view: Approval | null = null;
    const client = { publish, trusted, show: (value: { approval: Approval | null } | null) => { view = value?.approval ?? null; } };
    const session = attachSession(frame, owner, client)!;
    const replace = (context: unknown, paused = false) => replacePage(frame, session, {
        context, id: 'new-page', ...(paused ? { suspended: true } : {}),
    });
    function start() {
        const input: object = [];
        const take = () => takeOneSpacePage(input)!.tools!;
        let bound!: ReturnType<typeof take>;
        sendFromPage(session, input, () => { bound = take(); });
        return bound;
    }
    const result = (value: unknown) => session.action?.result(value);
    const change = (newOwner: typeof owner) => attachSession(frame, newOwner, client);
    const actions = () => publish.mock.calls.map(([m]) => m).filter(m => m.type === 'bee-flow:page-action');
    replace(page);
    return { session, start, actions, publish, trusted, replace, result, change, approval: () => view };
}

const accepted = () => Response.json({ status: 'accepted' });
const completed = () => Response.json({ ok: true, status: 'completed' });
function mockRequests(respond: () => Response = accepted) {
    const network = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respond());
    const body = (n: number) => JSON.parse(String(network.mock.calls[n][1]?.body));
    return { network, body };
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('Negotiated streaming page actions', () => {
    it('suspends page grants before a new proof and requires a fresh host context', () => {
        const { session, start, replace } = panel();
        start();
        session.grants.add('grant');
        suspendPage(session);
        expect(session.page).toBeNull();
        expect(session.grants.size).toBe(0);
        expect(session.action).toBeUndefined();
        expect(session.sharing).toBe(false);
        replace(dialog);
        expect(session.page).toEqual(dialog);
    });

    it.each(['always', 'safe', 'remember', 'all'])('preserves %s with all three capabilities', approval => {
        const page = { ...teams, approval };
        expect(oneSpacePage(page, true, true, true)).toEqual(page);
        expect(oneSpacePage(page, true, true)).toBeNull();
        expect(oneSpacePage(page, true, false, true)).toBeNull();
        expect(oneSpacePage(page, false, true, true)).toBeNull();
    });

    it.each([undefined, null, false, 1, 'true'])('rejects invalid opt-in %#', flow => {
        expect(oneSpacePage({ ...teams, flow }, true, true, true)).toBeNull();
    });

    it.each(['remember', 'all'])('never grants %s on a legacy page', approval => {
        const { flow: _flow, ...old } = teams;
        expect(oneSpacePage({ ...old, approval }, true, true, true)).toBeNull();
    });

    it('can open, fill and confirm a Teams dialog from one question, without native access', async () => {
        const { network, body } = mockRequests();
        const p = panel();
        const turn = p.start();
        const pages = [teams, dialog, filled];
        const ids = ['a', 'b', 'c'];
        for (const [i, page] of pages.entries()) {
            const id = ids[i];
            const next = pages[i + 1];
            turn.receive('onespace_confirm', native('f', page));
            expect(p.approval()?.state).not.toBe('pending');
            turn.receive('onespace_action', control(page, id));
            turn.receive('onespace_action', control(page, id));
            expect(p.actions()).toHaveLength(i + 1);
            expect(p.actions()[i]).toEqual({
                type: 'bee-flow:page-action', version: 1, id, pageId: page.pageId, controlId: 'c1',
                kind: page.controls[0].kind, requiresApproval: true, ...(i === 1 ? { value: 'Design' } : {}),
            });
            if (next) p.replace(next);
            p.result(receipt(id, page.pageId, next?.pageId));
            p.result(receipt(id, page.pageId, next?.pageId));
            expect(network).toHaveBeenCalledTimes(i + 1);
            expect(String(network.mock.calls[i][0])).toMatch(/\/ai\/chat\/direct\/onespace\/result$/);
            expect(network.mock.calls[i][1]).toMatchObject({ method: 'POST', cache: 'no-store' });
            expect(body(i)).toEqual({
                id, pageId: page.pageId, status: 'applied', conversationId: owner.conversationId,
                oneSpaceSessionId: turn.sessionId, ...(next ? { oneSpacePage: next } : {}),
            });
            await vi.waitFor(() => expect(p.approval()).toMatchObject({ id, state: 'completed' }));
        }
        turn.receive('onespace_action', control(filled, 'later'));
        expect(p.actions()).toHaveLength(3);
        expect(network).toHaveBeenCalledTimes(3);
    });

    it('requires a new scan even when a page ID remains the same', async () => {
        const { body } = mockRequests();
        const p = panel();
        const turn = p.start();
        const next = { ...dialog, pageId: teams.pageId };
        turn.receive('onespace_action', control(teams, 'a'));
        p.replace(next);
        p.result(receipt('a', teams.pageId, teams.pageId));
        expect(body(0).oneSpacePage).toEqual(next);
        await vi.waitFor(() => expect(p.approval()?.state).toBe('completed'));
        turn.receive('onespace_action', control(teams, 'old'));
        turn.receive('onespace_action', control(next, 'b'));
        expect(p.actions().map(m => m.id)).toEqual(['a', 'b']);
    });

    it('does not lose an early next SSE frame or replay an old ID while awaiting receipt acceptance', async () => {
        let reply!: (response: Response) => void;
        const { network } = mockRequests();
        network.mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }));
        const p = panel();
        const turn = p.start();
        turn.receive('onespace_action', control(teams, 'a'));
        p.replace(dialog);
        p.result(receipt('a', teams.pageId, dialog.pageId));
        turn.receive('onespace_action', control(teams, 'stray'));
        turn.receive('onespace_action', control(dialog, 'a'));
        turn.receive('onespace_action', control(dialog, 'b'));
        expect(p.actions()).toHaveLength(1);
        reply(accepted());
        await vi.waitFor(() => expect(p.actions()).toHaveLength(2));
        expect(p.actions()[1]).toMatchObject({ id: 'b', value: 'Design' });
        turn.end?.();
        expect(p.publish).toHaveBeenCalledWith({ type: 'bee-flow:page-cancel', version: 1, id: 'b', pageId: dialog.pageId });
        expect(network).toHaveBeenCalledTimes(2);
    });

    it.each([409, 410, 500, 201, 200])('discards any queued work on a rejected or malformed receipt %s', async status => {
        mockRequests(() => Response.json({ status: status === 200 ? 'other' : 'accepted' }, { status }));
        const p = panel();
        const turn = p.start();
        turn.receive('onespace_action', control(teams, 'a'));
        p.replace(dialog);
        p.result(receipt('a', teams.pageId, dialog.pageId));
        turn.receive('onespace_action', control(dialog, 'b'));
        await vi.waitFor(() => expect(p.approval()?.state).toBe('failed'));
        turn.receive('onespace_action', control(dialog, 'c'));
        expect(p.actions()).toHaveLength(1);
    });

    it.each(['denied', 'busy', 'stale', 'failed'])('reports %s once and stops', async status => {
        const { network, body } = mockRequests();
        const p = panel();
        const turn = p.start();
        turn.receive('onespace_action', control(teams, 'a'));
        p.result({ ...receipt('a', teams.pageId), status });
        await vi.waitFor(() => expect(p.approval()).toBeTruthy());
        turn.receive('onespace_action', control(teams, 'b'));
        expect(p.actions()).toHaveLength(1);
        expect(network).toHaveBeenCalledTimes(1);
        expect(body(0)).toMatchObject({ status, id: 'a' });
        expect(body(0)).not.toHaveProperty('oneSpacePage');
    });

    it.each([null, 'unseen', 'previous'])('requires the exact fresh page before another action %#', mode => {
        const { network, body } = mockRequests();
        const p = panel();
        p.start().receive('onespace_action', control(teams, 'a'));
        if (mode) p.replace(dialog);
        p.result(receipt('else', teams.pageId, dialog.pageId));
        p.result({ ...receipt('a', teams.pageId, dialog.pageId), selector: 'button' });
        expect(network).not.toHaveBeenCalled();
        p.result(receipt('a', teams.pageId, mode || dialog.pageId));
        expect(body(0).status).toBe('stale');
        expect(body(0)).not.toHaveProperty('oneSpacePage');
    });

    it.each([{ app: 'another' }, { approval: 'all' }, { screenOnly: undefined }, { flow: undefined }])('cancels a changed app or permission %#', change => {
        const { network, body } = mockRequests();
        const p = panel();
        const turn = p.start();
        turn.receive('onespace_action', control(teams, 'a'));
        p.replace({ ...dialog, ...change });
        p.result(receipt('a', teams.pageId, dialog.pageId));
        turn.receive('onespace_action', control(dialog, 'b'));
        expect(p.actions()).toHaveLength(1);
        expect(network).toHaveBeenCalledTimes(1);
        expect(body(0).status).toBe('stale');
        expect(body(0)).not.toHaveProperty('oneSpacePage');
    });

    it('closes on an unrelated same-app navigation without the matching receipt', () => {
        vi.useFakeTimers();
        const { body } = mockRequests();
        const p = panel();
        const turn = p.start();
        turn.receive('onespace_action', control(teams, 'a'));
        p.replace(dialog);
        vi.advanceTimersByTime(800);
        p.result(receipt('a', teams.pageId, dialog.pageId));
        turn.receive('onespace_action', control(dialog, 'b'));
        expect(body(0).status).toBe('stale');
        expect(p.actions()).toHaveLength(1);
    });
});

describe('An explicitly offered app switch within a live turn', () => {
    const home: InteractivePage = {
        ...teams, pageId: 'home-1', app: 'home', label: 'Home', approval: 'all',
        controls: [{ kind: 'activate', id: 'nav_calendar', label: 'App openen · Agenda' }],
    };
    const calendar: InteractivePage = {
        ...home, pageId: 'calendar-1', app: 'calendar', label: 'Agenda',
        controls: [{ kind: 'activate', id: 'new', label: 'Open new event' }],
    };

    it.each(['calendar', 'beeflow_agenda'])('continues in %s only after the new page and the old action receipt are bound', async app => {
        let accept!: (response: Response) => void;
        const { network, body } = mockRequests();
        network.mockImplementationOnce(() => new Promise(resolve => { accept = resolve; }));
        const target = { ...calendar, app };
        const source = { ...home, controls: [{ ...home.controls[0], id: 'nav_' + app,
            label: app === 'calendar' ? 'Open app · Calendar' : 'App openen · Agenda' }] };
        const p = panel(source);
        const turn = p.start();
        turn.receive('onespace_action', { ...control(source, 'open'), requiresApproval: false });
        expect(p.actions()[0]).toMatchObject({ controlId: 'nav_' + app, requiresApproval: false });
        p.replace(target);
        expect(network).not.toHaveBeenCalled();
        p.result(receipt('open', source.pageId, target.pageId));
        expect(body(0)).toEqual({ id: 'open', pageId: source.pageId, conversationId: owner.conversationId,
            oneSpaceSessionId: turn.sessionId, status: 'applied', oneSpacePage: target });
        turn.receive('onespace_action', control(source, 'old'));
        turn.receive('onespace_confirm', native('b', target));
        turn.receive('onespace_action', control(target, 'create'));
        expect(p.actions()).toHaveLength(1);
        accept(accepted());
        await vi.waitFor(() => expect(p.actions()).toHaveLength(2));
        expect(p.actions()[1]).toMatchObject({ id: 'create', controlId: 'new', pageId: target.pageId });
        const dialog = { ...target, pageId: 'new-event' };
        p.replace(dialog);
        p.result(receipt('create', target.pageId, dialog.pageId));
        expect(body(1)).toMatchObject({ pageId: target.pageId, oneSpacePage: dialog, status: 'applied' });
        expect(network).toHaveBeenCalledTimes(2);
    });

    it('never sends reserved launcher IDs for a restricted app, a self-switch or an invalid control', () => {
        const { network } = mockRequests();
        const blocked = ['assistant', 'settings', 'personal', 'ADMIN', 'passwords', 'password', 'passman', 'app_api', 'app_api_secret',
            'BeeFlow', 'bee_flow', 'beeflow_link', 'beeflow_native', 'login', 'logout', 'security', 'oauth', 'oauth2', 'auth', 'authorize', 'recovery',
            'token', 'tokens', 'credentials', 'twofactor', 'resetpassword', 'home', 'HOME', ''];
        for (const change of [
            ...blocked.map(name => ({ id: 'nav_' + name })),
            { label: 'Open dialog' }, { label: 'App openen ·' }, { kind: 'focus' as const }, { kind: 'fill' as const },
        ]) {
            const page = { ...home, controls: [{ ...home.controls[0], ...change }] };
            const p = panel(page);
            p.start().receive('onespace_action', control(page, 'a'));
            expect(p.actions()).toHaveLength(0);
        }
        expect(network).not.toHaveBeenCalled();
    });

    it.each(['other', 'same', 'reuse', 'overlap', 'repeat', 'gap', 'stop', 'mode', 'scope', 'chat',
        'no-page', 'no-next-id', 'wrong-id', 'timeout'])('stops a switch on %s and never forwards another page', mode => {
        vi.useFakeTimers();
        const { network, body } = mockRequests();
        const p = panel(home);
        const turn = p.start();
        turn.receive('onespace_action', control(home, 'go'));
        if (mode === 'other') p.replace({ ...calendar, app: 'files' });
        if (mode === 'same') p.replace({ ...home, pageId: 'home-2' });
        if (mode === 'reuse') p.replace({ ...calendar, pageId: home.pageId });
        if (mode === 'overlap') turn.receive('onespace_action', control(home, 'second'));
        if (mode === 'gap') p.replace(null, true);
        if (mode === 'stop') p.replace(null);
        if (mode === 'mode') p.replace({ ...calendar, approval: 'always' });
        if (mode === 'scope') p.replace({ ...calendar, screenOnly: undefined });
        if (mode === 'chat') p.change({ ...owner, conversationId: 'other-chat' });
        if (mode === 'repeat') p.replace(calendar);
        if (mode !== 'no-page') p.replace(calendar);
        if (mode === 'timeout') vi.advanceTimersByTime(800);
        const nextId = mode === 'no-next-id' ? undefined : mode === 'wrong-id' ? 'unseen' : calendar.pageId;
        p.result(receipt('go', home.pageId, nextId));
        turn.receive('onespace_action', control(calendar, 'later'));
        expect(p.actions()).toHaveLength(1);
        expect(network).toHaveBeenCalledOnce();
        expect(body(0)).toMatchObject({ id: 'go', status: 'stale', pageId: home.pageId });
        expect(body(0)).not.toHaveProperty('oneSpacePage');
    });

    it('does not accept an earlier app snapshot when an explicit return is requested', async () => {
        const { body } = mockRequests();
        const destination = { ...calendar, controls: [{ ...home.controls[0], id: 'nav_home', label: 'Open app · Home' }] };
        const p = panel(home);
        const turn = p.start();
        turn.receive('onespace_action', control(home, 'go'));
        p.replace(destination);
        p.result(receipt('go', home.pageId, destination.pageId));
        await vi.waitFor(() => expect(p.approval()?.state).toBe('completed'));
        turn.receive('onespace_action', control(destination, 'back'));
        p.replace(home);
        expect(body(1)).toMatchObject({ id: 'back', status: 'stale', pageId: calendar.pageId });
        expect(body(1)).not.toHaveProperty('oneSpacePage');
    });
});

describe('Native permissions bound to the frame, account, private chat and sharing scope', () => {
    it('asks each time and ignores a previous review handle', async () => {
        const { network } = mockRequests(completed);
        const p = panel({ ...talk, approval: 'always' });
        const turn = p.start();
        turn.receive('onespace_confirm', native('a'));
        const previous = p.approval()!;
        expect(previous.rememberIn).toBeUndefined();
        previous.decide(true);
        turn.receive('onespace_confirm', native('b'));
        await vi.waitFor(() => expect(p.approval()?.state).toBe('pending'));
        previous.decide(true);
        expect(network).toHaveBeenCalledTimes(1);
        p.approval()?.decide(true);
        expect(network).toHaveBeenCalledTimes(2);
    });

    it('remembers only a completed operation type, across questions and temporary app changes', async () => {
        const { network, body } = mockRequests(completed);
        const p = panel(talk);
        const turn = p.start();
        turn.receive('onespace_confirm', native('a'));
        expect(p.approval()).toMatchObject({ state: 'pending', rememberIn: 'Talk' });
        p.approval()?.decide(true);
        turn.receive('onespace_confirm', native('b'));
        await vi.waitFor(() => expect(p.approval()).toMatchObject({ state: 'completed', id: 'b'.repeat(32) }));
        expect(network).toHaveBeenCalledTimes(2);
        expect(body(1)).toEqual({ approved: true, pageId: talk.pageId, id: 'b'.repeat(32),
            conversationId: owner.conversationId, oneSpaceSessionId: turn.sessionId });
        p.start().receive('onespace_confirm', native('c'));
        await vi.waitFor(() => expect(p.approval()?.state).toBe('completed'));
        expect(network).toHaveBeenCalledTimes(3);
        p.start().receive('onespace_confirm', native('d', talk, 'nextcloud_notes_create'));
        expect(p.approval()?.state).toBe('pending');
        p.approval()?.decide(false);
        const other = { ...talk, app: 'notes', pageId: 'other' };
        p.replace(null, true);
        p.replace(other);
        p.start().receive('onespace_confirm', native('e', other));
        expect(p.approval()?.state).toBe('pending');
        p.replace(null, true);
        p.replace(talk);
        const back = p.start();
        expect(back.sessionId).toBe(turn.sessionId);
        back.receive('onespace_confirm', native('f'));
        expect(body(5)).toMatchObject({ approved: true, id: 'f'.repeat(32) });
    });

    it.each(['stopped', 'screen', 'mode', 'view', 'otherFrame'])('does not carry a remembered grant beyond %s', async type => {
        mockRequests(completed);
        const p = panel(talk);
        p.start().receive('onespace_confirm', native('a'));
        p.approval()?.decide(true);
        await vi.waitFor(() => expect(p.approval()?.state).toBe('completed'));
        if (type === 'stopped') p.replace(null);
        if (type === 'screen') p.replace({ ...talk, screenOnly: true });
        if (type === 'mode') p.replace({ ...talk, approval: 'all' });
        if (type === 'view') p.replace({ app: 'notes', label: 'Notes', sections: [] });
        p.replace(talk);
        const next = type === 'otherFrame' ? panel(talk) : p;
        next.start().receive('onespace_confirm', native('b'));
        expect(next.approval()?.state).toBe('pending');
    });

    it('automates supported changes only, never skipping the signed-in decision', async () => {
        const { network, body } = mockRequests(completed);
        const p = panel({ ...talk, approval: 'all' });
        const turn = p.start();
        turn.receive('onespace_confirm', native('a'));
        turn.receive('onespace_confirm', native('a'));
        turn.receive('onespace_confirm', native('b', talk, 'nextcloud_notes_create'));
        await vi.waitFor(() => expect(network).toHaveBeenCalledTimes(2));
        expect(body(0).approved).toBe(true);
        expect(body(1).approved).toBe(true);
        expect(network.mock.calls.every(([url]) => String(url).endsWith('/onespace/decision'))).toBe(true);
        turn.receive('onespace_confirm', native('c', talk, 'nextcloud_new_operation'));
        expect(p.approval()).toMatchObject({ state: 'pending', rememberIn: undefined });
    });

    it('does not remember a refusal or a failed change', async () => {
        mockRequests(() => Response.json({}, { status: 409 }));
        const p = panel(talk);
        for (const id of ['a', 'b']) {
            p.start().receive('onespace_confirm', native(id));
            expect(p.approval()?.state).toBe('pending');
            p.approval()?.decide(id === 'a');
            await vi.waitFor(() => expect(p.approval()?.state).toBe('failed'));
        }
    });

    it('discards a late successful decision and queued change when sharing stops', async () => {
        let reply!: (response: Response) => void;
        const { network } = mockRequests(completed);
        network.mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }));
        const p = panel(talk);
        const turn = p.start();
        turn.receive('onespace_confirm', native('a'));
        p.approval()?.decide(true);
        turn.receive('onespace_confirm', native('b'));
        p.replace(null);
        p.replace(talk);
        reply(completed());
        await new Promise(resolve => setTimeout(resolve, 0));
        p.start().receive('onespace_confirm', native('c'));
        expect(network).toHaveBeenCalledOnce();
        expect(p.approval()?.state).toBe('pending');
    });

    it('does not automatically approve if the document is no longer visible', () => {
        const { network } = mockRequests(completed);
        const p = panel({ ...talk, approval: 'all' });
        const turn = p.start();
        vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        turn.receive('onespace_confirm', native('a'));
        expect(network).not.toHaveBeenCalled();
    });

    it('does not act when the frame, user, session or private chat is gone', () => {
        const { network } = mockRequests(completed);
        const p = panel(talk);
        const turn = p.start();
        turn.receive('onespace_confirm', native('a'));
        const old = p.approval();
        p.trusted.mockReturnValue(false);
        old?.decide(true);
        p.trusted.mockReturnValue(true);
        p.change({ ...owner, userId: 'different' });
        old?.decide(true);
        turn.receive('onespace_confirm', native('b'));
        expect(network).not.toHaveBeenCalled();
        const q = panel(talk);
        q.start().receive('onespace_confirm', native('c'));
        const pending = q.approval();
        clearSession(q.session);
        pending?.decide(true);
        expect(network).toHaveBeenCalledTimes(1);
        expect(JSON.parse(String(network.mock.calls[0][1]?.body)).approved).toBe(false);
    });
});

describe('Explicit review inside a live turn', () => {
    it.each(['all', 'remember', 'always', 'safe'] as const)('honours the stricter review flag for each %s control', approval => {
        for (const kind of ['activate', 'focus', 'fill'] as const) {
            for (const requiresApproval of [true, false]) {
                const page = { ...teams, approval, controls: [{ kind, id: 'c1', label: 'Selection' }] };
                const p = panel(page);
                const turn = p.start();
                const data = { ...control(page, 'a'), requiresApproval };
                turn.receive('onespace_action', { ...data, askApproval: true });
                turn.receive('onespace_action', { ...data, requiresApproval: 'false' });
                turn.receive('onespace_action', { ...data, requiresApproval: undefined });
                expect(p.actions()).toEqual([]);
                turn.receive('onespace_action', data);
                const review = requiresApproval || approval === 'always' || (approval === 'safe' && kind === 'activate');
                expect(p.actions()).toHaveLength(1);
                expect(p.actions()[0].requiresApproval).toBe(review);
            }
        }
    });

    it.each([undefined, null, false, 1, 0, 'true', [], {}])('refuses invalid native askApproval %# without executing', askApproval => {
        const { network } = mockRequests(completed);
        const p = panel({ ...talk, approval: 'all' });
        const turn = p.start();
        turn.receive('onespace_confirm', { ...native('a'), askApproval });
        turn.receive('onespace_confirm', { ...native('b'), askApproval: true, approved: true });
        turn.receive('onespace_confirm', { ...native('c'), askApproval: true, conversationId: 'other' });
        expect(p.approval()).toBeNull();
        expect(network).not.toHaveBeenCalled();
    });

    it('can decline a requested native review even with Full access', async () => {
        const { network, body } = mockRequests(() => Response.json({ ok: true, status: 'declined' }));
        const p = panel({ ...talk, approval: 'all' });
        const turn = p.start();
        const forced = { ...native('a'), askApproval: true };
        turn.receive('onespace_confirm', forced);
        turn.receive('onespace_confirm', native('a'));
        expect(network).not.toHaveBeenCalled();
        const review = p.approval()!;
        expect(review).toMatchObject({ state: 'pending', rememberIn: undefined });
        review.decide(false);
        review.decide(true);
        await vi.waitFor(() => expect(p.approval()?.state).toBe('declined'));
        turn.receive('onespace_confirm', native('b'));
        expect(network).toHaveBeenCalledOnce();
        expect(body(0)).toEqual({ approved: false, id: forced.id, pageId: talk.pageId,
            conversationId: owner.conversationId, oneSpaceSessionId: turn.sessionId });
    });

    it('does not create a grant from a one-off approval and can ask again over an existing grant', async () => {
        const { network, body } = mockRequests(completed);
        const p = panel(talk);
        const turn = p.start();
        turn.receive('onespace_confirm', { ...native('a'), askApproval: true });
        const once = p.approval()!;
        expect(once).toMatchObject({ state: 'pending', rememberIn: undefined });
        once.decide(true);
        turn.receive('onespace_confirm', native('b'));
        await vi.waitFor(() => expect(p.approval()).toMatchObject({ id: 'b'.repeat(32), state: 'pending', rememberIn: 'Talk' }));
        expect(network).toHaveBeenCalledOnce();
        p.approval()?.decide(true);
        turn.receive('onespace_confirm', { ...native('c'), askApproval: true });
        await vi.waitFor(() => expect(p.approval()).toMatchObject({ id: 'c'.repeat(32), state: 'pending', rememberIn: undefined }));
        once.decide(true);
        expect(network).toHaveBeenCalledTimes(2);
        p.approval()?.decide(true);
        await vi.waitFor(() => expect(p.approval()?.state).toBe('completed'));
        turn.receive('onespace_confirm', native('d'));
        expect(network).toHaveBeenCalledTimes(4);
        expect(body(3)).toMatchObject({ id: 'd'.repeat(32), approved: true });
    });

    it('withdraws a forced review before a delayed approval and never sends it in another user session', () => {
        const { network, body } = mockRequests(completed);
        for (const changeUser of [true, false]) {
            const p = panel({ ...talk, approval: 'all' });
            const turn = p.start();
            turn.receive('onespace_confirm', { ...native('a'), askApproval: true });
            const late = p.approval()!;
            if (changeUser) p.change({ ...owner, userId: 'other' });
            else p.replace(null);
            late.decide(true);
            turn.receive('onespace_confirm', native('b'));
        }
        expect(network).toHaveBeenCalledOnce();
        expect(body(0).approved).toBe(false);
    });

    it('does not surface even an explicit native review in a screen-only turn', () => {
        const { network } = mockRequests(completed);
        const p = panel({ ...teams, approval: 'all' });
        p.start().receive('onespace_confirm', { ...native('a', teams), askApproval: true });
        expect(p.approval()).toBeNull();
        expect(network).not.toHaveBeenCalled();
    });
});
