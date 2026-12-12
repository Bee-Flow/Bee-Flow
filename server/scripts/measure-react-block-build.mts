/**
 * Measure the server's React block build on one fixed reference block: compile (esbuild) and
 * type check (TypeScript 7, appStudio/code/typecheck.mts), each run on a fresh source so no
 * cache answers, and report p50 / p95 / max per step. Also reports what the type check adds to
 * the server image: the size on disk of the packages it needs at run time.
 *
 *   cd server && node scripts/measure-react-block-build.mts [runs=40]
 *
 * The reference block is a table with a filter and a total over a data model of two tables; its
 * numbers are the ones docs/docs/studio/apps-code.md quotes.
 */

import { readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { compileReactSource } from '../stores/cms/reactBlock.mts';
import { typecheckReactBlock, toolchainName } from '../appStudio/code/typecheck.mts';

const nodeRequire = createRequire(import.meta.url);

const REFERENCE = `import { useMemo, useState } from 'react';

export default function Orders({ orders, customers, title, emit }: BlockProps) {
  const [query, setQuery] = useState('');
  const byId = useMemo(() => new Map((customers ?? []).map((c) => [c.id, c] as const)), [customers]);
  const shown = useMemo(() => (orders ?? []).filter((o) => {
    const who = byId.get(String(o.customer ?? ''));
    return !query || (who?.name ?? '').toLowerCase().includes(query.toLowerCase());
  }), [orders, byId, query]);
  const total = shown.reduce((sum, o) => sum + (o.amount ?? 0), 0);
  return (
    <section className="bf-card">
      <h2>{String(title)}</h2>
      <input className="bf-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Customer" />
      <table>
        <thead><tr><th>Customer</th><th>Status</th><th>Amount</th></tr></thead>
        <tbody>
          {shown.map((o) => (
            <tr key={o.id} onClick={() => void emit('pick', { id: o.id })}>
              <td>{byId.get(String(o.customer ?? ''))?.name ?? '-'}</td>
              <td><span className="bf-pill">{o.status ?? ''}</span></td>
              <td>{(o.amount ?? 0).toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="bf-muted">Total {total.toFixed(2)}</p>
    </section>
  );
}
`;

const DATA_MODEL = {
    tables: [
        { id: 'tbl_orders', key: 'orders', fields: [
            { key: 'customer', type: 'relation' }, { key: 'status', type: 'select' }, { key: 'amount', type: 'number' },
        ] },
        { id: 'tbl_customers', key: 'customers', fields: [{ key: 'name', type: 'text' }, { key: 'email', type: 'text' }] },
    ],
};
const INPUTS = {
    orders: { kind: 'records', tableId: 'tbl_orders' },
    customers: { kind: 'records', tableId: 'tbl_customers' },
    title: { kind: 'static', value: 'Orders' },
};
const EVENTS = { pick: 'act_pick' };

function percentile(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0;
    const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[Math.max(0, i)];
}

function summary(values: number[]): { p50: number; p95: number; max: number } {
    const sorted = [...values].sort((a, b) => a - b);
    const round = (n: number) => Math.round(n);
    return { p50: round(percentile(sorted, 50)), p95: round(percentile(sorted, 95)), max: round(sorted[sorted.length - 1] ?? 0) };
}

function dirBytes(dir: string): number {
    let total = 0;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) total += dirBytes(full);
        else if (entry.isFile()) total += statSync(full).size;
    }
    return total;
}

function packageDir(name: string): string | null {
    try {
        return path.dirname(nodeRequire.resolve(`${name}/package.json`));
    } catch {
        return null;
    }
}

async function main(): Promise<void> {
    const runs = Math.max(1, Number.parseInt(process.argv[2] || '40', 10) || 40);
    const compileMs: number[] = [];
    const checkMs: number[] = [];
    const totalMs: number[] = [];
    let failures = 0;
    for (let i = 0; i < runs; i += 1) {
        // A fresh source per run: neither the compile cache nor the type check cache answers.
        const source = `${REFERENCE}\n// run ${i} ${Date.now()}\n`;
        const t0 = performance.now();
        const compiled = await compileReactSource(source);
        const t1 = performance.now();
        const checked = await typecheckReactBlock({ source, inputs: INPUTS, events: EVENTS, dataModel: DATA_MODEL });
        const t2 = performance.now();
        if (!compiled.ok || !checked.ok) {
            failures += 1;
            if (failures === 1) console.error(JSON.stringify({ compiled: compiled.ok || compiled.error, checked }, null, 2));
        }
        compileMs.push(t1 - t0);
        checkMs.push(t2 - t1);
        totalMs.push(t2 - t0);
    }
    const platformPackage = `@typescript/typescript-${process.platform}-${process.arch}`;
    const packages = ['typescript', platformPackage, '@types/react', '@types/react-dom'];
    const sizes = Object.fromEntries(packages.map((name) => {
        const dir = packageDir(name);
        return [name, dir ? Math.round(dirBytes(dir) / 1024 / 102.4) / 10 : null];
    }));
    const growthMb = Math.round(Object.values(sizes).reduce<number>((s, v) => s + (v ?? 0), 0) * 10) / 10;
    console.log(JSON.stringify({
        toolchain: toolchainName(), runs, failures,
        compileMs: summary(compileMs), typecheckMs: summary(checkMs), totalMs: summary(totalMs),
        imageGrowthMb: { total: growthMb, perPackage: sizes },
        node: process.version, platform: `${process.platform}-${process.arch}`,
    }, null, 2));
}

await main();
