// The test data of an app (server: routes/studioApps/tests.mts, appTests/testData.mts): the rows each
// table starts from in the app's test copy, and the personas a test acts as. Read and written as one
// set; edge rows are proposed from the data model and only kept when the person saves them. The api
// object is injectable (tests); the hooks are idle without a QueryClientProvider.

import { useMutation, useQuery } from '@tanstack/react-query';
import { apiJson } from '@/api/typedRequest';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { readOrgGroups } from '@/api/queries/orgGroups';
import { invalidateTestResults } from './testsApi';

export type TestRow = Record<string, unknown> & { $key?: string; $by?: string };

export interface TestDataField {
    key: string;
    name: string;
    type: string;
    options?: Array<string | { value?: unknown; label?: unknown }>;
    required?: boolean;
    relation?: { table: string };
}

export interface TestDataTable {
    id: string;
    key: string;
    name: string;
    fields: TestDataField[];
    rows: TestRow[];
}

export interface Persona {
    [field: string]: unknown;
    key: string;
    label?: string;
    role?: string;
    groups?: string[];
    attrs?: Record<string, unknown>;
}

/** A role a persona can have; `everyone`: the built-in role of everyone who opens the app (it has no name of its own). */
export interface PersonaRole {
    key: string;
    name: string;
    everyone?: boolean;
}

export interface TestData {
    set: string;
    sets: string[];
    tables: TestDataTable[];
    personas: Persona[];
    roles: PersonaRole[];
    rows: number;
    maxRows: number;
}

interface ProposedTable {
    id: string;
    name: string;
    edgeRows: TestRow[];
}

/** A group of the organisation a persona can be in, by its name. */
export interface GroupChoice {
    id: string;
    name: string;
}

export interface TestDataApi {
    read(appId: string): Promise<TestData>;
    groups(): Promise<GroupChoice[]>;
    write(appId: string, body: { set?: string; tables?: Record<string, TestRow[]>; personas?: Persona[] }): Promise<TestData>;
    propose(appId: string, tableId: string): Promise<{ tables: ProposedTable[] }>;
}

export const testDataApi: TestDataApi = {
    read: (appId) => apiJson<'GET /api/studio-apps/{id}/tests/data', TestData>('GET /api/studio-apps/{id}/tests/data', { params: { id: appId } }),
    write: (appId, body) => apiJson<'PUT /api/studio-apps/{id}/tests/data', TestData>('PUT /api/studio-apps/{id}/tests/data', { params: { id: appId }, body }),
    groups: async () => ((await readOrgGroups()) ?? []).map((g) => ({ id: g.id, name: g.name || '' })),
    propose: (appId, tableId) => apiJson<'POST /api/studio-apps/{id}/tests/data/propose', { tables: ProposedTable[] }>('POST /api/studio-apps/{id}/tests/data/propose', { params: { id: appId }, body: { tables: [tableId] } }),
};

const testDataKey = (appId: string) => ['studio-app-test-data', appId] as const;

/** The test data of the app; idle without an app id or a QueryClientProvider. */
export function useTestData(api: TestDataApi, appId: string) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({ queryKey: testDataKey(appId), queryFn: () => api.read(appId), enabled: attached && !!appId, staleTime: 10_000, retry: false }, client);
}

/** The groups a persona can be put in (the organisation's groups the person may pick); none while loading. */
export function useGroupChoices(api: TestDataApi) {
    const { client, attached } = useOptionalQueryClient();
    return useQuery({ queryKey: ['studio-app-test-groups'], queryFn: () => api.groups(), enabled: attached, staleTime: 60_000, retry: false }, client);
}

/** A write of the test data: its answer is the test data as stored, kept at once. */
export function useSaveTestData(api: TestDataApi, appId: string) {
    const { client } = useOptionalQueryClient();
    return useMutation({
        mutationFn: (body: Parameters<TestDataApi['write']>[1]) => api.write(appId, body),
        onSuccess: (data) => {
            client.setQueryData(testDataKey(appId), data);
            return invalidateTestResults(client, appId);
        },
    }, client);
}

/** The values of a choice field. */
export function choicesOf(field: TestDataField): string[] {
    return (field.options ?? []).map((o) => (typeof o === 'object' && o !== null ? String(o.value ?? o.label ?? '') : String(o))).filter(Boolean);
}

/** A value as the grid edits it, and back as the field takes it (a number stays a number; an empty cell is no value). */
export function cellText(v: unknown): string {
    if (v === null || v === undefined) return '';
    // A relation names a row of the test data ({ "$ref": "<table>.<row name>" }): the cell shows the row name.
    const ref = refOf(v);
    if (ref !== null) return ref;
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

function refOf(v: unknown): string | null {
    if (typeof v !== 'object' || v === null || typeof (v as { $ref?: unknown }).$ref !== 'string') return null;
    const ref = (v as { $ref: string }).$ref;
    return ref.slice(ref.lastIndexOf('.') + 1);
}

export function cellValue(field: TestDataField, text: string): unknown {
    if (text === '') return null;
    if (field.type === 'relation' && field.relation?.table) return { $ref: `${field.relation.table}.${text.trim()}` };
    if (field.type === 'number' && !text.startsWith('@')) {
        const n = Number(text);
        return Number.isFinite(n) ? n : text;
    }
    if (field.type === 'json' || field.type === 'multiselect') {
        try { return JSON.parse(text); } catch { return text; }
    }
    return text;
}
