import { isNestedAddress } from '@/features/flow-editor/model/outline/nested';

import type { StepEditorContext } from '../types';

/** A saved wait resumes at a step of the main automation graph. */
export function allowsSavedWait(ctx: StepEditorContext): boolean {
    return !ctx.flowlet && ctx.definition.trigger?.kind !== 'layer_input' && !isNestedAddress(ctx.stepAddress ?? '');
}
