/**
 * selectConversation's request race, pinned end-to-end.
 *
 * The handler does two sequential awaits — the conversation GET, then the
 * workspace GET — before it commits currentConversation, the URL, the notebook
 * pane and the messages. Nothing tied those writes to "is this still the
 * conversation the user wants", so two overlapping selections committed in
 * COMPLETION order rather than click order: click B, get A, and the next send
 * (plus saveNotebook's PUT) then targets whichever id won the race.
 *
 * Driven through the real component: the deep-link prop starts conversation A's
 * load, a sidebar click starts B's, and the responses are released by hand in
 * both of the orders that matter.
 */
import { render, screen, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import AgentHub from './AgentHub';
import * as intake from './components/chat/InputArea/attachmentFiles';
import { withQueryClient } from './test/queryWrapper';
import { authFetch } from './utils/helpers';
import { setCurrentUser } from './utils/scopedStorage';
import { forgetUnsentQuestion, rememberUnsentQuestion } from './utils/unsentQuestion';

vi.mock('./utils/helpers', async (importOriginal) => {
    const actual = await importOriginal();
    return { ...actual, authFetch: vi.fn() };
});
vi.mock('./components/licensing/LicenseContext', () => ({
    useLicenseContext: () => ({ hasFeature: () => true, hasTier: () => true, tier: 'full' }),
    RequireTier: ({ children }) => children,
}));

const AGENT = { id: 'agent-1', name: 'Finance', description: '', emoji: '🐝' };
const CONV_A = { id: 'conv-a', agent_id: 'agent-1', title: 'Alpha thread', updated_at: '2026-01-02T00:00:00Z' };
const CONV_B = { id: 'conv-b', agent_id: 'agent-1', title: 'Bravo thread', updated_at: '2026-01-01T00:00:00Z' };

const msg = (text) => ({ id: text, role: 'assistant', content: text, timestamp: '2026-01-01T00:00:00Z' });

const res = (body) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body });
const ok = (body) => Promise.resolve(res(body));

/** Hand-released responses for the two conversation GETs and A's workspace GET. */
let gate;

const routes = (url) => {
    const u = String(url);
    if (u.includes('/conversations/conv-a/workspace')) return gate.workspaceA.promise;
    if (u.includes('/conversations/conv-b/workspace')) return ok({ content: 'B notebook', notebookId: 'nb-b' });
    if (u.includes('/conversations/conv-a')) return gate.convA.promise;
    if (u.includes('/conversations/conv-b')) return gate.convB.promise;
    if (u.endsWith('/agents/agent-1/conversations')) return ok([CONV_A, CONV_B]);
    // The sidebar's recent chats: every chat of the person, whichever agent.
    if (u.endsWith('/agents/conversations/all')) return ok([CONV_A, CONV_B]);
    if (u.endsWith('/agents/agent-1')) return ok(AGENT);
    if (u.includes('/agents')) return ok([AGENT]);
    // Everything else the hub polls on mount (skills, apps, webpages, …) —
    // an empty list is a valid body for all of them.
    return ok([]);
};

const deferred = () => {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    return { promise, resolve };
};

const USER = { id: 'u1', username: 'tom', permissions: ['all'], isAdmin: true };

// A positive assertion here waits for a render that is two macrotask hops and
// a fetch away. One second is enough on an idle box and not enough when 1,185
// test files share the machine, and the failure then reads as a product bug.
// The negative assertions below are still checked immediately, so a longer
// budget makes this file slower under load, never blinder.
const ARRIVES = { timeout: 15_000 };

const settle = async (fn) => {
    await act(async () => { fn(); await Promise.resolve(); });
    // TWO macrotask ticks, not one. The path under test has two sequential
    // awaits — the conversation GET, then the workspace GET — and each one
    // needs a tick to hand off. A single tick covers both only while the box
    // is idle; under load the second hop lands after the assertions and the
    // test failed on timing rather than on behaviour.
    //
    // Flushing MORE is the safe direction here, which is why this is the fix
    // rather than a bigger waitFor: every assertion that matters in this file
    // is NEGATIVE ("alpha body must not be on screen"). Extra settling gives
    // a genuine leak more room to appear, so this makes the suite stricter,
    // never more forgiving. Verified by hand-break: dropping the generation
    // guard in AgentHub still turns these tests red.
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
};

