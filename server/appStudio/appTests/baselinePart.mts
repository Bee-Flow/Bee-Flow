/**
 * The baselines of the screen tests as an app part (../appParts.mts): the look a person approved, as
 * text, travels with an export, an import, a template and a Solution, next to the tests it belongs to
 * (the part is left out wherever the tests are). Only the approved text travels, never its history, a
 * waiting proposal or who approved it. It is decided again on the way in: a text over
 * STUDIO_APP_TEST_SNAPSHOT_BYTES is left out, and what arrives is a PROPOSAL on the installed test,
 * never an approval: a person looks at the screen in the new place and approves it there.
 */

import { isObject } from '../mcpRunActionPolicy.mts';
import { baselineStore, overCap } from './baselines.mts';
import { defaultStore } from './runTests.mts';

export type BaselineItem = { kind: string; targetKey: string; name: string; snapshot: string };

const MAX_ITEMS = 500;
const NAME_MAX = 80;
const KEY_MAX = 200;

/** The approved baselines of the app, each named by the test it belongs to. */
export async function captureBaselines(appId: string): Promise<BaselineItem[]> {
    const tests = await defaultStore().listTests(appId, { kinds: ['screen', 'public'] });
    const byId = new Map(tests.map((t) => [t.id, t]));
    const out: BaselineItem[] = [];
    for (const b of await baselineStore().listBaselines(appId)) {
        const t = byId.get(b.testId);
        if (t && b.approved) out.push({ kind: t.kind, targetKey: t.targetKey, name: t.name, snapshot: b.approved.snapshot });
    }
    return out;
}

/** One look as a file carries it, or null when it is none (and `big` when only its size is wrong). */
function itemOf(it: unknown): BaselineItem | 'big' | null {
    if (!isObject(it) || (it.kind !== 'screen' && it.kind !== 'public')) return null;
    const { targetKey, name, snapshot } = it;
    if (typeof targetKey !== 'string' || typeof name !== 'string' || typeof snapshot !== 'string') return null;
    if (!name.trim() || name.length > NAME_MAX || !targetKey || targetKey.length > KEY_MAX) return null;
    return overCap(snapshot) !== null ? 'big' : { kind: it.kind, targetKey, name, snapshot };
}

/** What a file carries, decided again (pure). */
export function sanitizeBaselines(raw: unknown): { items: BaselineItem[]; warnings: string[] } {
    const read = (Array.isArray(raw) ? raw.slice(0, MAX_ITEMS) : []).map(itemOf);
    const items = read.filter((x): x is BaselineItem => x !== null && x !== 'big');
    const tooBig = read.filter((x) => x === 'big').length;
    const warnings = tooBig ? [`${tooBig} screen look(s) were left out: larger than a baseline may be (STUDIO_APP_TEST_SNAPSHOT_BYTES).`] : [];
    const dropped = (Array.isArray(raw) ? raw.length : 0) - items.length - tooBig;
    return { items, warnings: dropped > 0 ? [...warnings, `${dropped} screen look(s) were not understood and are left out.`] : warnings };
}

/** Into the installed app: each look waits as a proposal on its test; one without its test is left out, and said. */
export async function installBaselines(appId: string, items: BaselineItem[]): Promise<{ added: number; warnings: string[] }> {
    const store = baselineStore();
    const tests = await defaultStore().listTests(appId, { kinds: ['screen', 'public'] });
    let added = 0;
    let orphans = 0;
    for (const it of items) {
        const test = tests.find((t) => t.kind === it.kind && t.targetKey === it.targetKey && t.name === it.name);
        if (!test) { orphans += 1; continue; }
        await store.importProposal(appId, test.id, { snapshot: it.snapshot, stamp: '', defHash: '' });
        added += 1;
    }
    const warnings = [
        ...(added ? [`${added} screen look(s) arrived as proposals: a person approves each in the Tests view once the screen looks right here.`] : []),
        ...(orphans ? [`${orphans} screen look(s) were left out: their test did not arrive.`] : []),
    ];
    return { added, warnings };
}
