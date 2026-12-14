// The warehouse UI's tests: a run, a source, the overview, and a WarehouseApi whose members are
// spies answering from these. Person values never come from the server, so the fakes hold none.
import { vi } from 'vitest';
import type { DataRun, IntegrationChoice, NewDatabaseConnection, Inspection, PlanAnswer, PlanStep, SourceArgs, SourceSettings, SourceView, TrialResult, WarehouseApi, WarehouseView } from '@/api/studioWarehouse';

/** The id of the owner's saved database connection in the fakes. */
export const DB_CONNECTION = '11111111-2222-3333-4444-555555555555';

export const RUN = (over: Partial<DataRun> = {}): DataRun => ({
    jobId: '7', kind: 'load', lane: 'write', tableId: 'tbl_raw001', sourceId: 'conn_orders', status: 'done', trigger: 'manual', attempt: 1,
    rowsIn: 1200, inserted: 1000, updated: 150, deleted: 0, rejected: 50, truncated: false, errorCode: null, error: null,
    queuedAt: '2026-12-10T09:00:00.000Z', startedAt: '2026-12-10T09:00:01.000Z', endedAt: '2026-12-10T09:03:06.000Z', durationMs: 185_000, lagSeconds: null, ...over,
});

export const SOURCE = (over: Partial<SourceView> = {}): SourceView => ({
    id: 'conn_orders', name: 'Orders', kind: 'rest', target: 'tbl_raw001', strategy: 'incremental', everyMinutes: 60,
    confirmed: true, confirmedAt: '2026-12-09T00:00:00.000Z', paused: false, pausedReason: null, block: null, lastRun: RUN(), ...over,
});

export const VIEW = (over: Partial<WarehouseView> = {}): WarehouseView => ({
    orgId: 'org-1',
    available: { ok: true, code: null, message: null },
    declaration: { text: 'The declaration.', version: 1, tier: 'managed', required: false, accepted: false, acceptedAt: null },
    engine: { ok: true, message: null },
    sources: [SOURCE()],
    tables: [{ id: 'tbl_raw001', key: 'orders_raw', name: 'Orders (raw)', rows: 1000, subjectFields: [] }],
    ...over,
});

/** The first page of a source as the server answers it: the e-mail column only as a profile. */
export const INSPECTION: Inspection = {
    sourceId: 'conn_orders', read: 3, more: true,
    columns: [
        { key: 'order_id', type: 'text', filled: 3, distinct: 3, keyCandidate: true, cursorCandidate: false },
        { key: 'email', type: 'text', filled: 3, distinct: 3, keyCandidate: false, cursorCandidate: false, personal: 'email' },
        { key: 'updated_at', type: 'datetime', filled: 3, distinct: 3, keyCandidate: false, cursorCandidate: true },
    ],
    keyCandidates: [['order_id']], cursorCandidates: ['updated_at'],
    classification: [{ key: 'email', kind: 'email', by: 'values', confidence: 'confirmed' }],
    rows: [{ order_id: 'o1', updated_at: '2026-12-01' }, { order_id: 'o2', updated_at: '2026-12-02' }, { order_id: 'o3', updated_at: '2026-12-03' }],
    personalColumns: [{ key: 'email', kind: 'email', rows: 3, filled: 3, distinct: 3 }],
};

export const TRIAL: TrialResult = {
    mode: 'trial', sourceId: 'conn_orders',
    trial: { read: 3, more: true, rows: 2, rejected: 1, rejects: [{ field: 'order_id', reason: 'the key is empty', code: 'key_empty', count: 1 }], missingKey: [] },
    rows: INSPECTION.rows.slice(0, 2), personalColumns: INSPECTION.personalColumns,
};

/** Two connected integrations: one with an action that lists rows, one without. */
const INTEGRATIONS: IntegrationChoice[] = [
    { id: 'contacts', label: 'Contacts', tools: [{ name: 'contacts_list', label: 'List contacts', rowsPath: 'contacts' }] },
    { id: 'notes', label: 'Notes', tools: [] },
];

const KEY_MISSING = { reason: 'key_missing', key: 'studio_warehouse.problem.key_missing', values: {}, text: 'The rows of the source do not have the columns chosen to identify a row. Choose columns that the rows have.' };