/** Mount on A's deep link, then click B's sidebar row while A is in flight. */
async function mountAndOverlapSelections() {
    // AgentHub reaches the data layer (the skill chips read through
    // api/queries), so it needs a QueryClient the way it has one in the app.
    render(withQueryClient(
        <AgentHub user={USER} currentPage="agents" onNavigate={vi.fn()}
            initialAgentId="agent-1" initialConversationId="conv-a" />,
    ));
    await waitFor(() => expect(
        authFetch.mock.calls.some(([u]) => String(u).includes('/conversations/conv-a')),
    ).toBe(true), ARRIVES);

    await userEvent.click(await screen.findByText('Bravo thread', {}, ARRIVES));
    await waitFor(() => expect(
        authFetch.mock.calls.some(([u]) => String(u).includes('/conversations/conv-b')),
    ).toBe(true), ARRIVES);
}

beforeEach(() => {
    forgetUnsentQuestion(USER.id);
    gate = { convA: deferred(), convB: deferred(), workspaceA: deferred() };
    window.history.replaceState({}, '', '/');
    authFetch.mockReset();
    authFetch.mockImplementation(routes);
});

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('AgentHub — selectConversation request sequencing', () => {
    it('does not send a mobile agent link draft to direct chat while the agent list is loading', async () => {
        vi.stubGlobal('innerWidth', 390);
        const catalogue = deferred();
        authFetch.mockImplementation(url => String(url).endsWith('/agents/categories') ? catalogue.promise : routes(url));
        window.history.replaceState({ hub: true }, '', '/app/a/agent-1');
        render(withQueryClient(<AgentHub user={USER} currentPage="agents" onNavigate={vi.fn()} initialAgentId={AGENT.id} />));
        const composer = () => within(screen.getByTestId('chat-input-form'));
        await screen.findByTestId('chat-input-form', {}, ARRIVES);
        await userEvent.type(composer().getByRole('textbox'), 'For Finance{Enter}');
        expect(composer().getByRole('textbox')).toHaveValue('For Finance');
        expect(composer().getByTestId('send-message-button')).toBeDisabled();
        expect(authFetch.mock.calls.some(([url]) => String(url).endsWith('/ai/chat/direct/stream'))).toBe(false);
        await settle(() => catalogue.resolve(res([])));
        await waitFor(() => expect(composer().getByTestId('send-message-button')).toBeEnabled(), ARRIVES);
        expect(composer().getByRole('textbox')).toHaveValue('For Finance');
        expect(window.location.pathname).toBe('/app/a/agent-1');
    });

    it.each(['direct', 'agent'])('guards the mobile composer until a failed initial %s link is replaced', async mode => {
        vi.stubGlobal('innerWidth', 390);
        const catalogue = deferred();
        authFetch.mockImplementation(url => String(url).endsWith('/agents/categories') ? catalogue.promise : routes(url));
        const direct = mode === 'direct';
        const initial = direct ? { initialDirectConvId: CONV_A.id }
            : { initialAgentId: AGENT.id, initialConversationId: CONV_A.id };
        const path = direct ? '/app/d/conv-a' : '/app/a/agent-1/conv-a';
        window.history.replaceState({ hub: true }, '', path);
        render(withQueryClient(<AgentHub user={USER} currentPage="agents" onNavigate={vi.fn()} {...initial} />));
        const composer = () => within(screen.getByTestId('chat-input-form'));
        await screen.findByTestId('chat-input-form', {}, ARRIVES);
        await userEvent.type(composer().getByRole('textbox'), 'Unsent question');
        expect(composer().getByTestId('send-message-button')).toBeDisabled();
        expect(authFetch.mock.calls.some(([url]) => String(url).endsWith('/conversations/conv-a'))).toBe(false);
        await settle(() => catalogue.resolve(res([])));
        await waitFor(() => expect(authFetch.mock.calls.some(([url]) => String(url).endsWith('/conversations/conv-a'))).toBe(true), ARRIVES);
        expect(composer().getByTestId('send-message-button')).toBeDisabled();
        expect(window.location.pathname).toBe(path);
        await settle(() => gate.convA.resolve({ ...res({}), status: 503, ok: false }));
        await waitFor(() => expect(composer().getByTestId('send-message-button')).toBeEnabled(), ARRIVES);
        expect(window.location.pathname).toBe(direct ? '/app' : '/app/a/agent-1');
        expect(composer().getByRole('textbox')).toHaveValue('Unsent question');
    });

    it.each(['direct', 'agent'])('keeps a restored unanswered question when the initial %s detail arrives', async mode => {
        setCurrentUser(USER.id);
        rememberUnsentQuestion('Question left unanswered');
        setCurrentUser(null);
        const initial = mode === 'direct' ? { initialDirectConvId: CONV_A.id }
            : { initialAgentId: AGENT.id, initialConversationId: CONV_A.id };
        render(withQueryClient(<AgentHub user={USER} currentPage="agents" onNavigate={vi.fn()} {...initial} />));
        await waitFor(() => expect(authFetch.mock.calls.some(([url]) => String(url).endsWith('/conversations/conv-a'))).toBe(true), ARRIVES);
        await settle(() => {
            gate.convA.resolve(res({ ...CONV_A, messages: [msg('Restored conversation')] }));
            gate.workspaceA.resolve(res({ content: '', notebookId: null }));
        });
        await screen.findByText('Restored conversation', {}, ARRIVES);
        expect(within(screen.getByTestId('chat-input-form')).getByRole('textbox')).toHaveValue('Question left unanswered');
    });

    it('discards conversation A when it settles after the newer selection B', async () => {
        await mountAndOverlapSelections();

        // B settles first and lands on screen…
        await settle(() => gate.convB.resolve(res({ ...CONV_B, messages: [msg('bravo body')] })));
        await waitFor(() => expect(screen.getByText('bravo body')).toBeInTheDocument(), ARRIVES);

        // …then A's slow responses arrive. They must be discarded wholesale.
        await settle(() => {
            gate.convA.resolve(res({ ...CONV_A, messages: [msg('alpha body')] }));
            gate.workspaceA.resolve(res({ content: 'A notebook', notebookId: 'nb-a' }));
        });

        expect(screen.getByText('bravo body')).toBeInTheDocument();
        expect(screen.queryByText('alpha body')).not.toBeInTheDocument();
        expect(window.location.pathname).toBe('/app/a/agent-1/conv-b');
    });

    it('discards A\'s late workspace + messages when B lands between A\'s two awaits', async () => {
        await mountAndOverlapSelections();

        // A's conversation GET wins the first leg — its workspace GET is now
        // in flight, and everything after that await still belongs to A.
        await settle(() => gate.convA.resolve(res({ ...CONV_A, messages: [msg('alpha body')] })));
        // B then completes end to end.
        await settle(() => gate.convB.resolve(res({ ...CONV_B, messages: [msg('bravo body')] })));
        await waitFor(() => expect(screen.getByText('bravo body')).toBeInTheDocument(), ARRIVES);

        // A's workspace finally answers. The notebook setters and the
        // setMessages behind it are gated on the same generation, so nothing
        // of A may reach the screen.
        await settle(() => gate.workspaceA.resolve(res({ content: 'A notebook', notebookId: 'nb-a' })));

        expect(screen.getByText('bravo body')).toBeInTheDocument();
        expect(screen.queryByText('alpha body')).not.toBeInTheDocument();
        expect(window.location.pathname).toBe('/app/a/agent-1/conv-b');
    });
});

