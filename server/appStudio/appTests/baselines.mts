/**
 * The baseline of a screen test, as the text of what the screen showed the last time a person
 * approved it (stores/studioApp/testBaselines.mts keeps it). A run compares what it drew with it:
 *
 *   same       nothing differs
 *   changed    the screen differs and something of the app (its definition, its test data) or
 *              nothing at all explains it: the test fails, and a person decides whether the new
 *              look is the new baseline
 *   platform   the screen differs, the app and its test data are exactly what the baseline was
 *              drawn from, and the renderer (its bundle: a new version of Bee Flow or its house
 *              style) is another one: it never fails a test, and the result says it on a line of its own
 *
 * A baseline is approved by a person, in the Tests view (a route), never by the assistant, which
 * may propose one (tool app_propose_baseline). The text is a test artefact: capped by
 * STUDIO_APP_TEST_SNAPSHOT_BYTES (default 262144, 0 = unlimited).
 */

import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { makeBaselineStore } from '../../stores/studioApp/testBaselines.mts';
import type { BaselineStore, Drawing } from '../../stores/studioApp/testBaselines.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };
const { canonicalJson } = nodeRequire('../../utils/stableJson') as { canonicalJson: (v: unknown) => string };

/** STUDIO_APP_TEST_SNAPSHOT_BYTES: the largest text one baseline keeps (default 256 KiB, 0 = unlimited). */
export const snapshotBytesMax = (): number => envInt('STUDIO_APP_TEST_SNAPSHOT_BYTES', 262144, { min: 0 });

/** Whether a text is over the cap; the cap in bytes when it is, else null. */
export function overCap(snapshot: string): number | null {
    const max = snapshotBytesMax();
    return max && Buffer.byteLength(snapshot, 'utf8') > max ? max : null;
}

/** What a drawing came from: the definition and the test data (the renderer is the stamp, separately). */
export function sourceHashOf(def: unknown, testDataHash: string | null): string {
    return createHash('sha256').update(canonicalJson(def ?? null)).update('\0').update(testDataHash ?? '').digest('hex').slice(0, 32);
}

/**
 * One hash over the approved baselines of an app (in the fingerprint of a check, ../goLive/fingerprint.mts),
 * so approving a new look makes the next check a new round. Proposals do not count. Null without
 * any approved baseline: an app without baselines keeps the fingerprint it had.
 */
export function baselinesHashOf(rows: Array<{ testId: string; revision: number; approved: Drawing | null }>): string | null {
    const approved = rows.filter((r) => r.approved).map((r) => ({ test: r.testId, revision: r.revision, snapshot: r.approved?.snapshot ?? '' }));
    if (!approved.length) return null;
    approved.sort((a, b) => a.test.localeCompare(b.test));
    return createHash('sha256').update(canonicalJson(approved)).digest('hex');
}

/** The hash of the approved baselines of an app on the server's database (baselinesHashOf). */
export async function baselinesHashOfApp(appId: string): Promise<string | null> {
    return baselinesHashOf(await baselineStore().listBaselines(appId));
}

export type Verdict = 'same' | 'changed' | 'platform';

/** The approved drawing against a new one. Pure. */
export function compareDrawing(approved: Drawing, now: Drawing): Verdict {
    if (approved.snapshot === now.snapshot) return 'same';
    return approved.stamp !== now.stamp && approved.defHash === now.defHash ? 'platform' : 'changed';
}

let singleton: BaselineStore | null = null;

/** The baselines on the server's database. */
export function baselineStore(): BaselineStore {
    if (!singleton) {
        const db = nodeRequire('../../db') as { run: (s: string, p?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }> };
        singleton = makeBaselineStore(
            { query: (sql, params) => db.run(sql, params) },
            { ready: () => (nodeRequire('../../stores/studioAppStore') as { ready: Promise<unknown> }).ready },
        );
    }
    return singleton;
}

/** For tests: use `store`; no argument puts the server's back. */
export function _setBaselineStore(store?: BaselineStore): void {
    singleton = store ?? null;
}
