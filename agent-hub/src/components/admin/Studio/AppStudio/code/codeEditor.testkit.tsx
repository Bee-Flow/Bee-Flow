/**
 * Test kit: an app with one declared code component (OrderTable) and its code as the server's code
 * routes answer, seeded in a query client so the editor parts that read it make no request.
 * Only tests import this.
 */
import type { ReactElement, ReactNode } from 'react';
import { DndContext } from '@dnd-kit/core';
import { EDITOR_PREF_KEY } from '@/components/automation/Builder/flow/settings/codeStep/monaco';
import { testQueryClient, withQueryClient } from '@/test/queryWrapper';
import { setDemoTransport } from '@/utils/helpers';
import scopedStorage, { setCurrentUser } from '@/utils/scopedStorage';
import { EditorChromeContext, type EditorChromeValue } from '../editor/EditorChromeContext';
import type { AppDefinition } from '../inspector/appDefinition';
import { AppEditorProvider, useAppEditor } from '../state/AppEditorContext';
import { BLANK_APP } from '../state/sampleDefinitions';
import type { CodeOverview } from './appCodeApi';
import { codeOverviewKey } from './useCodeBuildState';

const APP_ID = 'app_code1';
export const ENTRY = 'components/OrderTable/index.tsx';

/** BLANK_APP with OrderTable declared (and `extra` on top). */
export function codeApp(extra: Record<string, unknown> = {}): AppDefinition {
    const app = {
        ...BLANK_APP,
        codeComponents: {
            OrderTable: {
                label: 'Order table', entry: ENTRY, events: {}, vars: {}, targets: {}, public: false, phone: 'notice',
                props: { title: { type: 'string', default: 'Orders' }, dense: { type: 'boolean' }, tone: { type: 'enum', values: ['calm', 'loud'] } },
            },
        },
        code: { tree: `sha256:${'a'.repeat(64)}`, build: `sha256:${'b'.repeat(64)}`, schema: `sha256:${'c'.repeat(64)}` },
        ...extra,
    };
    return JSON.parse(JSON.stringify(app));
}

/**
 * The app's tables, as the inspector's table pickers read them (the server's code.testkit.mts
 * ORDERS_MODEL): orders (name, status, amount), people (name only) and a raw table.
 */
export const TABLES = [
    { id: 'tbl_orders', key: 'orders', name: 'Orders', fields: [{ key: 'name', label: 'Name', type: 'text' }, { key: 'status', label: 'Status', type: 'select' }, { key: 'amount', label: 'Amount', type: 'number' }] },
    { id: 'tbl_people', key: 'people', name: 'People', fields: [{ key: 'name', label: 'Name', type: 'text' }] },
    { id: 'tbl_raw', key: 'raw_orders', name: 'Raw orders', layer: 'raw', fields: [{ key: 'name', label: 'Name', type: 'text' }] },
];

const OVERVIEW: CodeOverview = {
    off: null,
    files: [
        { path: 'lib/sum.ts', size: 40, version: 1, origin: 'ai', updatedAt: null },
        { path: ENTRY, size: 120, version: 2, origin: 'ai', updatedAt: null },
    ],
    components: ['OrderTable'],
    build: { buildId: `sha256:${'b'.repeat(64)}`, status: 'failed', diagnostics: [{ file: ENTRY, line: 3, col: 9, code: 'TS2551', message: 'Property "totl" does not exist.' }], createdAt: null, artifact: null },
    stale: false,
    current: null,
};

/** Shows the draft's `code` pin as text, so a test can read what a build put in the draft. */
export function DraftPin() {
    const { definition } = useAppEditor();
    return <output data-testid="draft-pin">{JSON.stringify((definition as { code?: unknown } | null)?.code ?? null)}</output>;
}

const ENTRY_FILE = { path: ENTRY, version: 2, text: 'export function OrderTable() { return null; }' };

