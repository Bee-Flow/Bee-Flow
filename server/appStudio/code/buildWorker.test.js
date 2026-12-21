'use strict';
/**
 * The build of an app's code components (./buildWorker.mts): TypeScript 7 against the schema's
 * types, the bundle with its import guard, and the build id that makes an identical build free.
 *
 * Run: cd server && node --require ./testUtils/registerFeatures.js --test appStudio/code/buildWorker.test.js
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { buildAppCode, expectedBuildId, pinOf } = require('./buildWorker.mts');
const { toolchain } = require('./typecheck.mts');
const { codeFileProblem } = require('./codeTree.mts');
const { importProblem, joinTreePath } = require('../../shared/appCode/build.mjs');
const { timelineApp, ORDERS_MODEL, TIMELINE_FILES, pgliteCodeStore } = require('./code.testkit.mts');

const haveTsc = !('error' in toolchain());
let kit;
before(async () => { kit = await pgliteCodeStore(); });
after(async () => { await kit.close(); });

const ENTRY = 'components/OrderTimeline/index.tsx';
const build = (def) => buildAppCode({ appId: 'app_a', orgId: 'org_a', def, dataModel: ORDERS_MODEL, userId: 'u_owner', store: kit.store });

test('the import guard: relative files inside the tree and the frame modules only', () => {
    const packages = ['react', '@beeflow/ui'];
    assert.equal(importProblem('./Row', packages), null);
    assert.equal(importProblem('react', packages), null);
    assert.match(importProblem('lodash', packages), /not available to app code/);
    assert.match(importProblem('/etc/passwd', packages), /not a path inside the app code/);
    assert.match(importProblem('https://cdn.example/x.js', packages), /not a path inside the app code/);
    assert.equal(joinTreePath('components/A/index.tsx', '../../lib/x'), 'lib/x');
    assert.equal(joinTreePath('components/A/index.tsx', '../../../escape'), null, 'never above the root');
});

test('a component of three files builds green, and an identical build costs nothing', { skip: !haveTsc && 'TypeScript 7 is not installed' }, async () => {
    await kit.writeAll('app_a', TIMELINE_FILES);
    const def = timelineApp();
    const first = await build(def);
    assert.equal(first.status, 'ok', JSON.stringify(first.diagnostics));
    assert.equal(first.cached, false);
    assert.deepEqual(first.imports[ENTRY], ['components/OrderTimeline/Row.tsx', 'lib/sum.ts', 'react/jsx-runtime'], 'the import graph of the build');
    const stored = await kit.store.getBuild('app_a', first.buildId);
    assert.ok(await kit.store.getBlob('app_a', stored.artifacts.bundle), 'the bundle is stored');
    const again = await build(def);
    assert.equal(again.buildId, first.buildId);
    assert.equal(again.cached, true);
    assert.equal(pinOf(again).bundle, stored.artifacts.bundle, 'a green pin names the bundle the frame loads, cached or not');
    assert.equal(expectedBuildId({ ...def, code: pinOf(first) }, ORDERS_MODEL), first.buildId, 'the gate recomputes the same id');
});

test('an empty entry file is a problem of that file with its own code, never of the generated check file', { skip: !haveTsc && 'TypeScript 7 is not installed' }, async () => {
    await kit.writeAll('app_a', TIMELINE_FILES);
    await kit.store.writeFile({ orgId: 'org_a', appId: 'app_a', path: ENTRY, text: '', userId: 'u', origin: 'ai' });
    const red = await build(timelineApp());
    assert.equal(red.status, 'failed');
    assert.ok(!red.diagnostics.some((d) => d.file === '__check.ts'), JSON.stringify(red.diagnostics));
    const empty = red.diagnostics.find((d) => d.code === 'BF1101');
    assert.deepEqual([empty.file, empty.line], [ENTRY, 1]);
    assert.match(empty.message, /exports nothing/);
    assert.doesNotMatch(JSON.stringify(red.diagnostics), /bf-typecheck-|\/tmp\//);
});

test('an entry file that is not there is said on that file with its own code', { skip: !haveTsc && 'TypeScript 7 is not installed' }, async () => {
    await kit.writeAll('app_a', TIMELINE_FILES);
    const def = timelineApp();
    def.codeComponents.OrderTimeline.entry = 'components/Gone/index.tsx';
    const red = await build(def);
    assert.equal(red.status, 'failed');
    const missing = red.diagnostics.find((d) => d.code === 'BF1102');
    assert.ok(missing, JSON.stringify(red.diagnostics));
    assert.deepEqual([missing.file, missing.line], ['components/Gone/index.tsx', 1]);
    assert.match(missing.message, /does not exist/);
    assert.ok(!red.diagnostics.some((d) => d.file === '__check.ts'));
});

test('a type error fails the build with a TS code, file and line; fixing it builds green', { skip: !haveTsc && 'TypeScript 7 is not installed' }, async () => {
    await kit.writeAll('app_a', TIMELINE_FILES);
    await kit.store.writeFile({ orgId: 'org_a', appId: 'app_a', path: 'lib/sum.ts', text: 'export function total(xs: number[]): number { return xs.join(","); }\n', userId: 'u', origin: 'ai' });
    const red = await build(timelineApp());
    assert.equal(red.status, 'failed');
    const d = red.diagnostics.find((x) => x.source === 'typescript');
    assert.equal(d.file, 'lib/sum.ts');
    assert.equal(d.line, 1);
    assert.match(d.code, /^TS\d+$/);
    await kit.writeAll('app_a', { 'lib/sum.ts': TIMELINE_FILES['lib/sum.ts'] });
    assert.equal((await build(timelineApp())).status, 'ok');
});

test('code that drifted from its schema fails: the check file holds the component to its props', { skip: !haveTsc && 'TypeScript 7 is not installed' }, async () => {
    await kit.writeAll('app_a', TIMELINE_FILES);
    const def = timelineApp();
    delete def.codeComponents.OrderTimeline.props.title;
    const out = await build(def);
    assert.equal(out.status, 'failed');
    assert.ok(out.diagnostics.some((x) => x.source === 'typescript' && x.file === ENTRY), JSON.stringify(out.diagnostics));
});

test('a tree file named like a generated file is refused, and never stands in for the schema check', { skip: !haveTsc && 'TypeScript 7 is not installed' }, async () => {
    for (const p of ['__check.ts', 'beeflow-env.d.ts', '__bf_entry.ts', 'lib/tsconfig.json/x.ts', 'vite.config.ts', 'package.json', 'node_modules/x.ts', 'styles.d.css.ts']) {
        assert.ok(codeFileProblem(p, ''), `${p} is refused`);
    }
    const drifted = { ...TIMELINE_FILES, [ENTRY]: 'export default function OrderTimeline(p: { nope: number }) { return <p>{p.nope}</p>; }\n' };
    // An older tree may hold the name already: the store takes it, the build must not.
    await kit.writeAll('app_a', { ...drifted, '__check.ts': 'export {};\n' });
    const out = await build(timelineApp());
    assert.equal(out.status, 'failed', 'the generated check is what runs');
    // The generated check found it, said on the component's entry file.
    assert.ok(out.diagnostics.some((x) => x.file === ENTRY && /does not fit the component OrderTimeline/.test(x.message)), JSON.stringify(out.diagnostics));
    await kit.store.deleteFile('app_a', '__check.ts');
    await kit.writeAll('app_a', TIMELINE_FILES);
});

test('an import outside the vendor list fails the build', { skip: !haveTsc && 'TypeScript 7 is not installed' }, async () => {
    await kit.writeAll('app_a', { ...TIMELINE_FILES, 'lib/sum.ts': "import pad from 'left-pad';\nexport function total(xs: number[]): number { return xs.length + pad.length; }\n" });
    const out = await build(timelineApp());
    assert.equal(out.status, 'failed');
    assert.ok(out.diagnostics.some((x) => x.source === 'bundle' && /left-pad/.test(x.message)), JSON.stringify(out.diagnostics));
    await kit.writeAll('app_a', TIMELINE_FILES);
});

test('a typed screen composes the operational components and forwards an approved event', { skip: !haveTsc && 'TypeScript 7 is not installed' }, async () => {
    const source = `
        import { ResourcePlanner, EstimateSheet, WorkQueue, type WorkItem } from '@beeflow/ui';
        export default function OrderTimeline(props: OrderTimelineProps) {
            const items: WorkItem[] = (props.orders ?? []).map(row => ({ id: row.id, title: row.name ?? '' }));
            const complete = async (id: string) => (await props.emit('approve', id)).ok;
            return <>
                <WorkQueue items={items} onAction={complete} />
                <ResourcePlanner resources={[]} bookings={[]} days={7} onMove={next => complete(next.id)} />
                <EstimateSheet lines={items.map(row => ({ ...row, quantity: 1, unitCost: null }))} />
            </>;
        }`;
    await kit.writeAll('app_a', { ...TIMELINE_FILES, [ENTRY]: source });
    const answer = await build(timelineApp());
    assert.equal(answer.status, 'ok', JSON.stringify(answer.diagnostics));
});

test('a custom page can page typed records and review the result of its own action', { skip: !haveTsc && 'TypeScript 7 is not installed' }, async () => {
    const def = timelineApp();
    def.codeComponents.OrderTimeline.queries = { find: { params: { q: 'string', cursor: 'cursor' }, shape: { table: 'tbl_orders' } } };
    const source = `
        import { useQuery } from '@beeflow/app';
        export default function OrderTimeline({ emit }: OrderTimelineProps) {
            const page = useQuery<OrderTimeline_find_Row>('find', { q: 'north' });
            const approve = async (item: OrderTimeline_find_Row) => {
                const reply = await emit('approve', { id: item.id, version: item.updated_at ?? null });
                if (reply.ok && reply.result === true) await page.refresh();
            };
            if (page.error) return <button onClick={page.refresh}>Retry</button>;
            return <main>
                {page.rows.map(row => <button key={row.id} onClick={() => approve(row)}>{row.name}</button>)}
                {page.hasMore && <button onClick={page.loadMore} disabled={page.loadingMore}>Next</button>}
            </main>;
        }`;
    await kit.writeAll('app_a', { ...TIMELINE_FILES, [ENTRY]: source });
    const answer = await build(def);
    assert.equal(answer.status, 'ok', JSON.stringify(answer.diagnostics));
});
