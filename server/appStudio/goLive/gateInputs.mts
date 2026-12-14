/**
 * What the check before publication (./gate.mts) compares and reads besides the stores: the live
 * definition in its comparable form, "What changes" over both sides with sorted keys, the files of
 * the pinned code trees, and the scan advice over the row counts.
 */

import { createRequire } from 'node:module';
import { buildAccessContract, emptyContract } from './accessContract.mts';
import type { AccessContract } from './accessContract.mts';
import { computeImpact, testChanges } from './impact.mts';
import type { Impact, ImpactInput } from './impact.mts';
import type { GateLine } from './judge.mts';
import { namesOf, removedNames } from './removedNames.mts';
import type { AppName } from './removedNames.mts';
import { dataAdviceLines, scanLines } from './scanWarning.mts';
import { codeTreeRefs } from '../code/goLiveInputs.mts'; // also registers what code adds to the contract and "What changes"
import './reachInputs.mts'; // what else widens who reaches what, as contract inputs
import type { CodeTrees } from '../code/goLiveInputs.mts';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type CodeTreeReader = (appId: string, refs: { before: string | null; after: string | null }) => Promise<CodeTrees>;
type RowCountReader = (appId: string, ownerId: string) => Promise<Record<string, number>>;

/** The files of both pinned code trees, when the publication changes the code and the reader is there. */
export async function codeTreesOf(appId: string, beforeDef: unknown, def: unknown, deps: { codeTrees?: CodeTreeReader }): Promise<CodeTrees | undefined> {
    const refs = codeTreeRefs(beforeDef, def);
    return deps.codeTrees && refs.before !== refs.after ? deps.codeTrees(appId, refs) : undefined;
}

/** The scan advice over the row counts (./scanWarning.mts); none without the reader. */
export async function adviceOf(app: { id: string; userId: string }, beforeDef: unknown, def: unknown, model: unknown, deps: { rowCounts?: RowCountReader; data?: { beforeModel: unknown; tests: ReadonlyArray<{ kind: string; target: Record<string, unknown> }> } }): Promise<GateLine[]> {
    if (!deps.rowCounts) return [];
    const rows = await deps.rowCounts(app.id, app.userId);
    const { data } = deps;
    return [...scanLines(beforeDef, def, model, rows), ...(data ? dataAdviceLines(data.beforeModel, model, rows, data.tests) : [])];
}

/**
 * The live definition in the form the draft is compared in: canonicalised again, so a default the
 * canonicaliser fills in today, or a key order the database chose, is no change. A definition the
 * canonicaliser refuses is compared as it is.
 */
export function comparable(def: unknown): unknown {
    if (!def) return def;
    try {
        const { canonicalizeAppDefinition } = nodeRequire('../canonicalize') as { canonicalizeAppDefinition: (d: unknown) => { def: unknown; refused?: unknown } };
        const out = canonicalizeAppDefinition(def);
        return out.refused ? def : out.def;
    } catch {
        return def;
    }
}

const { canonicalJson } = nodeRequire('../../utils/stableJson') as { canonicalJson: (v: unknown) => string };
const sorted = (v: unknown): unknown => (v === undefined ? v : JSON.parse(canonicalJson(v)));

/**
 * "What changes", both sides with sorted keys (the live version comes back from the database in
 * another key order), and the tests of the app as one more section, against the last publication's report.
 */
export function impactOf(input: ImpactInput, previousReport: Obj | null): Impact {
    const impact = computeImpact({
        ...input, publishedDef: sorted(input.publishedDef), publishedModel: sorted(input.publishedModel), def: sorted(input.def), model: sorted(input.model),
    });
    if (previousReport) impact.sections.tests = testChanges(previousReport, input.tests ?? []);
    return impact;
}

/** The tests the live version went live with: stamped under every policy, else those of its report. */
export const testsAtPublication = (snapshot: { tests?: unknown } | null, previousReport: Obj | null): Obj | null => (snapshot?.tests ? { tests: snapshot.tests } : previousReport);

/** What the live version gave: its access contract, and the names the candidate no longer has. */
export function liveSide(beforeDef: unknown, beforeModel: unknown, now: unknown, model: unknown): { before: AccessContract; removed: AppName[] } {
    if (!beforeDef) return { before: emptyContract(), removed: [] };
    return { before: buildAccessContract(beforeDef, beforeModel), removed: removedNames(namesOf(beforeDef, beforeModel), namesOf(now, model)) };
}
