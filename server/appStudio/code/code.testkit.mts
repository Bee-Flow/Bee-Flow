/**
 * Shared set-up for the tests of code components: one small app with a declared component
 * (OrderTimeline: a records binding on the orders table, a title, an approve event) and the data
 * model that goes with it, plus the files of a component that builds.
 *
 *   timelineApp({ instances })   a canonical definition with `instances` placements
 *   ORDERS_MODEL                 the data model (orders: name, status, amount)
 *   TIMELINE_FILES               a three-file component that type-checks against the schema
 *   pgliteCodeStore()            a code store and an organisation library store on one PGlite
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
type Obj = Record<string, unknown>;

/** Generate import declarations for the in-memory app. Its module paths
 * resolve against the test project, independently of the server package. */
export function appSource(imports: Record<string, string>, body: string): string {
    const lines = Object.entries(imports).map(([binding, specifier]) => `import ${binding} from ${JSON.stringify(specifier)};`);
    return [...lines, body].join('\n');
}

export const ORDERS_MODEL: Obj = Object.freeze({
    tables: [
        { id: 'tbl_orders', key: 'orders', name: 'Orders', fields: [
            { key: 'name', type: 'text' }, { key: 'status', type: 'select' }, { key: 'amount', type: 'number' },
        ] },
        { id: 'tbl_people', key: 'people', name: 'People', fields: [{ key: 'name', type: 'text' }] },
        { id: 'tbl_raw', key: 'raw_orders', name: 'Raw orders', layer: 'raw', fields: [{ key: 'name', type: 'text' }] },
    ],
}) as Obj;

export const TIMELINE_DECL: Obj = Object.freeze({
    label: 'Order timeline',
    entry: 'components/OrderTimeline/index.tsx',
    props: {
        orders: { type: 'binding', bindingKinds: ['records'], shape: { fields: { name: 'string', status: 'string', amount: 'number' } } },
        title: { type: 'string', default: 'Orders' },
        tone: { type: 'enum', values: ['calm', 'loud'] },
    },
    events: { approve: { returns: true } },
}) as Obj;

export const TIMELINE_FILES: Readonly<Record<string, string>> = Object.freeze({
    'components/OrderTimeline/index.tsx': [
        "import { Row } from './Row';",
        "import { total } from '../../lib/sum';",
        'export default function OrderTimeline(props: OrderTimelineProps) {',
        '    const rows = props.orders ?? [];',
        '    return (<section><h2>{props.title} ({total(rows.map((r) => r.amount ?? 0))})</h2>',
        "        {rows.map((r) => <Row key={r.id} name={r.name ?? ''} onApprove={() => { void props.emit('approve', r.id); }} />)}</section>);",
        '}',
        '',
    ].join('\n'),
    'components/OrderTimeline/Row.tsx': [
        'export function Row({ name, onApprove }: { name: string; onApprove: () => void }) {',
        '    return <p>{name} <button onClick={onApprove}>Approve</button></p>;',
        '}',
        '',
    ].join('\n'),
    'lib/sum.ts': 'export function total(xs: number[]): number { return xs.reduce((a, b) => a + b, 0); }\n',
});

/**
 * A code store on PGlite with the shipped DDL and two apps (`app_a`, `app_b`) to write into:
 *   const { store, writeAll, close } = await pgliteCodeStore();
 */
