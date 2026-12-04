import { applyDerivedVariables } from '@shared/appDefinition/variableScopes.mjs';
import { seedVariableDefaults } from '../runtime/appVariables';
import { buildScope } from '../runtime/RuntimeContext';
import type { Vars } from '../runtime/actionRunner/core';

/**
 * The `vars` the EDIT canvas renders and fetches with: every declared variable at its
 * default, and the derived ones worked out over that, exactly as the run view's first paint
 * (runtime/variables/useAppVariables.ts) before anything was clicked.
 *
 * Never the preview session's state: a filter set or a variable written while previewing
 * must not leak into the screen being built. And no data: the fetch layer's scope is built
 * from these same values, and it cannot depend on its own results, so a derived variable
 * that reads records shows its default here, on both sides alike.
 */
export function editCanvasVars(variables: unknown, currentUser: unknown, screenId: string | null | undefined): Vars {
    const seeded = seedVariableDefaults(variables) as Vars;
    const scope = buildScope({ currentUser, vars: seeded, screen: { id: screenId, params: {} } });
    return applyDerivedVariables(variables, scope) as Vars;
}
