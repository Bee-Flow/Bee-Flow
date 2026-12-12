// The tests of an app (server: routes/studioApps/tests.mts): list, read, write, run, confirm and
// remove, for the Tests view of the editor. The api object is injectable (tests); the hooks run
// react-query and are idle without a QueryClientProvider (the editor chrome renders without one
// in some tests), so the save-status dot can sit in the header.

import { useMutation, useQuery } from '@tanstack/react-query';
import { apiJson } from '@/api/typedRequest';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { goLivePreviewKey } from './goLiveApi';
import type { Msg } from './sayMsg';

export type TestStatus = 'passed' | 'failed' | 'error' | 'infra' | 'not_run';
export type Coverage = 'confirmed' | 'unconfirmed' | 'characterisation' | 'smoke';

/** One test as the list gives it. */
export interface TestSummary {
    id: string;
    kind: string;
    target: { actionId?: string; [key: string]: unknown };
    /** What the test is about, in English; `labelKey` with `labelValues` says it in the person's language. */
    label: string;
    labelKey?: string;
    labelValues?: Record<string, string>;
    coverageKey?: string;
    name: string;
    status: TestStatus;
    revision: number;
    origin: 'person' | 'ai' | 'characterise';
    intent: string | null;
    confirmed: boolean;
    coverage: Coverage;
    lastRunAt: string | null;
    lastRunId: string | null;
}

interface TestRevision {
    revision: number;
    spec: Record<string, unknown>;
    intent: string | null;
    origin: string;
    createdAt: string | null;
}

/**
 * One action a test can run, as the form shows it: its name, else what runs it (the label of its
 * button, the screen of its form), else what it does; the steps that need an answer, and the fields
 * of the form that sends to it.
 */
export interface ActionInfo {
    id: string;
    name: string | null;
    kind: string;
    stepCount: number;
    stepKinds: string[];
    mockable: Array<{ path: string; kind: string; resultVar?: string }>;
    button?: string;
    form?: string;
    formFields?: Array<{ name: string; label: string }>;
}

type ActionCoverage = { actions: { covered: number; total: number; uncovered: string[] } };

export interface TestsList {
    tests: TestSummary[];
    coverage: ActionCoverage;
    actions?: ActionInfo[];
}

interface TestFailure {
    test: string;
    testId: string;
    path: string | null;
    explain: string;
    code?: string;
}

/** One test of a round, as the run gives it back. */
export interface TestOutcome {
    id: string;
    name: string;
    status: TestStatus;
    error?: string;
    code?: string;
    _fixHint?: string;
    runId?: string;
    retried?: boolean;
    failures: Array<{ path: string; op?: string; expected?: unknown; actual?: unknown; reason?: string; reasonMsg?: Msg }>;
}

interface TestsRun {
    ok: boolean;
    verdict: TestStatus;
    summary: { total: number; passed: number; failed: number; error: number; infra: number; notRun: number };
    failures: TestFailure[];
    tests: TestOutcome[];
    /** The coverage after this run, so the view shows it at once. */
    coverage?: ActionCoverage;
}

export interface TestWrite {
    kind: 'action';
    target: { actionId: string };
    name: string;
    spec: Record<string, unknown>;
    intent?: string | null;
    /** A person who writes what a new test protects confirms it in the same go. */
    confirm?: boolean;
}

/** What a save answers: the test, and what is not mocked yet (each a sentence). */
export interface TestSaved {
    test: TestSummary;
    saved?: 'created' | 'updated' | 'unchanged';
    hints?: string[];
}

export interface TestsApi {
    list(appId: string): Promise<TestsList>;
    get(appId: string, testId: string): Promise<{ test: TestSummary & { spec: Record<string, unknown> }; revisions: TestRevision[] }>;
    create(appId: string, body: TestWrite): Promise<TestSaved>;
    revise(appId: string, testId: string, body: { spec: Record<string, unknown>; intent?: string | null }): Promise<TestSaved>;
    run(appId: string, only?: string[]): Promise<TestsRun>;
    confirm(appId: string, testId: string, intent: string): Promise<{ test: TestSummary }>;
    remove(appId: string, testId: string): Promise<{ removed: boolean }>;
}

