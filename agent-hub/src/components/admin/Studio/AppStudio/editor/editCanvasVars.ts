import { useMemo } from 'react';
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

interface CanvasScopeInputs {
    mode: string;
    variables: unknown;
    previewUser: unknown;
    screenId: string | null | undefined;
    /** The preview session's state (useActionRunner, the forms on screen, navigate params). */
    vars: Vars;
    forms: Record<string, unknown>;
    screenParams: Record<string, unknown>;
}

/**
 * The live scope dynamic binding filters resolve against (buildScope's shape, never a fork; no
 * dataState: the fetch layer must not depend on its own results), and the variables the edit
 * canvas renders with. In EDIT mode the renderer's scope carries `editVars` and no
 * forms/params (preview-only state), so the fetch scope is built from the very same values:
 * formula filters resolve identically on both sides and sampled data ignores stale preview state.
 */
export function useCanvasScope({ mode, variables, previewUser, screenId, vars, forms, screenParams }: CanvasScopeInputs) {
    const editVars = useMemo(
        () => editCanvasVars(variables, previewUser, screenId),
        [variables, previewUser, screenId],
    );
    const scope = useMemo(() => (mode === 'edit'
        ? buildScope({ currentUser: previewUser, vars: editVars, screen: { id: screenId, params: {} } })
        : buildScope({ currentUser: previewUser, vars, forms, screen: { id: screenId, params: screenParams } })
    ), [mode, previewUser, editVars, vars, forms, screenId, screenParams]);
    return { scope, editVars };
}