describe('opening direct chats', () => {
    async function openPair() {
        const first = { id: 'existing', title: 'Private chat' };
        const next = { id: 'shared', title: 'Project discussion', project_id: 'p1', shared_scope: 'project' };
        const detail = deferred();
        const back = deferred();
        const send = vi.fn(async () => ({ ok: false, status: 413, json: async () => ({}) }));
        authFetch.mockImplementation((url, options) => {
            const path = String(url);
            if (path.endsWith('/ai/chat/direct/stream')) return send(JSON.parse(options.body));
            if (path.endsWith('/ai/direct/conversations')) return ok([first, next]);
            if (path.endsWith('/conversations/existing')) return ok({ ...first, messages: [msg('Private answer')] });
            if (path.endsWith('/conversations/shared')) return detail.promise;
            if (path.endsWith('/conversations/previous')) return back.promise;
            if (path.endsWith('/workspace')) return ok({ content: '', notebookId: null });
            return routes(url);
        });
        window.history.replaceState({ hub: true }, '', '/app/d/previous');
        window.history.pushState({ hub: true }, '', '/app/d/existing');
        render(withQueryClient(<AgentHub user={USER} currentPage="agents" onNavigate={vi.fn()} initialDirectConvId={first.id} />));
        await screen.findByText('Private answer', {}, ARRIVES);
        const pick = async () => userEvent.click(await screen.findByText(next.title, {}, ARRIVES));
        const commit = async () => {
            await settle(() => detail.resolve(res({ ...next, messages: [msg('Shared answer')] })));
            await screen.findByText('Shared answer', {}, ARRIVES);
        };
        return { pick, commit, detail, back, send };
    }

    it('scopes ready and still processing attachments to the old conversation', async () => {
        const { pick, commit, send } = await openPair();
        const file = new File(['private'], 'private.txt', { type: 'text/plain' });
        const uploader = screen.getByTestId('file-upload');
        await userEvent.upload(uploader, file);
        await screen.findByText('private.txt', {}, ARRIVES);
        const late = deferred();
        const intakeSpy = vi.spyOn(intake, 'buildAttachments').mockReturnValueOnce(late.promise);
        await userEvent.upload(uploader, new File(['late'], 'late.txt', { type: 'text/plain' }));
        expect(intakeSpy).toHaveBeenCalled();
        await pick();
        await commit();
        await settle(() => late.resolve([{ name: 'late.txt', type: 'text/plain', size: 4, content: 'late' }]));
        expect(screen.queryByText('private.txt')).toBeNull();
        expect(screen.queryByText('late.txt')).toBeNull();
        const composer = within(screen.getByTestId('chat-input-form'));
        await userEvent.type(composer.getByRole('textbox'), 'Shared message{Enter}');
        await waitFor(() => expect(send).toHaveBeenCalled(), ARRIVES);
        expect(send.mock.calls[0][0].conversationId).toBe('shared');
        expect(send.mock.calls[0][0].attachments ?? []).toEqual([]);
    });

    it('restores the displayed chat if a sidebar pick supersedes Back and then fails', async () => {
        const { pick, detail, back } = await openPair();
        const composer = within(screen.getByTestId('chat-input-form'));
        await userEvent.type(composer.getByRole('textbox'), 'Private draft');
        const popped = new Promise(resolve => window.addEventListener('popstate', resolve, { once: true }));
        await act(async () => { window.history.back(); await popped; });
        await waitFor(() => expect(composer.getByTestId('send-message-button')).toBeDisabled(), ARRIVES);
        await pick();
        await settle(() => detail.resolve({ ...res({}), status: 503, ok: false }));
        await waitFor(() => expect(composer.getByTestId('send-message-button')).toBeEnabled(), ARRIVES);
        expect(window.location.pathname).toBe('/app/d/existing');
        await settle(() => back.resolve(res({ id: 'previous', messages: [msg('Previous answer')] })));
        expect(screen.getByText('Private answer')).toBeInTheDocument();
        expect(composer.getByRole('textbox')).toHaveValue('Private draft');
    });

    it('does not go Back when picking a chat from the Agents overlay', async () => {
        const { pick, commit } = await openPair();
        await userEvent.click(await screen.findByTestId('nav-agents', {}, ARRIVES));
        await waitFor(() => expect(window.location.pathname).toBe('/app/agents'), ARRIVES);
        const back = vi.spyOn(window.history, 'back');
        await pick();
        expect(back).not.toHaveBeenCalled();
        await commit();
        expect(window.location.pathname).toBe('/app/d/shared');
    });

    it('restores the current address before enabling sends when Back cannot load its destination', async () => {
        const next = deferred();
        const original = { id: 'existing', title: 'Current chat' };
        authFetch.mockImplementation(url => {
            const path = String(url);
            if (path.endsWith('/ai/direct/conversations')) return ok([original]);
            if (path.endsWith('/conversations/existing')) return ok({ ...original, messages: [msg('Still current')] });
            if (path.endsWith('/conversations/existing/workspace')) return ok({ content: '', notebookId: null });
            if (path.endsWith('/conversations/unavailable')) return next.promise;
            return routes(url);
        });
        window.history.replaceState({ hub: true }, '', '/app/d/unavailable');
        window.history.pushState({ hub: true }, '', '/app/d/existing');
        render(withQueryClient(
            <AgentHub user={USER} currentPage="agents" onNavigate={vi.fn()} initialDirectConvId={original.id} />,
        ));
        await screen.findByText('Still current', {}, ARRIVES);
        const composer = within(screen.getByTestId('chat-input-form'));
        await userEvent.type(composer.getByRole('textbox'), 'Draft for the current chat');
        const popped = new Promise(resolve => window.addEventListener('popstate', resolve, { once: true }));
        await act(async () => { window.history.back(); await popped; });
        await waitFor(() => expect(composer.getByTestId('send-message-button')).toBeDisabled(), ARRIVES);
        expect(window.location.pathname).toBe('/app/d/unavailable');
        await settle(() => next.resolve({ ...res({}), status: 503, ok: false }));
        await waitFor(() => expect(composer.getByTestId('send-message-button')).toBeEnabled(), ARRIVES);
        expect(window.location.pathname).toBe('/app/d/existing');
        expect(composer.getByRole('textbox')).toHaveValue('Draft for the current chat');
        expect(screen.getByText('Still current')).toBeInTheDocument();
    });

    it('keeps the open conversation and its draft if the new selection fails', async () => {
        const next = deferred();
        const original = { id: 'existing', title: 'Current chat' };
        const target = { id: 'unavailable', title: 'Offline chat' };
        authFetch.mockImplementation(url => {
            const path = String(url);
            if (path.endsWith('/ai/direct/conversations')) return ok([original, target]);
            if (path.endsWith('/conversations/existing')) return ok({ ...original, messages: [msg('Original answer')] });
            if (path.endsWith('/conversations/existing/workspace')) return ok({ content: '', notebookId: null });
            if (path.endsWith('/conversations/unavailable')) return next.promise;
            return routes(url);
        });
        render(withQueryClient(
            <AgentHub user={USER} currentPage="agents" onNavigate={vi.fn()} initialDirectConvId={original.id} />,
        ));
        await screen.findByText('Original answer', {}, ARRIVES);
        const composer = within(screen.getByTestId('chat-input-form'));
        await userEvent.type(composer.getByRole('textbox'), 'Unsent draft');
        await userEvent.click(await screen.findByText(target.title, {}, ARRIVES));
        expect(composer.getByTestId('send-message-button')).toBeDisabled();
        await settle(() => next.resolve({ ...res({}), status: 503, ok: false }));
        await waitFor(() => expect(composer.getByTestId('send-message-button')).toBeEnabled(), ARRIVES);
        expect(composer.getByRole('textbox')).toHaveValue('Unsent draft');
        expect(screen.getByText('Original answer')).toBeInTheDocument();
        expect(window.location.pathname).toBe('/app/d/existing');
    });

    it.each(['detail', 'workspace'])('discards the older direct %s and sends with the selected project', async (slow) => {
        const first = deferred();
        const notebook = deferred();
        const send = vi.fn(() => Promise.resolve({ ok: false, status: 413, json: async () => ({}) }));
        const a = { id: 'direct-a', title: 'Direct alpha', project_id: 'p-a', updated_at: '2026-01-02T00:00:00Z' };
        const b = { id: 'direct-b', title: 'Direct bravo', project_id: 'p-b', updated_at: '2026-01-01T00:00:00Z' };
        const detail = row => res({ ...row, messages: [msg(row.title + ' transcript')] });
        authFetch.mockImplementation((url, options) => {
            const path = String(url);
            if (path.endsWith('/ai/chat/direct/stream')) return send(JSON.parse(options.body));
            if (path.includes('/api/projects?')) return ok([{ id: 'p-a', name: 'Project A' }, { id: 'p-b', name: 'Project B' }]);
            if (path.endsWith('/conversations/direct-a/workspace')) return notebook.promise;
            if (path.endsWith('/conversations/direct-b/workspace')) return ok({ content: '', notebookId: null });
            if (path.endsWith('/conversations/direct-a')) return first.promise;
            if (path.endsWith('/conversations/direct-b')) return Promise.resolve(detail(b));
            if (path.endsWith('/ai/direct/conversations')) return ok([a, b]);
            return routes(url);
        });
        render(withQueryClient(
            <AgentHub user={USER} currentPage="agents" onNavigate={vi.fn()} initialDirectConvId={a.id} />,
        ));
        await waitFor(() => expect(authFetch.mock.calls.some(([url]) => String(url).endsWith('/conversations/direct-a'))).toBe(true), ARRIVES);
        if (slow === 'workspace') {
            await settle(() => first.resolve(detail(a)));
            await waitFor(() => expect(authFetch.mock.calls.some(([url]) => String(url).endsWith('/conversations/direct-a/workspace'))).toBe(true), ARRIVES);
        }
        const composer = within(await screen.findByTestId('chat-input-form', {}, ARRIVES));
        await userEvent.type(composer.getByRole('textbox'), 'While waiting');
        expect(composer.getByTestId('send-message-button')).toBeDisabled();
        await userEvent.keyboard('{Enter}');
        await userEvent.click(composer.getByTestId('send-message-button'));
        expect(send).not.toHaveBeenCalled();
        expect(composer.getByRole('textbox')).toHaveValue('While waiting');
        await userEvent.click(await screen.findByText(b.title, {}, ARRIVES));
        await screen.findByText(b.title + ' transcript', {}, ARRIVES);
        await settle(() => {
            first.resolve(detail(a));
            notebook.resolve(res({ content: 'Alpha notebook', notebookId: 'old-notebook' }));
        });
        expect(screen.queryByText(a.title + ' transcript')).not.toBeInTheDocument();
        expect(screen.queryByText('Alpha notebook')).not.toBeInTheDocument();
        expect(window.location.pathname).toBe('/app/d/direct-b');
        const nextComposer = within(screen.getByTestId('chat-input-form'));
        expect(nextComposer.getByRole('textbox')).toHaveValue('');
        await userEvent.type(nextComposer.getByRole('textbox'), 'Next question');
        await userEvent.click(nextComposer.getByTestId('send-message-button'));
        await waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({
            conversationId: b.id, projectId: b.project_id, message: 'Next question',
        })), ARRIVES);
    });
});

