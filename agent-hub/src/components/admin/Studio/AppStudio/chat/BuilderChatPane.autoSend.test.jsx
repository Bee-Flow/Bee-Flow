import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The hooks a page that DRIVES the app builder needs (Studio Playbooks): a
 * brief the pane sends itself once at mount, a pinned tier, and the end of
 * the turn as the stream reported it. The second half covers the assistant's
 * work modes, ideas and questions.
 */

vi.mock('../studioAppsApi', () => {
    const api = { getBuilderSession: vi.fn() };
    return { studioAppsApi: api, default: api };
});
vi.mock('@/utils/helpers', async (importOriginal) => {
    const actual = await importOriginal();
    return { ...actual, authFetch: vi.fn() };
});
vi.mock('@/utils/imageResize', async (importOriginal) => {
    const actual = await importOriginal();
    return { ...actual, resizeImageForUpload: vi.fn(async () => { throw new Error('no canvas in jsdom'); }) };
});

import { authFetch } from '@/utils/helpers';
import scopedStorage from '@/utils/scopedStorage';
import { PreparingDraft } from '../editor/BlankAppStart';
import { BuildCueContext } from '../editor/BuildCueContext';
import { BLANK_APP, KITCHEN_SINK } from '../state/sampleDefinitions';
import { studioAppsApi } from '../studioAppsApi';
import { canAutoSendApp } from './BuilderChatPane';
import { createPaneDriver, ctxRef, resetPane } from './builderPane.testkit';
import { gatedStream, sse, sseResponse } from './builderStream.testkit';

const streamBody = (i) => JSON.parse(streamCalls()[i][1].body);
const { mockAuthFetchStreams, mountPane, renderPane, sendMessage, streamCalls } = createPaneDriver(authFetch);
beforeEach(resetPane);

describe('canAutoSendApp', () => {
    it('fires only for a non-empty brief on a fresh, idle pane', () => {
        expect(canAutoSendApp({ autoSend: 'Build it', messageCount: 0, busy: false })).toBe(true);
        expect(canAutoSendApp({ autoSend: 'Build it', messageCount: 2, busy: false })).toBe(false);
        expect(canAutoSendApp({ autoSend: 'Build it', messageCount: 0, busy: true })).toBe(false);
        expect(canAutoSendApp({ autoSend: '  ', messageCount: 0, busy: false })).toBe(false);
        expect(canAutoSendApp({ autoSend: null, messageCount: 0, busy: false })).toBe(false);
    });
});

describe('BuilderChatPane — app and decision changes', () => {
    it('clears the previous conversation and approval when another app opens in the same pane', async () => {
        studioAppsApi.getBuilderSession.mockResolvedValueOnce({ snapshot: {
            messages: [{ role: 'user', content: 'First request' }],
            pendingPlan: { planId: 'earlier', plan: { title: 'First plan' } },
        } });
        mockAuthFetchStreams();
        const { rerenderWith } = mountPane({});
        expect(await screen.findByText('First request')).toBeVisible();
        expect(screen.getByText('Build it')).toBeVisible();
        rerenderWith({ appId: 'app-2' });
        expect(screen.queryByText('First request')).toBeNull();
        expect(screen.queryByText('Build it')).toBeNull();
    });

    it.each(['stream', 'snapshot'])('only offers discussion when a %s omits part of a proposed test change', async (source) => {
        const change = { test: 'Balance', path: 'vars.total', before: '10', after: '20' };
        const questions = [{ id: 'confirm', prompt: 'Change totals?', options: ['Apply', 'Keep'], changes: [change, { test: 'Tax' }] }];
        if (source === 'snapshot') studioAppsApi.getBuilderSession.mockResolvedValue({ snapshot: { reviewQuestions: questions } });
        mockAuthFetchStreams(sseResponse([sse('review_questions', { questions }), sse('done', { appId: 'app-1' })]));
        renderPane();
        if (source === 'stream') await sendMessage('Check the totals');
        const discuss = await screen.findByRole('button', { name: 'Discuss the proposal' });
        expect(screen.queryByText('Apply')).toBeNull();
        expect(screen.queryByTestId('question-change')).toBeNull();
        await userEvent.click(discuss);
        expect(screen.getByLabelText('Message the AI builder')).toHaveFocus();
        expect(streamCalls()).toHaveLength(source === 'stream' ? 1 : 0);
    });
});

