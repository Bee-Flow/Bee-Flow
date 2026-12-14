import { indexStepIssues, issuesForStep } from './issuePaths';
import type { SidecarEntry } from './diagramPaneTypes';
import type { FlowDefinition } from './types';
import type { StepIssue, StepIssues } from './nodes/nodeProps';

export interface Validation { errors?: StepIssue[]; warnings?: StepIssue[] }
interface ScopeEntry extends SidecarEntry { callStepId?: string; layerKey?: string | null; childIds?: string[] }

export function matchValidationToStep(validation: Validation | null | undefined, stepId: string | null | undefined, triggerId?: string): StepIssues {
    return issuesForStep(validation, stepId, triggerId);
}

export function buildIssuesByStep(validation: Validation | null | undefined, def: FlowDefinition | null | undefined, sidecar: Map<string, ScopeEntry> | null = null): Map<string, StepIssues> {
    return indexStepIssues(validation, def, sidecar);
}

/** A flowlet opened in its own tab uses local ids instead of inline ids. */
export function validationForLayer(raw: unknown, key: string | null): Validation | null {
    if (!raw || typeof raw !== 'object') return null;
    const validation = raw as Validation;
    if (!key) return validation;
    const prefix = `layers.${key}.`;
    const local = (items: StepIssue[] = []) => items
        .filter(item => item.path?.startsWith(prefix))
        .map(item => ({ ...item, path: item.path.slice(prefix.length) }));
    return { errors: local(validation.errors), warnings: local(validation.warnings) };
}

/** The drawer reads exactly the same issues as the inline node on the canvas. */
export function validationForDrawer(validation: Validation | null, def: FlowDefinition | null | undefined, sidecar: Map<string, ScopeEntry>, id?: string) {
    if (!validation || !id?.includes('/')) return validation;
    const issues = buildIssuesByStep(validation, def, sidecar).get(id);
    if (!issues) return null;
    const atStep = (item: StepIssue) => {
        const local = id.slice(id.lastIndexOf('/') + 1);
        const marker = `[${local}]`;
        const i = item.path.lastIndexOf(marker);
        const tail = i >= 0 ? item.path.slice(i + marker.length) : item.path.replace(/^.*?trigger(?=\.|$)/, '');
        return { ...item, path: `steps[${id}]${tail}` };
    };
    return { errors: issues.errors.map(atStep), warnings: issues.warnings.map(atStep) };
}