/** The overview the server answers for the build a request names (null: the stored pin's). */
export type OverviewAnswer = (build: string | null) => CodeOverview;
let overviewAnswer: OverviewAnswer = () => OVERVIEW;

/** OVERVIEW with `build` in place of its build (and `extra` on top): what the server says about another build. */
export function overviewOf(build: Partial<NonNullable<CodeOverview['build']>> | null, extra: Partial<CodeOverview> = {}): CodeOverview {
    return { ...OVERVIEW, build: build ? { ...(OVERVIEW.build as NonNullable<CodeOverview['build']>), diagnostics: [], ...build } : null, ...extra };
}

/** A read of the code routes as the seeds answer it (a refetch then finds what the cache held); any other file is new and empty. */
function seeded(url: string): CodeAnswer {
    const query = new URL(url, 'http://test.invalid').searchParams;
    if (url.includes('/code/file')) {
        const path = query.get('path') ?? '';
        return { body: path === ENTRY ? ENTRY_FILE : { path, version: 1, text: '' } };
    }
    if (url.split('?')[0].endsWith('/code')) return { body: overviewAnswer(query.get('build')) };
    return { body: {} };
}

export interface CodeRequest { method: string; url: string; body: unknown }
type CodeAnswer = { status?: number; body: unknown };

/**
 * Answer the code routes through the demo transport (no request leaves the test) with the plain
 * text box in place of the rich editor; every request lands in the returned list. `overview`
 * answers a read of the build state (default: OVERVIEW for every build); `read` answers any other
 * read first (null: the seeds answer it). Undo with stopServing.
 */
export function serveCode(answer: (req: CodeRequest) => CodeAnswer | Promise<CodeAnswer>, overview?: OverviewAnswer, read?: (req: CodeRequest) => CodeAnswer | null): CodeRequest[] {
    const seen: CodeRequest[] = [];
    overviewAnswer = overview ?? (() => OVERVIEW);
    setCurrentUser('u_code_test');
    scopedStorage.setItem(EDITOR_PREF_KEY, 'plain');
    setDemoTransport(async (url, init) => {
        const req = { method: String(init?.method ?? 'GET'), url: String(url), body: typeof init?.body === 'string' ? JSON.parse(init.body) : null };
        seen.push(req);
        const out = req.method === 'GET' ? (read?.(req) ?? seeded(req.url)) : await answer(req);
        return new Response(JSON.stringify(out.body), { status: out.status ?? 200, headers: { 'Content-Type': 'application/json' } });
    });
    return seen;
}

export function stopServing(): void {
    setDemoTransport(null);
    overviewAnswer = () => OVERVIEW;
    scopedStorage.removeItem(EDITOR_PREF_KEY);
    setCurrentUser(null);
}

/** `ui` inside the editor's providers, on `definition`, with the code of OVERVIEW already loaded. */
export function inCodeEditor(ui: ReactNode, definition: AppDefinition = codeApp(), chrome: Partial<EditorChromeValue> = {}): ReactElement {
    const client = testQueryClient();
    client.setQueryData(['studio-apps', 'catalog'], { components: {} });
    client.setQueryData(['app-code', APP_ID], OVERVIEW);
    // The panel asks for the build the draft pins (useCodeBuildState).
    const pinned = (definition as { code?: { build?: unknown } }).code?.build;
    client.setQueryData(codeOverviewKey(APP_ID, typeof pinned === 'string' ? pinned : null), OVERVIEW);
    client.setQueryData(['app-code-file', APP_ID, ENTRY], ENTRY_FILE);
    client.setQueryData(['studio-app-tables', APP_ID], TABLES);
    return withQueryClient(
        <EditorChromeContext.Provider value={{ appId: APP_ID, ...chrome }}>
            <AppEditorProvider app={{ definition, version: 1 }}>
                <DndContext>{ui}</DndContext>
            </AppEditorProvider>
        </EditorChromeContext.Provider>,
        client,
    );
}