describe('BuilderChatPane — autoSend / forcedTier / onTurnEnd', () => {
    it('sends the brief exactly once at mount with planMode never and the pinned tier, never touches the tier preference, and reports the turn end', async () => {
        const onTurnEnd = vi.fn();
        const { rerenderWith } = mountPane(
            { autoSend: 'Build a Dutch invoice app on my table "Facturen".', forcedTier: 'fast', onTurnEnd },
            [sseResponse([
                sse('builder_session', { sessionId: 'as-1', appId: 'app-1' }),
                sse('message', { content: 'Done.' }),
                sse('done', { appId: 'app-1', finalized: true }),
            ])],
        );
        await waitFor(() => expect(streamCalls().length).toBe(1));
        expect(streamBody(0)).toMatchObject({ message: 'Build a Dutch invoice app on my table "Facturen".', modelTier: 'fast', planMode: 'never', appId: 'app-1' });
        // A host's brief carries no work mode: today's behaviour.
        expect(streamBody(0)).not.toHaveProperty('workMode');
        await waitFor(() => expect(onTurnEnd).toHaveBeenCalledTimes(1));
        expect(onTurnEnd.mock.calls[0][0]).toEqual({ finalized: true, stopped: false, awaitingPlan: false, error: null, code: null });
        // Re-renders (same props) never fire it again.
        rerenderWith({ autoSend: 'Build a Dutch invoice app on my table "Facturen".', forcedTier: 'fast', onTurnEnd });
        await waitFor(() => expect(ctxRef.current.streamLock).toBe(false));
        expect(streamCalls().length).toBe(1);
        expect(scopedStorage.getItem('appBuilderTier')).not.toBe('fast');
        // The brief is in the transcript as the user's turn.
        expect(screen.getByText('Build a Dutch invoice app on my table "Facturen".')).toBeInTheDocument();
    });

    it('a stream error ends the turn with the error and its code', async () => {
        const onTurnEnd = vi.fn();
        mountPane(
            { autoSend: 'Build it', onTurnEnd },
            [sseResponse([
                sse('builder_session', { sessionId: 'as-2', appId: 'app-1' }),
                sse('error', { message: 'The model gave up.', code: 'model_empty_reply' }),
            ])],
        );
        await waitFor(() => expect(onTurnEnd).toHaveBeenCalledTimes(1));
        expect(onTurnEnd.mock.calls[0][0]).toMatchObject({ finalized: false, error: 'The model gave up.', code: 'model_empty_reply' });
    });

    it('without autoSend nothing is sent; initialPrompt only prefills', async () => {
        mountPane({ initialPrompt: 'Prefilled' }, [sseResponse([sse('done', { appId: 'app-1', finalized: false })])]);
        expect(screen.getByLabelText('Message the AI builder').value).toBe('Prefilled');
        await new Promise((r) => setTimeout(r, 50));
        expect(streamCalls().length).toBe(0);
    });

    it('a pinned-tier mount keeps today\'s typed turn: no workMode, no planMode, and no mode picker', async () => {
        const user = userEvent.setup();
        mountPane({ forcedTier: 'fast' }, [sseResponse([sse('done', { appId: 'app-1', finalized: false })])]);
        expect(screen.queryByRole('button', { name: /edit app/i })).not.toBeInTheDocument();
        await user.type(screen.getByLabelText('Message the AI builder'), 'Add a footer{Enter}');
        await waitFor(() => expect(streamCalls().length).toBe(1));
        expect(streamBody(0)).not.toHaveProperty('workMode');
        expect(streamBody(0)).not.toHaveProperty('planMode');
    });
});

