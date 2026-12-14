/**
 * Validation issues, per step and per editor section — ports of the web
 * builder's flow/matchValidationToStep.js and flow/sectionForIssue.js, pinned
 * by issues.lockstep.test.ts.
 *
 * Server records carry an id-based `path` (`steps[<id>].expr`,
 * `triggers[<id>]…`, `trigger.kind`); a step's issues are the records whose
 * path names it in the current scope. The section a record belongs to comes from the
 * step type's issue map in nodeDefs, so an error always opens the section
 * that holds the control to fix it — never one it cannot be fixed in.
 */

import { fieldTail, indexStepIssues, issueOwner, issuesForStep } from '../bindings/mirror/flow/issuePaths';
import { FLAT, NODE_DEFS, SYNTHETIC_TYPES, type IssueSections } from './nodeDefs';
import type { DefinitionInput, Validation, ValidationIssue } from './types';

export interface StepIssues {
    errors: ValidationIssue[];
    warnings: ValidationIssue[];
}

/** The records about one step: those whose path names its id. */
export function matchValidationToStep(validation: Validation | null | undefined, stepId: string | null | undefined): StepIssues {
    return issuesForStep(validation, stepId);
}

/** An expanded container on the canvas, as its inline ids are grouped. */
export interface InlineScope {
    kind: 'loop' | 'flowlet';
    callStepId?: string;
    layerKey?: string;
    childIds?: string[];
}

/**
 * Map<stepId, {errors, warnings}> across the whole graph (secondary
 * triggers included), plus the children of expanded containers when a
 * `sidecar` of inline scopes is given.
 */
export function buildIssuesByStep(
    validation: Validation | null | undefined,
    def: DefinitionInput,
    sidecar: Iterable<[string, InlineScope]> | null = null,
): Map<string, StepIssues> {
    return indexStepIssues(validation, def, sidecar);
}

/** Per step type: `{fallback, map}` — canvas-only types have no editor. */
export const TAXONOMY: Readonly<Record<string, IssueSections>> = Object.fromEntries(
    Object.entries(NODE_DEFS)
        .filter(([type]) => !SYNTHETIC_TYPES[type])
        .map(([type, def]) => [type, def.issueSections as IssueSections]),
);

const leadingSegment = (tail: string) => String(tail).split(/[.[\]]/).filter(Boolean)[0] || '';

type StepRef = { id?: string; type?: string } | null | undefined;

/**
 * The editor section one record belongs to: null for a flat, always-visible
 * field (or no field at all); the type's fallback for an unknown tail.
 */
export function sectionForIssue(step: StepRef, record: ValidationIssue | null | undefined): string | null {
    const tax = step?.type && Object.prototype.hasOwnProperty.call(TAXONOMY, step.type) ? TAXONOMY[step.type] : undefined;
    if (!step || !tax) return null;
    const seg = leadingSegment(fieldTail(record?.path, step.id));
    if (!seg) return null;
    const section = Object.prototype.hasOwnProperty.call(tax.map, seg) ? tax.map[seg] : undefined;
    if (section === FLAT) return null;
    return section || tax.fallback;
}

/** The sections holding at least one ERROR — the ones that must be forced open. */
export function sectionsWithErrors(step: StepRef, stepIssues: Partial<StepIssues> | null | undefined): Set<string> {
    const out = new Set<string>();
    if (!step || !stepIssues) return out;
    for (const rec of stepIssues.errors || []) {
        const section = sectionForIssue(step, rec);
        if (section) out.add(section);
    }
    return out;
}

/** The top-level card that owns this validator path. */
export function resolveOwningStepId(record: ValidationIssue | null | undefined, def: DefinitionInput): string | null {
    return issueOwner(record?.path, def);
}

/** Replace every KNOWN step id in a message with its quoted label. */
export function humanizeIssueText(text: string, labelById: Map<string, string> | null | undefined): string {
    if (!text || typeof text !== 'string' || !labelById?.size) return text;
    const ids = [...labelById.keys()].filter(Boolean).sort((a, b) => b.length - a.length);
    if (!ids.length) return text;
    const pattern = new RegExp(`\\b(${ids.map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'g');
    return text.replace(pattern, (id) => `"${labelById.get(id) || id}"`);
}