/**
 * BFSF-453: a loaded or reloaded conversation opens at its latest message.
 *
 * The only scroll rule used to be "follow when within 300px of the bottom",
 * plus a forced scroll on SEND. A freshly loaded list sits at scrollTop 0, so
 * every conversation taller than the viewport opened at its top. jsdom has no
 * layout: the scroller's height is stubbed on the element the chat pane
 * renders its messages in, before the messages arrive.
 */
function stubScroller() {
    // The empty state is the scroller's only child until messages arrive.
    const container = screen.getByTestId('empty-chat-state').parentElement;
    let top = 0;
    Object.defineProperty(container, 'scrollHeight', { get: () => 5000, configurable: true });
    Object.defineProperty(container, 'clientHeight', { get: () => 600, configurable: true });
    Object.defineProperty(container, 'scrollTop', {
        get: () => top,
        set: (v) => { top = Math.max(0, Math.min(v, 5000)); },
        configurable: true,
    });
    return container;
}

describe('AgentHub — a loaded conversation opens at its latest message', () => {
    it('scrolls an agent conversation restored from the URL to the bottom', async () => {
        render(withQueryClient(
            <AgentHub user={USER} currentPage="agents" onNavigate={vi.fn()}
                initialAgentId="agent-1" initialConversationId="conv-a" />,
        ));
        await waitFor(() => expect(
            authFetch.mock.calls.some(([u]) => String(u).includes('/conversations/conv-a')),
        ).toBe(true), ARRIVES);
        const container = stubScroller();

        await settle(() => {
            gate.convA.resolve(res({ ...CONV_A, messages: [msg('first line'), msg('latest line')] }));
            gate.workspaceA.resolve(res({ content: '', notebookId: null }));
        });
        await waitFor(() => expect(screen.getByText('latest line')).toBeInTheDocument(), ARRIVES);

        expect(container.scrollTop).toBe(5000);
    });

    it('scrolls a direct chat restored from the URL to the bottom', async () => {
        const detail = deferred();
        authFetch.mockImplementation((url) => {
            const u = String(url);
            if (u.includes('/ai/direct/conversations/dc-1/workspace')) return ok({ content: '', notebookId: null });
            if (u.includes('/ai/direct/conversations/dc-1')) return detail.promise;
            if (u.endsWith('/ai/direct/conversations')) return ok([{ id: 'dc-1', title: 'Direct thread', updated_at: '2026-01-01T00:00:00Z' }]);
            return routes(url);
        });
        render(withQueryClient(
            <AgentHub user={USER} currentPage="agents" onNavigate={vi.fn()} initialDirectConvId="dc-1" />,
        ));
        await waitFor(() => expect(
            authFetch.mock.calls.some(([u]) => String(u).includes('/ai/direct/conversations/dc-1')),
        ).toBe(true), ARRIVES);
        const container = stubScroller();

        await settle(() => detail.resolve(res({ id: 'dc-1', messages: [msg('first line'), msg('latest line')] })));
        await waitFor(() => expect(screen.getByText('latest line')).toBeInTheDocument(), ARRIVES);

        expect(container.scrollTop).toBe(5000);
    });

    it('scrolls a direct chat picked from the sidebar to the bottom', async () => {
        const first = deferred();
        const second = deferred();
        authFetch.mockImplementation((url) => {
            const u = String(url);
            if (u.includes('/workspace')) return ok({ content: '', notebookId: null });
            if (u.includes('/ai/direct/conversations/dc-2')) return second.promise;
            if (u.includes('/ai/direct/conversations/dc-1')) return first.promise;
            if (u.endsWith('/ai/direct/conversations')) {
                return ok([
                    { id: 'dc-1', title: 'Direct thread', updated_at: '2026-01-02T00:00:00Z' },
                    { id: 'dc-2', title: 'Second thread', updated_at: '2026-01-01T00:00:00Z' },
                ]);
            }
            return routes(url);
        });
        render(withQueryClient(
            <AgentHub user={USER} currentPage="agents" onNavigate={vi.fn()} initialDirectConvId="dc-1" />,
        ));
        // Stub while the pane is still empty, then let the first chat land.
        await waitFor(() => expect(
            authFetch.mock.calls.some(([u]) => String(u).includes('/ai/direct/conversations/dc-1')),
        ).toBe(true), ARRIVES);
        const container = stubScroller();
        await settle(() => first.resolve(res({ id: 'dc-1', messages: [msg('one body')] })));
        await waitFor(() => expect(screen.getByText('one body')).toBeInTheDocument(), ARRIVES);

        // The reader is at the top when they pick the other chat.
        container.scrollTop = 0;
        await userEvent.click(await screen.findByText('Second thread', {}, ARRIVES));
        await settle(() => second.resolve(res({ id: 'dc-2', messages: [msg('two first'), msg('two latest')] })));
        await waitFor(() => expect(screen.getByText('two latest')).toBeInTheDocument(), ARRIVES);

        expect(container.scrollTop).toBe(5000);
    });
});
