// The tests of an app (server: routes/studioApps/tests.mts): list, read, write, run, confirm and
// remove, for the Tests view of the editor. The api object is injectable (tests); the hooks run
// react-query and are idle without a QueryClientProvider (the editor chrome renders without one
// in some tests), so the save-status dot can sit in the header.

import { useMutation, useQuery, type QueryClient } from '@tanstack/react-query';
import { useOptionalAppEditor } from '../state/AppEditorContext';
import { apiJson, type ApiBody } from '@/api/typedRequest';
import { ApiError } from '@/api/client';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { goLivePreviewKey } from './goLiveApi';
import type { Msg } from './sayMsg';
import type { PersonaInfo, ScreenInfo } from './screenSpec';

export type RunOptions = ApiBody<'POST /api/studio-apps/{id}/tests/run'>;
export type TestRunRequest = string[] | RunOptions;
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
    stale?: boolean;
    previousStatus?: TestStatus;
    revision: number;
    origin: 'person' | 'ai' | 'characterise';
    intent: string | null;
    confirmed: boolean;
    coverage: Coverage;
    lastRunAt: string | null;
    lastRunId: string | null;
    lastRoundId?: string;
    lastResult?: { roundId: string; ms: number; paths: string[]; code?: string };
}

export interface TestRevision {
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

interface CoverageCount { covered: number; total: number; uncovered: string[] }
type ActionCoverage = { actions: CoverageCount; data?: { sources: CoverageCount; recipes: CoverageCount; measures: CoverageCount } };

/** What the draft's record triggers say about each other (two on one change, one that writes its own table). */
export interface TriggerFinding {
    code: string;
    triggers: string[];
    key: string;
    values: Record<string, string>;
    text: string;
}

/** One code component a component test can draw: its name, its label and its props with their types. */
export interface ComponentInfo {
    events?: Array<{ name: string; label: string; returns: boolean }>;
    name: string;
    label: string;
    props: Array<{ name: string; type: string; required: boolean; values?: unknown[]; label?: string; columns?: DataField[] }>;
}

/** A field of a table a data test gives or expects rows of. */
export interface DataField { key: string; name: string; type: string }
/** A source with a load: what a load test is about, with the raw table it fills (its fields are what a source row has). */
export interface DataSource { id: string; name: string; table: string; fields: DataField[]; key: string[] }
/** A model table with a recipe: the raw tables it reads (the rows a recipe test is given) and its own fields. */
export interface DataRecipe { key: string; name: string; inputs: Array<{ key: string; name: string; fields: DataField[] }>; fields: DataField[] }
/** A measure, and the table it reads with its fields. */
export interface DataMeasure { key: string; name: string; table: string; tableName: string; fields: DataField[] }
/** What a data test can be about (the sources and recipes are the owner's alone, so they come empty for another editor). */
export interface DataInfo { sources: DataSource[]; recipes: DataRecipe[]; measures: DataMeasure[] }

/** How the last refresh of a model table with checks ended: a line of its own beside the tests, never part of their result. */
export interface TableCheck { table: string; name: string; checks: number; status: 'ok' | 'warned' | 'held' | 'never_run'; text: string | null; at: string | null }

export interface TestTable {
    id: string; key: string; name: string;
    fields: Array<{ key: string; name: string }>;
}
export interface TestTrigger { id: string; actionId: string; tableId: string; on: string[]; enabled: boolean }
export interface ScenarioTargets {
    tables: TestTable[];
    triggers: TestTrigger[];
    public: { screenIds: string[]; actionIds: string[] };
}

export interface TestsList {
    definitionVersion?: number;
    releaseId?: string;
    tests: TestSummary[];
    scenarios?: ScenarioTargets;
    checks?: TableCheck[];
    data?: DataInfo;
    coverage: ActionCoverage;
    actions?: ActionInfo[];
    triggerFindings?: TriggerFinding[];
    components?: ComponentInfo[];
    /** The screens a screen test can open (with the parts a journey names) and the personas it can look as. */
    screens?: ScreenInfo[];
    personas?: PersonaInfo[];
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
    roundId?: string;
    id: string;
    releaseId?: string;
    revision?: number;
    name: string;
    status: TestStatus;
    error?: string;
    code?: string;
    _fixHint?: string;
    runId?: string;
    retried?: boolean;
    failures: Array<{ path: string; op?: string; expected?: unknown; actual?: unknown; reason?: string; reasonMsg?: Msg }>;
}

export interface TestsRun {
    roundId?: string;
    tier?: 'full' | 'fast';
    selection?: { mode: 'pinned' | 'filtered' | 'fast' | 'full'; total: number; selected: number; omitted: number };
    releaseId?: string;
    ok: boolean;
    verdict: TestStatus;
    summary: { total: number; passed: number; failed: number; error: number; infra: number; notRun: number };
    failures: TestFailure[];
    tests: TestOutcome[];
    /** The coverage after this run, so the view shows it at once. */
    coverage?: ActionCoverage;
}

export interface TestWrite {
    /** An action test names its action, a component test its code component. */
    kind: NonNullable<RunOptions['kind']>;
    target: { actionId?: string; triggerId?: string; component?: string; screenId?: string; source?: string; table?: string; measure?: string };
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

export interface PastRun {
    roundId: string; finishedAt: string; status: TestStatus; definitionVersion?: number;
    verdict: TestStatus; selection: { selected: number; total: number };
}

export interface PastOutcome extends Omit<TestOutcome, 'name'> {
    ms: number; revision: number; wasStatus?: TestStatus | null;
    currentRevision?: number;
    captured?: { sent: number; effects: number; wouldWrite: number };
    steps: Array<{ path: string; kind: string; status: string; ms?: number; mocked?: boolean; iteration?: number | null; attempts?: number; handled?: boolean }>;
    stepsTruncated: boolean; failuresOmitted: number;
}

export interface TestsApi {
    history?(appId: string, testId: string): Promise<{ runs: PastRun[] }>;
    result?(appId: string, testId: string, roundId: string): Promise<{ tests: PastOutcome[] }>;
    list(appId: string): Promise<TestsList>;
    get(appId: string, testId: string): Promise<{ test: TestSummary & { spec: Record<string, unknown> }; revisions: TestRevision[] }>;
    create(appId: string, body: TestWrite): Promise<TestSaved>;
    revise(appId: string, testId: string, body: { expectRevision: number; spec: Record<string, unknown>; intent?: string | null }): Promise<TestSaved>;
    run(appId: string, request?: TestRunRequest): Promise<TestsRun>;
    confirm(appId: string, testId: string, intent: string, expectRevision: number): Promise<{ test: TestSummary }>;
    remove(appId: string, testId: string, expectRevision: number): Promise<{ removed: boolean }>;
    baseline(appId: string, testId: string): Promise<BaselineView>;
    approveBaseline(appId: string, testId: string, revision: number): Promise<{ revision: number }>;
    dropBaselineProposal(appId: string, testId: string): Promise<{ dropped: boolean }>;
}

/** The look of a screen test's screen as text: the one a person approved, the new one that waits, and whether the platform alone changed it. */
export interface BaselineView {
    revision: number;
    approved: { snapshot: string; at: string | null } | null;
    proposed: { snapshot: string; at: string | null } | null;
    platformOnly: boolean;
}

/** The toolbar defaults to a full round. Never turn an explicit empty selection into a full run. */
export function runBody(request?: TestRunRequest, list?: TestsList): RunOptions {
    const options = Array.isArray(request) ? { only: request } : request;
    return {
        tier: 'full', ...options,
        ...(list?.releaseId ? { expectReleaseId: list.releaseId } : {}),
        ...(typeof list?.definitionVersion === 'number' ? { expectVersion: list.definitionVersion } : {}),
    };
}

export const testsApi: TestsApi = {
    history: (appId, testId) => apiJson('GET /api/studio-apps/{id}/tests/{testId}/runs', { params: { id: appId, testId } }),
    result: (appId, testId, roundId) => apiJson('GET /api/studio-apps/{id}/tests/{testId}/runs', { params: { id: appId, testId }, query: { roundId } }),
    list: (appId) => apiJson<'GET /api/studio-apps/{id}/tests', TestsList>('GET /api/studio-apps/{id}/tests', { params: { id: appId } }),
    get: (appId, testId) => apiJson('GET /api/studio-apps/{id}/tests/{testId}', { params: { id: appId, testId } }),
    create: (appId, body) => apiJson('POST /api/studio-apps/{id}/tests', { params: { id: appId }, body: { ...body, expectRevision: 0 } }),
    revise: (appId, testId, body) => apiJson('PUT /api/studio-apps/{id}/tests/{testId}', { params: { id: appId, testId }, body }),
    run: (appId, request) => apiJson('POST /api/studio-apps/{id}/tests/run', { params: { id: appId }, body: runBody(request) }),
    confirm: (appId, testId, intent, expectRevision) => apiJson('POST /api/studio-apps/{id}/tests/{testId}/confirm', { params: { id: appId, testId }, body: { intent, expectRevision } }),
    remove: (appId, testId, revision) => apiJson('DELETE /api/studio-apps/{id}/tests/{testId}', { params: { id: appId, testId }, query: { expectRevision: String(revision) } }),
    baseline: (appId, testId) => apiJson('GET /api/studio-apps/{id}/tests/{testId}/baseline', { params: { id: appId, testId } }),
    approveBaseline: (appId, testId, revision) => apiJson('POST /api/studio-apps/{id}/tests/{testId}/baseline/approve', { params: { id: appId, testId }, body: { revision } }),
    dropBaselineProposal: (appId, testId) => apiJson('DELETE /api/studio-apps/{id}/tests/{testId}/baseline/proposal', { params: { id: appId, testId } }),
};

const testKeys = {
    list: (appId: string) => ['studio-app-tests', appId] as const,
    detail: (appId: string, testId: string) => ['studio-app-test', appId, testId] as const,
    baseline: (appId: string, testId: string) => ['studio-app-test-baseline', appId, testId] as const,
    baselines: (appId: string) => ['studio-app-test-baseline', appId] as const,
};

/** A policy, model, fixture, baseline or test edit invalidates every view of the same results. */
export async function invalidateTestResults(client: QueryClient, appId: string): Promise<void> {
    await Promise.all([
        client.invalidateQueries({ queryKey: testKeys.list(appId) }),
        client.invalidateQueries({ queryKey: ['studio-app-test', appId] }),
        client.invalidateQueries({ queryKey: ['studio-test-history', appId] }),
        client.invalidateQueries({ queryKey: goLivePreviewKey(appId) }),
    ]);
}

// An MCP client can run, change or remove a test while a person is away. Only revalidate
// the active panel on return. The small status indicator keeps its normal cache policy.
export const refreshWhenReturning = { refetchOnWindowFocus: 'always', refetchOnMount: 'always' } as const;

export function testUnavailable(error: unknown): boolean {
    return error instanceof ApiError && (error.status === 401 || error.status === 403 || error.status === 404);
}

/** The tests of the saved version of the app, idle without an app id or a QueryClientProvider. */
export function useAppTests(api: TestsApi, appId: string, panelOpen = false) {
    const { client, attached } = useOptionalQueryClient();
    const version = useOptionalAppEditor()?.version;
    return useQuery({
        queryKey: [...testKeys.list(appId), version],
        queryFn: () => api.list(appId),
        enabled: attached && !!appId,
        ...(panelOpen ? refreshWhenReturning : {}),
        staleTime: 10_000,
        retry: false,
    }, client);
}

export function useRefreshTests(appId: string) {
    const { client } = useOptionalQueryClient();
    return () => Promise.all([
        invalidateTestResults(client, appId), client.invalidateQueries({ queryKey: testKeys.baselines(appId) }),
    ]);
}

export function useTestDetail(api: TestsApi, appId: string, testId: string | null) {
    const { client, attached } = useOptionalQueryClient();
    const version = useOptionalAppEditor()?.version;
    return useQuery({
        queryKey: [...testKeys.detail(appId, testId ?? ''), version],
        queryFn: () => api.get(appId, testId as string),
        enabled: attached && !!appId && !!testId,
        ...refreshWhenReturning,
        staleTime: 10_000,
        retry: false,
    }, client);
}

/** A change to the tests: afterwards the list and every open test are read again. */
function useTestsMutation<V, R>(appId: string, fn: (v: V) => Promise<R>) {
    const { client } = useOptionalQueryClient();
    return useMutation({
        mutationFn: fn,
        onSettled: () => invalidateTestResults(client, appId),
    }, client);
}

/** A run of the tests; its answer carries the coverage after it, which the list shows at once. */
export function useRunTests(api: TestsApi, appId: string) {
    const { client } = useOptionalQueryClient();
    return useTestsMutation(appId, async (request?: TestRunRequest) => {
        const out = await api.run(appId, request);
        if (out.coverage) client.setQueriesData<TestsList>({ queryKey: testKeys.list(appId) }, (old) => (old ? { ...old, coverage: { ...old.coverage, ...out.coverage } } : old));
        // A screen test that drew a new look proposed it: the open test shows it at once.
        void client.invalidateQueries({ queryKey: testKeys.baselines(appId) });
        return out;
    });
}

/** Writes a new test, or a new revision of the one with `testId`. */
export function useSaveTest(api: TestsApi, appId: string) {
    type Save = { write: TestWrite } & ({ testId: null } | { testId: string; expectRevision: number });
    return useTestsMutation(appId, (v: Save) => (v.testId !== null
        ? api.revise(appId, v.testId, { expectRevision: v.expectRevision, spec: v.write.spec, intent: v.write.intent ?? null })
        : api.create(appId, v.write)));
}

export function useConfirmTest(api: TestsApi, appId: string) {
    return useTestsMutation(appId, (v: { testId: string; intent: string; expectRevision: number }) => api.confirm(appId, v.testId, v.intent, v.expectRevision));
}

/** Removes a test; the removed test itself is dropped from the cache first, so nothing asks for it again. */
export function useRemoveTest(api: TestsApi, appId: string) {
    const { client } = useOptionalQueryClient();
    return useTestsMutation(appId, async ({ id: testId, revision }: Pick<TestSummary, 'id' | 'revision'>) => {
        const out = await api.remove(appId, testId, revision);
        client.removeQueries({ queryKey: ['studio-test-history', appId, testId] });
        client.removeQueries({ queryKey: testKeys.detail(appId, testId) });
        return out;
    });
}

/** The look of a screen test (idle for a test without a baseline). */
export function useBaseline(api: TestsApi, appId: string, testId: string | null, wanted: boolean) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({
        queryKey: testKeys.baseline(appId, testId ?? ''),
        queryFn: () => api.baseline(appId, testId as string),
        enabled: attached && !!appId && !!testId && wanted,
        staleTime: 5_000,
        retry: false,
    }, client);
}

/** A person approves the new look (as the revision they looked at) or turns it down; the look is read again. */
export function useBaselineAnswer(api: TestsApi, appId: string, testId: string) {
    const { client } = useOptionalQueryClient();
    const done = async () => {
        await Promise.all([client.invalidateQueries({ queryKey: testKeys.baseline(appId, testId) }), invalidateTestResults(client, appId)]);
    };
    const approve = useMutation({ mutationFn: (revision: number) => api.approveBaseline(appId, testId, revision), onSuccess: done }, client);
    const drop = useMutation({ mutationFn: () => api.dropBaselineProposal(appId, testId), onSuccess: done }, client);
    return { approve, drop };
}
