import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/admin/Studio/AppStudio/studioAppsApi', () => {
    return { studioAppsApi: { getBuilderSession: vi.fn() } };
});
vi.mock('@/utils/helpers', async (importOriginal) => {
    const actual = await importOriginal();
    return { ...actual, authFetch: vi.fn() };
});

import { studioAppsApi } from '@/components/admin/Studio/AppStudio/studioAppsApi';
import { authFetch } from '@/utils/helpers';
import useAppBuilderStream, { openTurn, rateOf } from './useAppBuilderStream';

const enc = new TextEncoder();
const sse = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
function sseResponse(events) {
    const stream = new ReadableStream({
        start(controller) { controller.enqueue(enc.encode(events.join(''))); controller.close(); },
    });
    return { ok: true, status: 200, body: stream };
}

beforeEach(() => {
    vi.clearAllMocks();
    const notFound = new Error('no session');
    notFound.status = 404;
    studioAppsApi.getBuilderSession.mockRejectedValue(notFound);
});

// The film's state — what the waiting card, the engine line, the ghost cell
// and the checklist read. Same turn contract as the automation builder's hook.
describe('useAppBuilderStream — turn record, engine, tool calls, checklist', () => {
    it('opens a turn on send and fills it from builder_session / ping / round_start / prompt_progress; the first output ends the silence', async () => {
        authFetch.mockResolvedValue(sseResponse([
            sse('builder_session', { sessionId: 'bs-1', appId: 'app-1' }),
            sse('model_selected', { modelId: 'gemma-4-26b-a4b', tier: 'fast' }),
            sse('ping', {}),
            sse('ping', {}),
            sse('round_start', { iter: 0, modelId: 'gemma-4-26b-a4b', promptChars: 90000, effort: 'none', local: true, providerType: 'llamacpp' }),
            sse('prompt_progress', { iter: 0, total: 24000, cache: 20000, processed: 12000, timeMs: 800 }),
            sse('thinking_start', { partId: 'p0' }),
            sse('thinking', { delta: 'private reasoning', partId: 'p0' }),
            sse('thinking_stop', { partId: 'p0' }),
            sse('usage', { iter: 0, effort: 'none', prompt_tokens: 24000, completion_tokens: 300, timings: { prompt_n: 4000, prompt_ms: 8000, predicted_n: 300, predicted_ms: 15000 }, totals: { prompt: 24000, completion: 300 }, inputTokens: 24000, outputTokens: 300 }),
            sse('done', { appId: 'app-1', finalized: false }),
        ]));
        const { result } = renderHook(() => useAppBuilderStream({ appId: 'app-1' }));
        expect(result.current.turn).toBeNull();
        await act(async () => { await result.current.send('Build', { modelTier: 'fast' }); });
        const { turn, engine } = result.current;
        expect(turn.sentAt).toBeTypeOf('number');
        expect(turn.tier).toBe('fast');
        expect(turn.sessionAt).toBeTypeOf('number');
        expect(turn.pings).toBe(2);
        expect(turn.modelId).toBe('gemma-4-26b-a4b');
        expect(turn.promptChars).toBe(90000);
        expect(turn.local).toBe(true);
        expect(turn.providerType).toBe('llamacpp');
        expect(turn.progress).toMatchObject({ total: 24000, cache: 20000, processed: 12000, timeMs: 800 });
        expect(turn.firstEventAt).toBeTypeOf('number');
        expect(result.current.thinkingParts).toEqual([]);
        expect(JSON.stringify(result.current.messages)).not.toContain('private reasoning');
        expect(turn.phase).toBe('writing');
        // The engine line: where it runs and how fast it read/wrote this round.
        expect(engine.modelId).toBe('gemma-4-26b-a4b');
        expect(engine.local).toBe(true);
        expect(engine.readTokPerSec).toBe(500);
        expect(engine.writeTokPerSec).toBe(20);
        expect(engine.lastUsage.promptTokens).toBe(24000);
        // Explicit tier → no "Auto → Fast" badge on the bubble.
        const assistant = result.current.messages.find((m) => m.role === 'assistant');
        expect(assistant.autoSelectedTier).toBeUndefined();
        expect(assistant.usage).toEqual({ inputTokens: 24000, outputTokens: 300 });
    });

    it('an auto turn keeps the resolved-tier badge', async () => {
        authFetch.mockResolvedValue(sseResponse([
            sse('model_selected', { modelId: 'x', tier: 'thinking' }),
            sse('message', { content: 'ok' }),
            sse('done', { appId: 'app-1' }),
        ]));
        const { result } = renderHook(() => useAppBuilderStream({ appId: 'app-1' }));
        await act(async () => { await result.current.send('Build'); });
        expect(result.current.messages.find((m) => m.role === 'assistant').autoSelectedTier).toBe('thinking');
    });

    it('tool calls ride the assistant message, typed; tool_draft is the card being typed and clears when the call lands', async () => {
        authFetch.mockResolvedValue(sseResponse([
            sse('tool_draft', { iter: 0, name: 'app_add_components', chars: 80, count: 2, items: [{ kind: 'component', type: 'stat', label: 'Tot', partial: false }, { kind: 'component', type: null, label: null, partial: true }], parentId: 'sec_1' }),
            sse('tool_call', { name: 'app_add_components', ok: true, summary: 'Added 2', added: [{ id: 'c1', type: 'stat', label: 'Totaal' }, { id: 'c2', type: 'data_grid', label: null }], arguments: '{"parentId":"sec_1"}', result: '{"added":[]}' }),
            sse('tool_call', { name: 'app_set_action', ok: false, summary: 'Unknown screen', error: 'Unknown screenId "scr_x".', hint: 'Use a real id.' }),
            sse('done', { appId: 'app-1' }),
        ]));
        const seen = [];
        const { result } = renderHook(() => useAppBuilderStream({ appId: 'app-1' }));
        // Observe the draft mid-stream through a rerender-time probe.
        const unsub = setInterval(() => { if (result.current.toolDraft) seen.push(result.current.toolDraft); }, 0);
        await act(async () => { await result.current.send('Build'); });
        clearInterval(unsub);
        const assistant = result.current.messages.find((m) => m.role === 'assistant');
        expect(assistant.toolCalls).toHaveLength(2);
        expect(assistant.toolCalls[0]).toMatchObject({ name: 'app_add_components', ok: true, added: [{ id: 'c1', type: 'stat', label: 'Totaal' }, { id: 'c2', type: 'data_grid', label: null }], arguments: '{"parentId":"sec_1"}' });
        expect(assistant.toolCalls[1]).toMatchObject({ name: 'app_set_action', ok: false, error: 'Unknown screenId "scr_x".', hint: 'Use a real id.' });
        expect(result.current.messages.some((m) => m.kind === 'tool')).toBe(false, 'no separate tool items any more');
        expect(result.current.toolDraft).toBeNull();
    });

    it.each(['', 'This proposal was not saved.'])('updates only confirmed steps of the proposal (%s)', async reason => {
        authFetch.mockResolvedValue(sseResponse([
            sse('message', { content: 'The app is ready.' }),
            sse('tool_call', { name: 'app_code_edit', ok: Boolean(reason), arguments: { path: 'example' } }),
            sse('tool_call', { name: 'app_get_draft', ok: false }),
            sse('validation_errors', { errors: [], warnings: ['Only applies to the proposal'] }),
            sse('proposal_status', { clearReply: Boolean(reason), edits: [{ index: 0, name: 'app_code_edit' }, { index: 1, name: 'app_code_edit' }], reason }),
            sse('done', { appId: 'app-1' }),
        ]));
        const { result } = renderHook(() => useAppBuilderStream({ appId: 'app-1' }));
        await act(async () => { await result.current.send('Apply changes'); });
        const reply = result.current.messages.find(m => m.role === 'assistant');
        expect(reply.content).toBe(reason ? '' : 'The app is ready.');
        const [step, unrelated] = reply.toolCalls;
        expect(unrelated.corrected).toBeUndefined();
        expect(unrelated.discarded).toBeUndefined();
        expect(result.current.lastValidation).toEqual(reason ? null : { errors: [], warnings: ['Only applies to the proposal'] });
        if (reason) {
            expect(step).toMatchObject({ ok: false, discarded: true, error: reason });
            expect(step.arguments).toBeUndefined();
        } else expect(step).toMatchObject({ ok: false, corrected: true });
    });

    it('plan {todos} fills the checklist and never touches the pending artifact; a snapshot rehydrates it', async () => {
        studioAppsApi.getBuilderSession.mockResolvedValue({ snapshot: { sessionId: 'bs-9', messages: [], todos: [{ text: 'Old item', done: true }] } });
        authFetch.mockResolvedValue(sseResponse([
            sse('plan', { todos: [{ text: 'Koppel de tabel', done: false }, { text: 'Tegels', done: false }] }),
            sse('plan', { todos: [{ text: 'Koppel de tabel', done: true }, { text: 'Tegels', done: false }] }),
            sse('done', { appId: 'app-1' }),
        ]));
        const { result } = renderHook(() => useAppBuilderStream({ appId: 'app-1' }));
        await act(async () => { await Promise.resolve(); });
        expect(result.current.todos).toEqual([{ text: 'Old item', done: true }]);
        await act(async () => { await result.current.send('Build'); });
        expect(result.current.todos).toEqual([{ text: 'Koppel de tabel', done: true }, { text: 'Tegels', done: false }]);
        expect(result.current.pendingPlan).toBeNull();
    });

    it('review_questions (and a done that repeats them) fill reviewQuestions; the next send clears them; a snapshot restores them', async () => {
        const q = [{ id: 'q1', prompt: 'Who uses it?', options: ['Team', 'Customers'], header: 'Users' }];
        authFetch.mockResolvedValueOnce(sseResponse([
            sse('review_questions', { questions: q }),
            sse('done', { appId: 'app-1', finalized: false }),
        ]));
        const { result } = renderHook(() => useAppBuilderStream({ appId: 'app-1' }));
        expect(result.current.reviewQuestions).toBeNull();
        await act(async () => { await result.current.send('Plan an app'); });
        expect(result.current.reviewQuestions).toEqual(q);

        authFetch.mockResolvedValueOnce(sseResponse([
            sse('done', { appId: 'app-1', finalized: false, reviewQuestions: null }),
        ]));
        await act(async () => { await result.current.send('Team'); });
        expect(result.current.reviewQuestions).toBeNull();

        authFetch.mockResolvedValueOnce(sseResponse([
            sse('done', { appId: 'app-1', finalized: false, reviewQuestions: q }),
        ]));
        await act(async () => { await result.current.send('Again'); });
        expect(result.current.reviewQuestions).toEqual(q);
    });

    it('sends workMode and planMode in the request body, and omits workMode when none is given', async () => {
        authFetch.mockImplementation(() => Promise.resolve(sseResponse([sse('done', { appId: 'app-1' })])));
        const { result } = renderHook(() => useAppBuilderStream({ appId: 'app-1' }));
        await act(async () => { await result.current.send('Hi', { workMode: 'plan', planMode: 'always' }); });
        await act(async () => { await result.current.send('Hi again', { planMode: 'never' }); });
        const bodies = authFetch.mock.calls.map(([, init]) => JSON.parse(init.body));
        expect(bodies[0]).toMatchObject({ workMode: 'plan', planMode: 'always' });
        expect(bodies[1].planMode).toBe('never');
        expect(bodies[1]).not.toHaveProperty('workMode');
    });

    it('a team turn goes to its own route with its own body, and its events build the run on the reply; without Team the turn keeps the assistant\'s route', async () => {
        authFetch.mockImplementation(() => Promise.resolve(sseResponse([
            sse('builder_session', { sessionId: 'bs-1', appId: 'app-1' }),
            sse('team_started', { runId: 'team_1', limits: { parallel: 4 } }),
            sse('team_agent', { id: 'coordinator', kind: 'coordinator', title: 'Coordinator', state: 'working', steps: 0 }),
            sse('team_plan', { summary: 'Two agents build the shop.', agents: [{ id: 'build_orders', kind: 'build', title: 'Orders', screens: ['Orders'], after: [] }] }),
            sse('message', { content: 'Two agents are building it.' }),
            sse('team_agent', { id: 'build_orders', kind: 'build', title: 'Orders', state: 'done', steps: 3, parts: 1 }),
            sse('team_checks', { round: 0, checks: [{ id: 'validation', status: 'ok', count: 0 }] }),
            sse('team_summary', { runId: 'team_1', agents: 1, finished: 1, failed: 0, stopped: null, checks: [{ id: 'validation', status: 'ok', count: 0 }], rounds: 0, waitsForOwner: 0, left: [], tokens: 900, finalized: true }),
            sse('done', { appId: 'app-1', finalized: true, team: { runId: 'team_1' } }),
        ])));
        const { result } = renderHook(() => useAppBuilderStream({ appId: 'app-1' }));
        await act(async () => { await result.current.send('Build a shop', { team: true, workMode: 'build', planMode: 'never', modelTier: 'auto', context: { screenId: 'scr_1' } }); });
        const [url, init] = authFetch.mock.calls[0];
        expect(url).toMatch(/\/api\/studio-apps\/builder\/team\/stream$/);
        // The coordinator sees the selected screen. Images and solo approval controls stay out.
        expect(Object.keys(JSON.parse(init.body)).sort()).toEqual(['appId', 'context', 'message', 'modelTier', 'timezone', 'workMode']);
        expect(JSON.parse(init.body)).toMatchObject({ message: 'Build a shop', appId: 'app-1', modelTier: 'auto', workMode: 'build', context: { screenId: 'scr_1' } });

        const reply = result.current.messages.find((m) => m.role === 'assistant');
        expect(reply.content).toBe('Two agents are building it.');
        expect(reply.teamRun.plan).toBe('Two agents build the shop.');
        expect(reply.teamRun.agents.map((a) => [a.title, a.state, a.screens])).toEqual([['Coordinator', 'working', []], ['Orders', 'done', ['Orders']]]);
        expect(reply.teamRun.result).toMatchObject({ agents: 1, finished: 1, finalized: true, tokens: 900 });
        expect(result.current.turn.firstEventAt).toBeTypeOf('number');
        expect(result.current.waitingTeamPlan).toBeNull();

        await act(async () => { await result.current.send('Rename the button', { workMode: 'build' }); });
        expect(authFetch.mock.calls[1][0]).toMatch(/\/api\/studio-apps\/builder\/stream$/);
        // "Just advise" builds nothing: with Team still chosen the answer is the assistant's own.
        await act(async () => { await result.current.send('What would you change?', { team: true, workMode: 'discuss' }); });
        expect(authFetch.mock.calls[2][0]).toMatch(/\/api\/studio-apps\/builder\/stream$/);
    });

    it('a plan that waits is kept by its id; the start names the plan and sends no text and no plan of its own', async () => {
        const plan = { summary: 'Two agents build the shop.', agents: [{ id: 'build_orders', kind: 'build', title: 'Orders', screens: ['Orders'], after: [] }] };
        authFetch.mockImplementationOnce(() => Promise.resolve(sseResponse([
            sse('builder_session', { sessionId: 'bs-1', appId: 'app-1' }),
            sse('team_started', { runId: 'team_1' }),
            sse('team_plan', { ...plan, awaiting: true, planId: 'plan_7' }),
            sse('done', { appId: 'app-1', finalized: false, team: { runId: 'team_1' }, teamPlan: { planId: 'plan_7', plan } }),
        ])));
        const { result } = renderHook(() => useAppBuilderStream({ appId: 'app-1' }));
        await act(async () => { await result.current.send('Build a shop', { team: true, workMode: 'plan' }); });
        expect(JSON.parse(authFetch.mock.calls[0][1].body).workMode).toBe('plan');
        expect(result.current.waitingTeamPlan).toBe('plan_7');
        expect(result.current.messages.find((m) => m.role === 'assistant').teamRun.awaiting).toBe('plan_7');

        authFetch.mockImplementationOnce(() => Promise.resolve(sseResponse([
            sse('team_started', { runId: 'team_2' }),
            sse('team_plan', { ...plan, awaiting: false }),
            sse('done', { appId: 'app-1', finalized: true, team: { runId: 'team_2' }, teamPlan: null }),
        ])));
        await act(async () => { await result.current.send({ team: true, teamStart: { planId: 'plan_7' }, workMode: 'plan', modelTier: 'auto', context: { screenId: 'scr_later' } }); });
        const [url, init] = authFetch.mock.calls[1];
        expect(url).toMatch(/\/api\/studio-apps\/builder\/team\/stream$/);
        const body = JSON.parse(init.body);
        expect(body.start).toEqual({ planId: 'plan_7' });
        expect(body).not.toHaveProperty('context');
        expect(body).not.toHaveProperty('message');
        expect(body).not.toHaveProperty('plan');
        // The server no longer names a waiting plan: nothing is left to start.
        expect(result.current.waitingTeamPlan).toBeNull();
    });

    it('offers a team only where the saved session says it is on, and shows a saved run and a waiting plan again after a reload', async () => {
        const off = renderHook(() => useAppBuilderStream({ appId: 'app-1' }));
        await waitFor(() => expect(studioAppsApi.getBuilderSession).toHaveBeenCalled());
        expect(off.result.current.teamEnabled).toBe(false);
        expect(off.result.current.waitingTeamPlan).toBeNull();

        const kept = { runId: 'team_1', plan: 'Two agents.', awaiting: 'plan_7', agents: [{ id: 'coordinator', kind: 'coordinator', title: 'Coordinator', state: 'done', steps: 1, parts: 2 }], checks: [], result: null };
        studioAppsApi.getBuilderSession.mockResolvedValue({
            team: { enabled: true },
            snapshot: {
                sessionId: 'bs-1', teamPlan: { planId: 'plan_7', plan: {} },
                messages: [{ role: 'user', content: 'Build a shop' }, { role: 'assistant', content: 'Here is the plan.', teamRun: kept }, { role: 'assistant', content: 'Odd.', teamRun: 'not a run' }],
            },
        });
        const on = renderHook(() => useAppBuilderStream({ appId: 'app-2' }));
        await waitFor(() => expect(on.result.current.teamEnabled).toBe(true));
        expect(on.result.current.messages[1].teamRun.agents[0]).toMatchObject({ id: 'coordinator', state: 'done', screens: [] });
        expect(on.result.current.messages[1].teamRun.awaiting).toBe('plan_7');
        expect(on.result.current.messages[2].teamRun).toBeUndefined();
        expect(on.result.current.waitingTeamPlan).toBe('plan_7');
    });

    it('openTurn and rateOf follow the automation builder contract', () => {
        const t = openTurn('fast');
        expect(Object.keys(t).sort()).toEqual(['firstEventAt', 'iter', 'lastPingAt', 'local', 'modelId', 'phase', 'pings', 'progress', 'promptChars', 'providerType', 'roundStartedAt', 'sentAt', 'sessionAt', 'tier', 'usage']);
        expect(rateOf(4000, 8000)).toBe(500);
        expect(rateOf(0, 100)).toBeNull();
        expect(rateOf(undefined, 100)).toBeNull();
    });
});
