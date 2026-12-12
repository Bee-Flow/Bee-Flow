/**
 * The register of recipe step kinds: the seven base steps and the steps on columns and shape (keep,
 * rename, retype, unpivot, pivot, conditional, sort), the table of things (entity), the steps over rows
 * (window) and the picture in time (picture), each with its check, its lineage per column and its
 * SQL. A later step kind (the query editor's own) registers itself here beside its
 * owner. A kind whose `compile` is null has a fixed shape and lineage but does not run in this
 * release: a recipe that uses it is refused when it is saved. LAYER: core/, pure.
 */

import { keepStep, renameStep } from './columns.mts';
import { conditionalStep } from './conditional.mts';
import { dedupeStep } from './dedupe.mts';
import { entityStep } from './entity.mts';
import { deriveStep } from './derive.mts';
import { filterStep } from './filter.mts';
import { fromStep } from './from.mts';
import { groupStep } from './group.mts';
import { joinStep } from './join.mts';
import { pictureStep } from './picture.mts';
import { pivotStep } from './pivot.mts';
import { retypeStep } from './retype.mts';
import { sortStep } from './sort.mts';
import { unionStep } from './union.mts';
import { unpivotStep } from './unpivot.mts';
import { windowStep } from './window.mts';
import type { StepKind } from './types.mts';

const kinds = new Map<string, StepKind>();

export function registerStepKind(k: StepKind): void {
    if (kinds.has(k.kind)) throw new Error(`The recipe step kind "${k.kind}" is registered twice.`);
    kinds.set(k.kind, Object.freeze(k));
}

export function stepKind(kind: string): StepKind | null {
    return kinds.get(kind) ?? null;
}

/** Every kind, in the order they were registered. */
export function stepKinds(): StepKind[] {
    return [...kinds.values()];
}

for (const k of [fromStep, joinStep, filterStep, deriveStep, groupStep, unionStep, dedupeStep, keepStep, renameStep, retypeStep, unpivotStep, pivotStep, conditionalStep, sortStep, entityStep, windowStep, pictureStep]) registerStepKind(k);
