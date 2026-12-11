import { useCallback } from 'react';
import type { AppDefinition } from '../inspector/appDefinition';
import { useAppEditor } from '../state/AppEditorContext';
import { findNode, findScreen, insertNode } from '../state/definitionOps';
import { buildNode } from './dnd';

/**
 * Click-to-add, shared by the full ribbon and the compact bar. After the
 * selected node inside ITS parent (section or container) — but only while
 * that node is on the screen being looked at, otherwise the component would
 * land out of sight on the previous screen. With nothing usable selected,
 * append to the current screen's last section.
 */
/** Where a clicked component goes: after the selected node on this screen, else at the end of its last section. */
function addTarget(definition: AppDefinition | null, screenId: string | null | undefined, selectedNodeId: string | null | undefined): { parentId: string | null; index?: number } {
    const selected = selectedNodeId ? findNode(definition, selectedNodeId) : null;
    if (selected && selected.screen.id === screenId) return { parentId: selected.parent.id, index: selected.index + 1 };
    const screen = findScreen(definition, screenId) || definition?.screens?.[0];
    const sections = screen?.sections || [];
    return { parentId: sections[sections.length - 1]?.id || null };
}

export function useAddByClick(onCommit: ((def: AppDefinition) => void) | undefined) {
    const { definition, screenId, selectedNodeId, streamLock, dispatch } = useAppEditor();
    return useCallback((type: string, component?: string) => {
        if (streamLock) return;
        const node = buildNode(type, component);
        if (!node) return;
        const { parentId, index } = addTarget(definition, screenId, selectedNodeId);
        if (!parentId) return;

        const { def, nodeId } = insertNode(definition, { parentId, index, node });
        if (!nodeId) return;
        onCommit?.(def);
        dispatch({ type: 'select_node', nodeId });
        dispatch({ type: 'set_recent_ids', ids: [nodeId] });
    }, [definition, screenId, selectedNodeId, streamLock, dispatch, onCommit]);
}
