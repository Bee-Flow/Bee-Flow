/**
 * The review actions on a real draft store: Apply records the action first,
 * puts back the fields the person unticked and swaps the definition in as one
 * undo entry; a proposal staged on another draft is refused without a call;
 * a refused review dismisses nothing; Discard and rejecting the plan clear
 * their card.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import React, { type ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { api, ApiError } from '@/core/api/client';
import { ThemeProvider } from '@/core/theme/ThemeProvider';
import { useBuilderStream, useFlowDraft } from '@/features/flow-editor/hooks';
import type { FlowDefinition } from '@/features/flow-editor/model';
import { resetDraftRegistry } from '@/features/flow-editor/state';
import { TEST_METRICS } from '@/shared/testing/renderWithProviders';
import { ToastProvider } from '@/shared/ui';

import { useBuilderReview } from './useBuilderReview';

jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('@/core/api/sse', () => jest.requireActual('@/shared/testing/screenMocks').silentSse());

const get = api.get as jest.Mock;
const post = api.post as jest.Mock;
const put = api.put as jest.Mock;

const DEF: FlowDefinition = {
    trigger: { id: 'trg', type: 'trigger', kind: 'manual' },
    steps: [{ id: 's1', type: 'notification', settings: { to: 'me@example.test', subject: 'Hi' } } as FlowDefinition['steps'][number]],
    edges: [{ from: 'trg', to: 's1' }],
};
const NEXT: FlowDefinition = {
    ...DEF,
    steps: [{ id: 's1', type: 'notification', settings: { to: 'team@example.test', subject: 'Hello' } } as FlowDefinition['steps'][number], { id: 's2', type: 'wait' }],
    edges: [...DEF.edges, { from: 's1', to: 's2' }],
};

function serve(base: FlowDefinition) {
    get.mockImplementation(async (path: string) => {
        if (path === '/api/automation/a1') return { automation: { id: 'a1', definition: DEF, version: 2 } };
        if (path.startsWith('/api/automation/builder/session/')) {
            return { snapshot: { sessionId: 'bs0', conversation: [], proposal: { id: 'r1', definition: NEXT, baseDefinition: base }, reviewPlan: { id: 'p1', version: 1, title: 'P', goal: 'G', steps: ['a'], status: 'review' } } };
        }
        return {};
    });
}

async function mount() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <SafeAreaProvider initialMetrics={TEST_METRICS}>
            <QueryClientProvider client={queryClient}><ThemeProvider><ToastProvider>{children}</ToastProvider></ThemeProvider></QueryClientProvider>
        </SafeAreaProvider>
    );
    const hook = await renderHook(() => {
        const draft = useFlowDraft('a1');
        const ai = useBuilderStream(draft);
        return { draft, ai, review: useBuilderReview(draft, ai) };
    }, { wrapper });
    await waitFor(() => expect(hook.result.current.ai.review.proposal?.id).toBe('r1'));
    await waitFor(() => expect(hook.result.current.draft.store.getState().ready).toBe(true));
    return hook;
}

beforeEach(() => {
    get.mockReset();
    post.mockReset();
    post.mockResolvedValue({ ok: true });
    put.mockReset();
    put.mockImplementation(async (_path: string, body: { definition: FlowDefinition }) => ({ automation: { id: 'a1', definition: body.definition, version: 3 }, warnings: [] }));
});

afterEach(() => resetDraftRegistry());

it('applies: records it, keeps the unticked field as it was, and one undo takes it back', async () => {
    serve(DEF);
    const { result, unmount } = await mount();
    await act(async () => {
        await result.current.review.applyProposal(new Set([':s1:settings.subject']));
    });
    expect(post).toHaveBeenCalledWith('/api/automation/builder/session/a1/review', { action: 'applyProposal', revisionId: 'r1' });
    const store = result.current.draft.store;
    expect(store.getState().definition?.steps.map((s) => s.id)).toEqual(['s1', 's2']);
    expect((store.getState().definition?.steps[0] as { settings?: unknown }).settings).toEqual({ to: 'team@example.test', subject: 'Hi' });
    expect(result.current.ai.review.proposal).toBeNull();
    await act(async () => {
        store.getState().undo();
    });
    expect(store.getState().definition?.steps).toHaveLength(1);
    await unmount();
});

it('refuses a proposal staged on another draft, and a refused review dismisses nothing', async () => {
    serve({ ...DEF, steps: [] });
    const { result, unmount } = await mount();
    await act(async () => {
        await result.current.review.applyProposal(new Set());
    });
    expect(post).not.toHaveBeenCalled();
    expect(result.current.ai.review.proposal?.id).toBe('r1');
    post.mockRejectedValueOnce(new ApiError('The review has changed. Reload the latest revision.', { status: 409 }));
    await act(async () => {
        await result.current.review.discardProposal();
    });
    expect(result.current.ai.review.proposal?.id).toBe('r1');
    await unmount();
});

it('discards the proposal and rejects the plan', async () => {
    serve(DEF);
    const { result, unmount } = await mount();
    await act(async () => {
        await result.current.review.discardProposal();
        await result.current.review.rejectPlan();
    });
    expect(post.mock.calls.map(([, body]) => body)).toEqual([{ action: 'discardProposal', revisionId: 'r1' }, { action: 'rejectPlan', revisionId: 'p1' }]);
    expect(result.current.ai.review).toMatchObject({ proposal: null, plan: null });
    await unmount();
});
