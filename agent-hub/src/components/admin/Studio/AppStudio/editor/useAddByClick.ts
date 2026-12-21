import type { NewComponent } from '../code/appCodeApi';
import { useCallback } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { AppDefinition, AppNode } from '../inspector/appDefinition';
import { APP_COMPONENT_TYPES } from '../runtime/componentRegistry';
import { useAppEditor } from '../state/AppEditorContext';
import { findNode, findScreen, insertNode } from '../state/definitionOps';
import { buildNode } from './dnd';
import { withNewComponent } from './componentPlacement';

/**
 * Click-to-add, shared by the full ribbon and the compact bar. After the
 * selected node inside ITS parent (section or container) — but only while
 * that node is on the screen being looked at, otherwise the component would
 * land out of sight on the previous screen. With nothing usable selected,
 * append to the current screen's last section.
 */
/** Where a field goes in a form: never after a submit button of its own, which sends what stands above it. */
function beforeSubmit(form: AppNode, index: number): number {
    const children = form.children || [];
    const submitAt = children.findIndex((c) => c.type === 'button' && (c.props as { role?: unknown } | undefined)?.role === 'submit');
    return submitAt >= 0 ? Math.min(index, submitAt) : index;
}

/** Next to the selected node; a field goes INTO a selected form, and never below a form's submit button. */
function besideSelected(node: AppNode, parent: AppNode, at: number, type: string | undefined): { parentId: string; index: number } {
    const isInput = !!(type && APP_COMPONENT_TYPES[type]?.isInput);
    if (isInput && node.type === 'form') return { parentId: node.id, index: beforeSubmit(node, (node.children || []).length) };
    return { parentId: parent.id, index: isInput && parent.type === 'form' ? beforeSubmit(parent, at + 1) : at + 1 };
}

/**
 * Where a clicked component goes: after the selected node on this screen, else at the end of its last section.
 * A field added while a form is selected goes INTO that form, at its end (the form's own submit button is drawn
 * below its children): next to the form its value would never be sent.
 */
export function addTarget(definition: AppDefinition | null, screenId: string | null | undefined, selectedNodeId: string | null | undefined, type?: string): { parentId: string | null; index?: number } {
    const selected = selectedNodeId ? findNode(definition, selectedNodeId) : null;
    if (selected && selected.screen.id === screenId) return besideSelected(selected.node, selected.parent as AppNode, selected.index, type);
    const screen = findScreen(definition, screenId) || definition?.screens?.[0];
    const sections = screen?.sections || [];
    return { parentId: sections[sections.length - 1]?.id || null };
}

export function useAddByClick(onCommit: ((def: AppDefinition) => void) | undefined) {
    const { t } = useTranslation();
    const { definition, screenId, selectedNodeId, streamLock, dispatch } = useAppEditor();
    return useCallback((type: string, component?: string, created?: NewComponent) => {
        if (streamLock || !onCommit) return false;
        const node = buildNode(type, component, t);
        if (!node) return false;
        const { parentId, index } = addTarget(definition, screenId, selectedNodeId, type);
        if (!parentId) return false;

        const project = withNewComponent(definition, created);
        if (!project) return false;
        const { def, nodeId } = insertNode(project, { parentId, index, node });
        if (!nodeId) return false;
        onCommit(def);
        dispatch({ type: 'select_node', nodeId });
        dispatch({ type: 'set_recent_ids', ids: [nodeId] });
        return true;
    }, [t, definition, screenId, selectedNodeId, streamLock, dispatch, onCommit]);
}
