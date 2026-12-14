/**
 * The register of test kinds: one file per kind under ./kinds/, each with how it reads its
 * target, checks its spec against the app and runs (testTypes.mts TestKind). A kind joins by one
 * line here; every tool, route and screen reads the list from this file.
 *
 *   action     one action of the app, its steps following their `test` answer (./kinds/action.mts)
 *   trigger    one record trigger: a write in the app's test twin and whether it fires (./kinds/trigger.mts)
 *   public     one action as a visitor of the public page runs it, or the page itself, in the twin (./kinds/public.mts)
 *   access     what each role reaches, from the access contract, in the twin (./kinds/access.mts)
 *   screen     one screen opened as a persona in the twin: a journey of clicks and fills, what the page
 *              shows, the rows it leaves, and a baseline a person approved (./kinds/screen.mts)
 *   component  one code component, drawn on its own against the fake broker; reads nothing of the
 *              app, so it never needs the twin (./kinds/component.mts)
 *   load       what the load of a source makes of rows it is given, in the twin (./kinds/load.mts)
 *   recipe     what the recipe of a model table makes of rows it is given, in the twin (./kinds/recipe.mts)
 *   measure    what a measure answers on the test data, as a persona, in the twin (./kinds/measure.mts)
 */

import { actionTestKind } from './kinds/action.mts';
import { triggerTestKind } from './kinds/trigger.mts';
import { publicTestKind } from './kinds/public.mts';
import { accessTestKind } from './kinds/access.mts';
import { screenTestKind } from './kinds/screen.mts';
import { componentTestKind } from './kinds/component.mts';
import { loadTestKind } from './kinds/load.mts';
import { recipeTestKind } from './kinds/recipe.mts';
import { measureTestKind } from './kinds/measure.mts';
import type { TestKind } from './testTypes.mts';

export const TEST_KINDS: Readonly<Record<string, TestKind>> = Object.freeze({
    action: actionTestKind,
    trigger: triggerTestKind,
    public: publicTestKind,
    access: accessTestKind,
    screen: screenTestKind,
    component: componentTestKind,
    load: loadTestKind,
    recipe: recipeTestKind,
    measure: measureTestKind,
});

export const TEST_KIND_NAMES: readonly string[] = Object.freeze(Object.keys(TEST_KINDS));

/** The kind, or null for a name nobody registered (never a prototype key). */
export function testKindOf(kind: unknown): TestKind | null {
    return typeof kind === 'string' && Object.hasOwn(TEST_KINDS, kind) ? TEST_KINDS[kind] : null;
}
