import type { AppDefinition } from '../inspector/appDefinition';
import { addSection, collectIds, insertNode, setAction } from '../state/definitionOps';
import { makeNode } from '../state/generators';
import { makeStep, type Preview } from './config';

/** Build a single history entry. The actionResult binding follows loading, resets on failure
 * and avoids persisting a second copy of viewer-specific rows in a variable. */
export function insertAnalysis(definition: AppDefinition, screenId: string, request: Preview, title: string, run: string) {
    const section = addSection(definition, screenId);
    if (!section.sectionId) return null;
    const action = setAction(section.def, null, { kind: 'sequence', steps: [makeStep(request)] });
    if (!action.actionId) return null;
    const ids = collectIds(action.def);
    const button = makeNode('button', ids, { label: run.slice(0, 80) });
    const output = makeNode('analysis_result', ids, {
        label: title.slice(0, 120), value: { kind: 'actionResult', actionId: action.actionId },
    });
    if (!button || !output) return null;
    button.onClick = action.actionId;
    const target = { screenId, parentId: section.sectionId };
    const first = insertNode(action.def, { ...target, node: button });
    if (!first.nodeId) return null;
    const last = insertNode(first.def, { ...target, node: output });
    if (!last.nodeId) return null;
    return { definition: last.def as AppDefinition, nodeId: last.nodeId };
}