/**
 * What "Run all" and a run of one test send: every test of the app (tier full), or the tests named.
 * The default round of the server (fast) runs only what a change since the last publication touches.
 */
export function runBody(only?: string[]): { tier: 'full'; only?: string[] } {
    return { tier: 'full', ...(only?.length ? { only } : {}) };
}

export const testsApi: TestsApi = {
    list: (appId) => apiJson<'GET /api/studio-apps/{id}/tests', TestsList>('GET /api/studio-apps/{id}/tests', { params: { id: appId } }),
    get: (appId, testId) => apiJson('GET /api/studio-apps/{id}/tests/{testId}', { params: { id: appId, testId } }),
    create: (appId, body) => apiJson('POST /api/studio-apps/{id}/tests', { params: { id: appId }, body }),
    revise: (appId, testId, body) => apiJson('PUT /api/studio-apps/{id}/tests/{testId}', { params: { id: appId, testId }, body }),
    run: (appId, only) => apiJson('POST /api/studio-apps/{id}/tests/run', { params: { id: appId }, body: runBody(only) }),
    confirm: (appId, testId, intent) => apiJson('POST /api/studio-apps/{id}/tests/{testId}/confirm', { params: { id: appId, testId }, body: { intent } }),
    remove: (appId, testId) => apiJson('DELETE /api/studio-apps/{id}/tests/{testId}', { params: { id: appId, testId } }),
};

const testKeys = {
    list: (appId: string) => ['studio-app-tests', appId] as const,
    detail: (appId: string, testId: string) => ['studio-app-test', appId, testId] as const,
};

/** The tests of the app; idle without an app id or a QueryClientProvider. */
export function useAppTests(api: TestsApi, appId: string) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: testKeys.list(appId),
        queryFn: () => api.list(appId),
        enabled: attached && !!appId,
        staleTime: 10_000,
        retry: false,
    }, client);
}

export function useTestDetail(api: TestsApi, appId: string, testId: string | null) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: testKeys.detail(appId, testId ?? ''),
        queryFn: () => api.get(appId, testId as string),
        enabled: attached && !!appId && !!testId,
        staleTime: 10_000,
        retry: false,
    }, client);
}

/** A change to the tests: afterwards the list and every open test are read again. */
function useTestsMutation<V, R>(appId: string, fn: (v: V) => Promise<R>) {
    const { client } = useOptionalQueryClient();
    return useMutation({
        mutationFn: fn,
        onSuccess: async () => {
            await Promise.all([
                client.invalidateQueries({ queryKey: testKeys.list(appId) }),
                client.invalidateQueries({ queryKey: ['studio-app-test', appId] }),
            ]);
        },
    }, client);
}

/** A run of the tests; its answer carries the coverage after it, which the list shows at once. */
export function useRunTests(api: TestsApi, appId: string) {
    const { client } = useOptionalQueryClient();
    return useTestsMutation(appId, async (only?: string[]) => {
        const out = await api.run(appId, only);
        if (out.coverage) client.setQueryData<TestsList>(testKeys.list(appId), (old) => (old ? { ...old, coverage: out.coverage as ActionCoverage } : old));
        // A run of every test is the round the publish dialog shows: it reads the check afresh.
        void client.invalidateQueries({ queryKey: goLivePreviewKey(appId) });
        return out;
    });
}

/** Writes a new test, or a new revision of the one with `testId`. */
export function useSaveTest(api: TestsApi, appId: string) {
    return useTestsMutation(appId, (v: { testId: string | null; write: TestWrite }) => (v.testId
        ? api.revise(appId, v.testId, { spec: v.write.spec, intent: v.write.intent ?? null })
        : api.create(appId, v.write)));
}

export function useConfirmTest(api: TestsApi, appId: string) {
    return useTestsMutation(appId, (v: { testId: string; intent: string }) => api.confirm(appId, v.testId, v.intent));
}

/** Removes a test; the removed test itself is dropped from the cache first, so nothing asks for it again. */
export function useRemoveTest(api: TestsApi, appId: string) {
    const { client } = useOptionalQueryClient();
    return useTestsMutation(appId, async (testId: string) => {
        const out = await api.remove(appId, testId);
        client.removeQueries({ queryKey: testKeys.detail(appId, testId), exact: true });
        return out;
    });
}
