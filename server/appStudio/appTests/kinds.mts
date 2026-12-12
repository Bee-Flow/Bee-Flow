/**
 * The register of test kinds: one file per kind under ./kinds/, each with how it reads its
 * target, checks its spec against the app and runs (testTypes.mts TestKind). A kind joins by one
 * line here; every tool, route and screen reads the list from this file.
 *
 *   action   one action of the app, its steps following their `test` answer (./kinds/action.mts)
 */

import { actionTestKind } from './kinds/action.mts';
import type { TestKind } from './testTypes.mts';

export const TEST_KINDS: Readonly<Record<string, TestKind>> = Object.freeze({
    action: actionTestKind,
});

export const TEST_KIND_NAMES: readonly string[] = Object.freeze(Object.keys(TEST_KINDS));

/** The kind, or null for a name nobody registered (never a prototype key). */
export function testKindOf(kind: unknown): TestKind | null {
    return typeof kind === 'string' && Object.hasOwn(TEST_KINDS, kind) ? TEST_KINDS[kind] : null;
}
