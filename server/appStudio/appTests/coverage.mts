/**
 * What a test counts for. Pure.
 *
 *   confirmed         a person confirmed its intent (one sentence of what it is for): coverage
 *   characterisation  written to pin the current behaviour before a change: "current behaviour,
 *                     not confirmed" until a person confirms the intent
 *   unconfirmed       written by the AI or a person, intent not confirmed yet
 *   smoke             it only checks that the run ends without an error: never coverage
 *
 * The overview counts the actions with at least one confirmed test ("34 of 41 actions").
 */

import type { Coverage, Obj } from './testTypes.mts';

export const COVERAGE_LABELS: Readonly<Record<Coverage, string>> = Object.freeze({
    confirmed: 'confirmed',
    unconfirmed: 'intent not confirmed',
    characterisation: 'current behaviour, not confirmed',
    smoke: 'smoke test: it only checks that the run ends without an error',
});

/** The key the editor shows each coverage with (studio_tests namespace). */
export const COVERAGE_KEYS: Readonly<Record<Coverage, string>> = Object.freeze({
    confirmed: 'studio_tests.confirmed',
    unconfirmed: 'studio_tests.unconfirmed',
    characterisation: 'studio_tests.characterisation',
    smoke: 'studio_tests.smoke',
});

type Covered = { origin: string; intent: string | null; confirmedBy: string | null; smoke: boolean };

export function coverageOf(t: Covered): Coverage {
    if (t.smoke) return 'smoke';
    if (t.confirmedBy && t.intent) return 'confirmed';
    return t.origin === 'characterise' ? 'characterisation' : 'unconfirmed';
}

/** A spec whose every expectation reads only `ok` (or none): a smoke test. */
export function onlyChecksOk(expect: unknown): boolean {
    if (!Array.isArray(expect) || !expect.length) return true;
    return expect.every((e) => (e as Obj | null)?.path === 'ok');
}

/** Of these targets, how many have a confirmed test, and which have none. */
export function coverageSummary(targets: string[], tests: Array<{ targetKey: string; coverage: Coverage }>): { total: number; covered: number; uncovered: string[] } {
    const confirmed = new Set(tests.filter((t) => t.coverage === 'confirmed').map((t) => t.targetKey));
    const uncovered = targets.filter((t) => !confirmed.has(t));
    return { total: targets.length, covered: targets.length - uncovered.length, uncovered };
}
