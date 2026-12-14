/**
 * What the Tests view and the tools need to write a test of the data side: the sources, the model
 * tables with a recipe and the measures of the data model, with their fields (the three kinds in
 * ./load.mts, ./recipe.mts and ./measure.mts), and who may write, read and run a test of a kind that
 * works on raw rows.
 *
 * A raw table is the owner's alone (appStudio/layerReadRole.mts), so the sources and recipes are
 * listed for the owner only, and a test of those kinds is refused to every other editor of the app.
 * Measures read the app's tables as any editor does, so they are listed for everyone.
 */

import { testKindOf } from '../kinds.mts';
import { sourcesForForm } from './load.mts';
import { recipesForForm } from './recipe.mts';
import { measuresForForm } from './measure.mts';
import { isOwnerOf } from './dataShared.mts';
import { coverageOf, coverageSummary } from '../coverage.mts';
import type { TestRow } from '../../../stores/studioApp/tests.mts';
import type { Obj } from '../testTypes.mts';

export type DataForm = { sources: Obj[]; recipes: Obj[]; measures: Obj[] };

/** The targets of the data kinds: raw-row kinds for the owner only. */
export function dataForForm(model: unknown, app: { userId?: unknown }, userId: string): DataForm {
    const owner = isOwnerOf(app, userId);
    return { sources: owner ? sourcesForForm(model) : [], recipes: owner ? recipesForForm(model) : [], measures: measuresForForm(model) };
}

/** The refusal of a kind that works on raw rows for someone who is not the owner of the app; null otherwise. */
export function ownerOnlyRefusal(kind: string, app: { userId?: unknown }, userId: string): Obj | null {
    if (!testKindOf(kind)?.ownerOnly || isOwnerOf(app, userId)) return null;
    return {
        error: 'Only the owner of the app writes, reads and runs this kind of test: it works on the raw data of the warehouse.',
        status: 403, code: 'owner_only', key: 'studio_tests.err_owner_only',
    };
}

type Count = { total: number; covered: number; uncovered: string[] };
export type DataCoverage = { sources: Count; recipes: Count; measures: Count };

/**
 * How many sources, model tables with a recipe and measures have a confirmed test (an unconfirmed or
 * smoke test does not count, ./coverage.mts). The sources and recipes are the owner's, as the tests are.
 */
export function dataCoverageOf(model: unknown, all: TestRow[], app: { userId?: unknown }, userId: string): DataCoverage {
    const form = dataForForm(model, app, userId);
    const count = (kind: string, keys: string[]): Count => {
        const tests = all.filter((t) => t.kind === kind).map((t) => ({ targetKey: t.targetKey, coverage: coverageOf({ origin: t.origin, intent: t.intent, confirmedBy: t.confirmedBy, smoke: false }) }));
        const summary = coverageSummary(keys, tests);
        return { ...summary, uncovered: summary.uncovered.slice(0, 50) };
    };
    return {
        sources: count('load', form.sources.map((s) => String(s.id))),
        recipes: count('recipe', form.recipes.map((r) => String(r['key']))),
        measures: count('measure', form.measures.map((m) => String(m['key']))),
    };
}