describe('BuilderChatPane — work modes, ideas and questions', () => {
    it.each([['describe', 'always'], ['discuss', 'never'], ['plan', 'always'], ['build', 'auto']])('a suggested idea respects the chosen %s mode', async (workMode, planMode) => {
        const user = userEvent.setup();
        scopedStorage.setItem('appBuilderWorkMode', workMode);
        scopedStorage.setItem('appBuilderPlanLarge', 'true');
        authFetch.mockResolvedValue(sseResponse([sse('done', { appId: 'app-1', finalized: true })]));
        renderPane({ chrome: { flush: vi.fn().mockResolvedValue(), commitTurn: vi.fn(), markSaved: vi.fn() } });

        const idea = (await screen.findAllByTestId('app-assistant-idea'))[0];
        await user.click(idea);
        expect(streamCalls()).toHaveLength(0);
        const box = screen.getByRole('textbox');
        expect(box).toHaveValue(idea.textContent);
        expect(box).toHaveFocus();
        await user.keyboard('{Enter}');

        await waitFor(() => expect(streamCalls().length).toBe(1));
        expect(JSON.parse(streamCalls()[0][1].body)).toMatchObject({ workMode, planMode });
    });

    it('shows the latest desktop screen on the blank canvas before completion and clears it on failure', async () => {
        const { stream, release } = gatedStream([
            sse('image', { viewport: 'desktop', data: 'AAAA' }),
            sse('image', { viewport: 'desktop', data: 'BBBB' }),
            sse('image', { viewport: 'mobile', data: 'CCCC' }),
            sse('image', { data: 'DDDD', caption: 'Cropped detail' }),
            sse('image', { viewport: 'desktop', data: '!!!' }),
        ], [sse('error', { code: 'model_unavailable' })]);
        mockAuthFetchStreams({ ok: true, status: 200, body: stream });
        const publishBuildCue = vi.fn();
        renderPane({ chrome: { publishBuildCue } });
        const current = () => publishBuildCue.mock.lastCall?.[0];
        await sendMessage('Make the shop');
        await waitFor(() => expect(current()?.previews?.mobile).toBe('data:image/png;base64,CCCC'));
        const preview = () => <BuildCueContext.Provider value={current()}><PreparingDraft /></BuildCueContext.Provider>;
        const canvas = render(preview());
        const view = within(canvas.container);
        expect(view.getByRole('img')).toHaveAttribute('src', 'data:image/png;base64,BBBB');
        expect(view.queryByText('Preparing your draft')).toBeNull();
        release();
        await waitFor(() => expect(current()?.running).toBe(false));
        expect(current().previews).toBeUndefined();
        canvas.rerender(preview());
        expect(view.queryByRole('img')).toBeNull();
    });

    it('keeps the previous checklist and screenshot out of a new request’s progress', async () => {
        const { stream, release } = gatedStream([
            sse('phase', { index: 1, total: 2, label: 'Reviewing the menu' }),
            sse('tool_call', { name: 'app_get_draft', ok: true }),
        ], [sse('done', { appId: 'app-1' })]);
        mockAuthFetchStreams(sseResponse([
            sse('plan', { todos: [{ text: 'Old customer report', done: false }] }),
            sse('image', { viewport: 'desktop', data: 'AAAA' }),
            sse('done', { appId: 'app-1', finalized: false }),
        ]), { ok: true, status: 200, body: stream });
        const publishBuildCue = vi.fn();
        renderPane({ chrome: { publishBuildCue } });
        await sendMessage('Make the report');
        await waitFor(() => expect(ctxRef.current.streamLock).toBe(false));
        await sendMessage('Review the menu');
        const status = await screen.findByTestId('builder-progress');
        await waitFor(() => expect(status).toHaveTextContent('Reviewing the menu'));
        expect(status).not.toHaveTextContent('Old customer report');
        expect(publishBuildCue.mock.lastCall[0].previews).toBeUndefined();
        expect(publishBuildCue.mock.lastCall[0].todos).toEqual([]);
        release();
        await waitFor(() => expect(ctxRef.current.streamLock).toBe(false));
    });

    it('keeps the active plan and preview across automatic continuation of the same request', async () => {
        const { stream, release } = gatedStream([
            sse('phase', { index: 2, total: 2, label: 'Checking' }),
        ], [sse('done', { appId: 'app-1', finalized: true })]);
        const todos = [{ text: 'Customer overview', done: false }];
        mockAuthFetchStreams(sseResponse([
            sse('plan', { todos }),
            sse('image', { viewport: 'desktop', data: 'AAAA' }),
            sse('done', { appId: 'app-1', continuation: { token: 'next', nextPhase: 2 } }),
        ]), { ok: true, status: 200, body: stream });
        const publishBuildCue = vi.fn();
        renderPane({ chrome: { publishBuildCue } });
        await sendMessage('Build a customer app');
        const current = () => publishBuildCue.mock.lastCall?.[0];
        await waitFor(() => expect(current()?.phaseInfo?.index).toBe(2));
        expect(current().todos).toEqual(todos);
        expect(current().previews.desktop).toBe('data:image/png;base64,AAAA');
        release();
        await waitFor(() => expect(ctxRef.current.streamLock).toBe(false));
    });

    it('pairs the current plan item with the live action and removes it when finished', async () => {
        const { stream, release } = gatedStream([
            sse('plan', { todos: [{ text: 'Prepare records', done: true }, { text: 'Customer overview', done: false }, { text: 'Add filters', done: false }] }),
            sse('tool_call', { name: 'app_screenshot', ok: true, summary: 'private details' }),
        ], [sse('done', { appId: 'app-1', finalized: true })]);
        mockAuthFetchStreams({ ok: true, status: 200, body: stream });
        renderPane();
        await sendMessage('Build a customer app');
        const status = await screen.findByTestId('builder-progress');
        await waitFor(() => expect(status).toHaveTextContent('Checking how the screen looks…'));
        expect(status).toHaveTextContent('Customer overview');
        expect(status).not.toHaveTextContent(/Prepare records|Add filters|private details|app_screenshot/);
        release();
        await waitFor(() => expect(screen.queryByTestId('builder-progress')).toBeNull());
    });

    it('sends safe task and draft labels to the canvas without losing the target or failure outcome', async () => {
        const { stream, release } = gatedStream([
            sse('plan', { todos: [{ text: 'Write src/Orders.tsx', done: false }] }),
            sse('tool_call', { name: 'app_add_screen', ok: true, added: [{ id: 'scr_shop', type: 'screen', label: 'src/Hidden.tsx' }] }),
            sse('tool_draft', { name: 'app_add_components', parentId: 'sec_shop', count: 1, items: [{ kind: 'component', label: 'const secret = 2' }] }),
        ], [sse('error', { code: 'model_unavailable', message: 'Hidden.tsx' })]);
        mockAuthFetchStreams({ ok: true, status: 200, body: stream });
        const publishBuildCue = vi.fn();
        renderPane({ chrome: { publishBuildCue } });
        const current = () => publishBuildCue.mock.lastCall?.[0];
        await sendMessage('Make the shop');
        await waitFor(() => expect(current()?.toolDraft?.parentId).toBe('sec_shop'));
        expect(current().lastCall.added).toEqual([{ id: 'scr_shop', type: 'screen' }]);
        expect(current().lastCall.detail).toBeNull();
        expect(current().todos).toEqual([{ text: 'Step 1', done: false }]);
        expect(current().toolDraft.items[0].label).toBeNull();
        const progress = screen.getByTestId('builder-progress');
        expect(progress).toHaveTextContent('Arranging the screen layout…');
        expect(progress).not.toHaveTextContent(/Orders|Hidden|secret|tsx/);
        release();
        await waitFor(() => expect(current()?.outcome).toMatchObject({ failed: true, saved: false }));
        expect(screen.getByRole('alert')).toHaveTextContent('The assistant is unavailable');
    });

    it('combines many private steps, a passing test and a screen change into one readable result', async () => {
        const user = userEvent.setup();
        const draft = structuredClone(KITCHEN_SINK);
        draft.screens[0].sections[0].children.push({
            id: 'cmp_trial', type: 'button', props: { label: 'Ping' },
        });
        const openTests = vi.fn();
        const content = [
            'The **overview** is ready.',
            '<think>private thoughts</think>',
            'I edited src/Shop.tsx.',
            '```jsx', '<h1>Source content</h1>', '```',
            'Select `Ping` to try it.',
        ].join('\n');
        mockAuthFetchStreams(sseResponse([
            sse('model_selected', { modelId: 'internals', tier: 'thinking' }),
            ...Array.from({ length: 11 }, () => sse('tool_call', { name: 'app_code_component', ok: true, summary: 'private summary', arguments: '{"source":"secret"}' })),
            sse('draft', { appId: 'app-1', definition: draft, version: 4 }),
            sse('message', { content }),
            sse('test_report', { verdict: 'passed', summary: { total: 1, passed: 1 }, scope: 'full' }),
            sse('done', { appId: 'app-1', finalized: true }),
        ]));
        renderPane({ chrome: { commitTurn: vi.fn(), markSaved: vi.fn(), openTests } });
        await sendMessage('Make an overview');
        const thread = screen.getByRole('region', { name: 'Conversation' });
        const changes = await screen.findByRole('button', { name: 'What changed' });
        expect(thread).toHaveTextContent('The overview is ready.');
        expect(thread).toHaveTextContent('Select Ping to try it.');
        expect(screen.getAllByTestId('builder-activity')).toHaveLength(1);
        await user.click(screen.getByRole('button', { name: /Test passed.*Open tests/ }));
        expect(openTests).toHaveBeenCalledOnce();
        await user.click(changes);
        expect(screen.getByRole('button', { name: /Added Ping/ })).toBeVisible();
        expect(thread).not.toHaveTextContent(/secret|Source content|\.tsx|app_code|private|internals|Auto →|Built|11 steps/);
        expect(thread.querySelector('code, pre')).toBeNull();
    });

    it('restores a legacy brief with just the author’s paragraphs, the result and permitted history', async () => {
        const openVersions = vi.fn();
        const user = userEvent.setup();
        const request = 'Help me track orders.\n\nShow overdue orders first.';
        const content = [
            'Build one screen using table tbl_private. Preserve existing screens and permissions.',
            request,
            'Write custom React screens. Use Bee Flow bindings and role checks. Test the interactions, empty states and narrow layout.',
        ].join('\n\n');
        studioAppsApi.getBuilderSession.mockResolvedValue({
            snapshot: {
                messages: [{ role: 'user', content }, {
                    role: 'assistant', content: 'The menu is ready.', changes: { menu: 'menu' },
                    autoSelectedTier: 'thinking', thinkingParts: [{ text: 'internal thoughts' }],
                }],
                sessionId: 'old_session', checkpoints: [{ versionId: 55 }],
            },
        });
        renderPane({ chrome: { openVersions, undoTurn: vi.fn() } });
        const thread = screen.getByRole('region', { name: 'Conversation' });
        await user.click(await screen.findByText('What changed'));
        expect(thread).toHaveTextContent('Help me track orders. Show overdue orders first.');
        expect(thread).toHaveTextContent('Includes your design instructions');
        expect(thread).toHaveTextContent('The menu is ready.');
        expect(thread).not.toHaveTextContent(/React|internal thoughts|tbl_private|Auto →|bindings/);
        expect(screen.queryByRole('button', { name: 'Undo change' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Version history' }));
        expect(openVersions).toHaveBeenCalledOnce();
        expect(streamCalls()).toHaveLength(0);
    });

    it('an example brief on the blank app is sent in the chosen mode', async () => {
        const user = userEvent.setup();
        authFetch.mockResolvedValue(sseResponse([sse('done', { appId: 'app-1', finalized: false })]));
        renderPane({ definition: BLANK_APP });

        await user.click(screen.getByTestId('app-assistant-ask-first'));
        expect(screen.getByTestId('app-assistant-ask-first-on')).toBeInTheDocument();
        const idea = screen.getAllByTestId('app-assistant-example-brief')[0];
        await user.click(idea);
        expect(streamCalls()).toHaveLength(0);
        const box = screen.getByRole('textbox');
        expect(box).toHaveValue(idea.textContent);
        expect(box).toHaveFocus();
        await user.keyboard('{Enter}');

        await waitFor(() => expect(streamCalls().length).toBe(1));
        expect(JSON.parse(streamCalls()[0][1].body)).toMatchObject({ workMode: 'describe', planMode: 'always' });
    });

    it('Fix all asks for every validation error to be repaired, as a small ask', async () => {
        const user = userEvent.setup();
        mockAuthFetchStreams(
            sseResponse([
                sse('validation_errors', { errors: [{ message: 'Broken binding', hint: 'Pick a table.' }], warnings: [] }),
                sse('done', { appId: 'app-1', finalized: false }),
            ]),
            sseResponse([sse('done', { appId: 'app-1', finalized: true })]),
        );
        renderPane({ chrome: { flush: vi.fn().mockResolvedValue(), commitTurn: vi.fn(), markSaved: vi.fn() } });
        await sendMessage('Build something');
        await waitFor(() => expect(ctxRef.current.streamLock).toBe(false));

        await user.click(await screen.findByRole('button', { name: 'Fix all' }));

        await waitFor(() => expect(streamCalls().length).toBe(2));
        const body = JSON.parse(streamCalls()[1][1].body);
        expect(body.message).toMatch(/^Fix the validation errors/);
        expect(body).toMatchObject({ workMode: 'build', planMode: 'never' });
    });

    // ── Work modes ───────────────────────────────────────────────────
    const modeCases = [
        ['describe', true, 'always'],
        ['plan', true, 'always'],
        ['discuss', true, 'never'],
        ['build', true, 'auto'],
        ['build', false, 'never'],
    ];
    it.each(modeCases)('mode %s (check big changes: %s) sends planMode %s', async (mode, large, planMode) => {
        scopedStorage.setItem('appBuilderWorkMode', mode);
        scopedStorage.setItem('appBuilderPlanLarge', String(large));
        authFetch.mockResolvedValue(sseResponse([sse('done', { appId: 'app-1', finalized: false })]));
        renderPane();
        await sendMessage('Add a button');
        expect(JSON.parse(streamCalls()[0][1].body)).toMatchObject({ workMode: mode, planMode });
    });

    it('defaults to "Edit app" with the big-change check on, and remembers a new choice per user', async () => {
        const user = userEvent.setup();
        renderPane();
        const trigger = screen.getByRole('button', { name: /edit app/i });
        await user.click(trigger);
        expect(screen.getByRole('menuitemcheckbox', { name: /check with me for big changes/i })).toBeChecked();
        await user.click(screen.getByRole('menuitemradio', { name: /just advise/i }));
        await user.click(screen.getByRole('button', { name: /just advise/i }));
        await user.click(screen.getByRole('menuitemcheckbox', { name: /check with me for big changes/i }));
        expect(scopedStorage.getItem('appBuilderWorkMode')).toBe('discuss');
        expect(scopedStorage.getItem('appBuilderPlanLarge')).toBe('false');
    });

    it('Alt+M cycles the work mode in the app order, and not while a build runs', async () => {
        const user = userEvent.setup();
        const { stream, release } = gatedStream(
            [sse('builder_session', { sessionId: 'bs-alt', appId: 'app-1' })],
            [sse('done', { appId: 'app-1', finalized: true })],
        );
        authFetch.mockImplementation((url) => Promise.resolve(String(url).includes('/data/tables')
            ? { ok: true, status: 200, json: async () => ({ tables: [] }) }
            : String(url).includes('/ai/config/tiers-for-user')
                ? { ok: true, status: 200, json: async () => ({}) }
                : { ok: true, status: 200, body: stream }));
        renderPane({ chrome: { flush: vi.fn().mockResolvedValue(), commitTurn: vi.fn(), markSaved: vi.fn() } });
        const textarea = screen.getByLabelText('Message the AI builder');
        await user.click(textarea);
        await user.keyboard('{Alt>}m{/Alt}');
        expect(scopedStorage.getItem('appBuilderWorkMode')).toBe('describe');   // build → describe (wraps)
        await user.keyboard('{Alt>}m{/Alt}');
        expect(scopedStorage.getItem('appBuilderWorkMode')).toBe('discuss');

        await sendMessage('Go');
        await waitFor(() => expect(ctxRef.current.streamLock).toBe(true));
        fireEvent.keyDown(textarea, { key: 'm', code: 'KeyM', altKey: true });
        expect(scopedStorage.getItem('appBuilderWorkMode')).toBe('discuss');
        release();
        await waitFor(() => expect(ctxRef.current.streamLock).toBe(false));
    });

    it('a plan approval is a "plan" turn, or "describe" when that is the mode', async () => {
        const user = userEvent.setup();
        scopedStorage.setItem('appBuilderWorkMode', 'describe');
        mockAuthFetchStreams(
            sseResponse([
                sse('plan', { planId: 'pl-9', plan: { title: 'Tracker', tables: [], roles: [], datasets: [], screens: [] } }),
                sse('done', { appId: 'app-1', awaitingPlan: true }),
            ]),
            sseResponse([sse('done', { appId: 'app-1', finalized: true })]),
        );
        renderPane({ chrome: { flush: vi.fn().mockResolvedValue(), commitTurn: vi.fn(), markSaved: vi.fn() } });
        await sendMessage('A tracker');
        await user.click(await screen.findByText('Build it'));
        await waitFor(() => expect(streamCalls().length).toBe(2));
        expect(JSON.parse(streamCalls()[1][1].body).workMode).toBe('describe');
    });

    // ── The builder's questions ──────────────────────────────────────
    it('review_questions show the shared questions card; answering starts a turn with the Q/A text in the current mode', async () => {
        const user = userEvent.setup();
        scopedStorage.setItem('appBuilderWorkMode', 'plan');
        mockAuthFetchStreams(
            sseResponse([
                sse('review_questions', { questions: [{ id: 'q1', prompt: 'Who uses the app?', options: ['The team', 'Customers'] }] }),
                sse('done', { appId: 'app-1', finalized: false }),
            ]),
            sseResponse([sse('done', { appId: 'app-1', finalized: false })]),
        );
        renderPane({ chrome: { flush: vi.fn().mockResolvedValue(), commitTurn: vi.fn(), markSaved: vi.fn() } });
        await sendMessage('A planner');
        expect(await screen.findByTestId('questions-card')).toBeInTheDocument();
        expect(screen.getAllByText('Who uses the app?').length).toBeGreaterThan(0);

        await user.click(screen.getByRole('button', { name: /send answer/i }));

        await waitFor(() => expect(streamCalls().length).toBe(2));
        const body = JSON.parse(streamCalls()[1][1].body);
        expect(body.message).toMatch(/Who uses the app\?/);
        expect(body.message).toMatch(/The team/);
        expect(body).toMatchObject({ workMode: 'plan', planMode: 'always' });
        // The card is gone once the next turn starts.
        await waitFor(() => expect(screen.queryByTestId('questions-card')).toBeNull());
    });

    it('questions on the done event and on a restored session show the card as well', async () => {
        studioAppsApi.getBuilderSession.mockResolvedValue({
            snapshot: { messages: [{ role: 'assistant', content: 'A question first.' }], sessionId: 'bs-r', reviewQuestions: [{ id: 'rq', prompt: 'Which screens?', options: ['One', 'Two'] }] },
        });
        renderPane();
        expect(await screen.findByTestId('questions-card')).toHaveTextContent('Which screens?');
    });
});