export async function pgliteCodeStore(): Promise<{
    store: import('../../stores/studioAppCode/codeStore.mts').CodeStore;
    /** The organisation libraries on the same database. */
    libraries: import('../../stores/studioAppCode/orgLibraries.mts').OrgLibraryStore;
    transact: NonNullable<import('../../stores/studioAppCode/codeStore.mts').Queryable['withTransaction']>;
    writeAll: (appId: string, files: Record<string, string>) => Promise<void>;
    query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
    close: () => Promise<void>;
}> {
    const { pgliteDb } = nodeRequire('../../testUtils/pgliteDb') as { pgliteDb: () => { pg: { exec: (sql: string) => Promise<unknown>; close: () => Promise<void> }; db: import('../../stores/studioAppCode/codeStore.mts').Queryable } };
    const { makeCodeStore } = nodeRequire('../../stores/studioAppCode/codeStore.mts') as typeof import('../../stores/studioAppCode/codeStore.mts');
    const { CODE_DDL } = nodeRequire('../../stores/ddl/studio-app-code-2026-12.js') as { CODE_DDL: readonly string[] };
    const { pg, db } = pgliteDb();
    await pg.exec(`CREATE TABLE studio_apps (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, definition JSONB NOT NULL DEFAULT '{}'::jsonb, published_definition JSONB, is_published BOOLEAN NOT NULL DEFAULT false);
        CREATE TABLE studio_app_versions (id TEXT PRIMARY KEY, app_id TEXT NOT NULL, definition JSONB NOT NULL, lane TEXT NOT NULL DEFAULT 'checkpoint', published_version INT, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
        INSERT INTO studio_apps (id, user_id) VALUES ('app_a', 'u_owner'), ('app_b', 'u_owner');`);
    for (const sql of CODE_DDL) await pg.exec(sql);
    const { LIBRARY_DDL } = nodeRequire('../../stores/ddl/studio-org-libraries-2026-12.js') as { LIBRARY_DDL: readonly string[] };
    for (const sql of LIBRARY_DDL) await pg.exec(sql);
    const { makeOrgLibraryStore } = nodeRequire('../../stores/studioAppCode/orgLibraries.mts') as typeof import('../../stores/studioAppCode/orgLibraries.mts');
    const connection = db as typeof db & { tx: NonNullable<typeof db.withTransaction> };
    const store = makeCodeStore({ query: db.query, withTransaction: connection.tx });
    const writeAll = async (appId: string, files: Record<string, string>): Promise<void> => {
        for (const [path, text] of Object.entries(files)) await store.writeFile({ orgId: 'org_a', appId, path, text, userId: 'u_owner', origin: 'ai' });
    };
    return { store, libraries: makeOrgLibraryStore(db), writeAll, transact: connection.tx, query: (sql: string, params?: unknown[]) => db.query(sql, params), close: () => pg.close() };
}

export interface Placement { id: string; values?: Obj; events?: Obj; queries?: Obj; vars?: Obj; targets?: Obj; enabled?: boolean }

/** A canonical app with OrderTimeline declared and placed once per entry of `instances`. */
export function timelineApp(instances: Placement[] = [], extra: Obj = {}): Obj {
    const { emptyDefinition } = nodeRequire('../componentSpecs') as { emptyDefinition: (name: string) => Obj };
    const { canonicalizeAppDefinition } = nodeRequire('../canonicalize') as { canonicalizeAppDefinition: (d: unknown) => { def: Obj } };
    const def = emptyDefinition('Timeline') as Obj & { screens: Array<{ sections: Array<{ children: unknown[] }> }> };
    def.actions = { act_approve1: { kind: 'sequence', steps: [{ kind: 'toast', message: 'Approved' }], resultShape: { type: 'boolean' } } };
    def.codeComponents = { OrderTimeline: structuredClone(TIMELINE_DECL) };
    for (const p of instances) {
        def.screens[0].sections[0].children.push({
            id: p.id, type: 'code_component', style: { span: 12 }, visible: true,
            props: {
                component: 'OrderTimeline', ...(p.values ? { values: p.values } : {}), ...(p.events ? { events: p.events } : {}),
                ...(p.queries ? { queries: p.queries } : {}), ...(p.vars ? { vars: p.vars } : {}), ...(p.targets ? { targets: p.targets } : {}),
                ...(p.enabled === false ? { enabled: false } : {}),
            },
        });
    }
    Object.assign(def, extra);
    return canonicalizeAppDefinition(def).def;
}