export function fakeApi(view: WarehouseView, runs: DataRun[] = [RUN(), RUN({ jobId: '6', status: 'failed', errorCode: 'key_missing', error: 'The rows have no key.', problem: KEY_MISSING, rowsIn: 20, inserted: 0, updated: 0, rejected: 0, durationMs: 900 })]) {
    const { sourceId: _s, ...planned } = INSPECTION;
    const { sourceId: _t, ...tried } = TRIAL;
    const planSpy = vi.fn((_appId: string, _step: PlanStep, _source: SourceArgs) => undefined);
    const answers: PlanAnswer = { inspect: planned, trial: tried, save: { saved: true, created: true, source: { id: 'conn_new001', name: 'Orders' }, table: { id: 'tbl_new001', key: 'orders_raw' } } };
    const api = {
        overview: vi.fn(async () => view),
        runs: vi.fn(async () => runs),
        runNow: vi.fn(async () => ({ jobId: '8', existing: false })),
        confirm: vi.fn(async () => ({ confirmed: ['conn_orders'] })),
        pause: vi.fn(async () => ({ paused: true, cancelled: 0 })),
        acceptDeclaration: vi.fn(async () => ({ ...view.declaration, accepted: true, available: true })),
        connections: vi.fn(async () => ({ connections: [{ provider: 'example_crm', status: 'active' }], note: '' })),
        integrations: vi.fn(async () => ({ integrations: INTEGRATIONS })),
        settings: vi.fn(async (_a: string, _sourceId: string, _s: SourceSettings) => ({ saved: true as const })),
        inspect: vi.fn(async () => INSPECTION),
        trial: vi.fn(async () => TRIAL),
        aiValues: vi.fn(async () => ({ objectIds: [] as string[] })),
        setAiValues: vi.fn(async (_a: string, objectId: string, enabled: boolean) => ({ objectId, enabled })),
        // A generic method cannot be a vi.fn and keep its type: planSpy records, the method answers.
        plan: async (appId, step, source) => { planSpy(appId, step, source); return answers[step]; },
        updateFile: vi.fn(async (_app: string, _source: string, input: import('@/api/studioWarehouse').FileUpdateInput): Promise<import('@/api/studioWarehouse').FileReview> => ({
            saved: input.action === 'save', version: 3, compatible: true, read: 8, more: false, accepted: 8, rejected: 0,
            duplicates: 0, extra: 0, missing: [], keys: ['ext_id'], reconciles: false,
        })),
        uploadFile: vi.fn(async () => ({ id: 'att_001' })),
        remove: vi.fn(async (_a: string, sourceId: string, _reason?: string) => ({ removed: true as const, sourceId, tableId: 'tbl_raw001', cancelledRuns: 0 })),
        erase: vi.fn(async (_a: string, _table: string, _subject: string) => ({ keys: 1, rows: 2 })),
        databaseConnections: vi.fn(async (_a: string) => ({ connections: [{ id: DB_CONNECTION, label: 'Orders database', engine: 'postgres' as const, server: 'db.example.com', database: 'orders' }] })),
        testDatabaseConnection: vi.fn(async (_a: string, _c: NewDatabaseConnection) => ({ relations: 3, limited: false })),
        saveDatabaseConnection: vi.fn(async (_a: string, c: NewDatabaseConnection) => ({ id: DB_CONNECTION, label: c.label || 'New', engine: c.engine ?? 'postgres' as const, server: c.host, database: c.database })),
        browseDatabase: vi.fn(async (_a: string, i: { relation?: string }) => (i.relation
            ? { columns: [{ name: 'OrderId', type: 'integer' }, { name: 'Email', type: 'text' }, { name: 'ChangedOn', type: 'timestamp' }] }
            : { relations: [{ schema: 'public', name: 'orders', view: false }, { schema: 'public', name: 'open_orders', view: true }] })),
        makeInbox: vi.fn(async (_a: string, _s: string) => ({ path: '/api/studio-warehouse-inbox/inb_0123456789abcdef', secret: 'bfi_fake' })),
    } satisfies WarehouseApi;
    // `answers` is what plan gives per step; a test replaces one to try another answer.
    return { ...api, planSpy, answers };
}
