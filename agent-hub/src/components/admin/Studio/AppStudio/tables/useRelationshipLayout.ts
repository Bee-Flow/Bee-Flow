import { useCallback, useEffect, useMemo, useState } from 'react';
import { useReactFlow, type Node } from '@xyflow/react';
import type { NodeChange } from '@xyflow/system';
import { applyCanvasChanges, type CanvasState } from './canvasState';
import { layoutTables } from './relationOps';
import type { ModelTable } from './tablesManagerModel';

// A few cards are not blown up to fill the whole canvas.
export const FIT_VIEW = { padding: 0.12, maxZoom: 1.15 };

/**
 * Card positions and measured sizes. Positions are derived; dragging only
 * overrides them for this session. Sizes are what React Flow measured: handed
 * back on every rebuild of the nodes, or React Flow treats the cards as
 * unmeasured and hides them (and draws no edges).
 */
export function useCanvasLayout(tables: ModelTable[]) {
    const [canvas, setCanvas] = useState<CanvasState>(() => ({ positions: layoutTables(tables), sizes: {} }));
    const { fitView } = useReactFlow();
    const [fitRequest, setFitRequest] = useState(0);
    useEffect(() => {
        if (!fitRequest) return undefined;
        // After React Flow has adopted the new positions, not before.
        const frame = requestAnimationFrame(() => { void fitView(FIT_VIEW); });
        return () => cancelAnimationFrame(frame);
    }, [fitRequest, fitView]);

    // A table added or removed elsewhere (the designer, a connector proposal) has
    // no position yet — re-derive rather than leaving it stacked at the origin.
    // Only when the SET of tables changes — not on every field edit, which
    // would yank a dragged node back.
    const tableIds = useMemo(() => (tables || []).map((t) => t.id).join(','), [tables]);
    const [laidOutIds, setLaidOutIds] = useState(tableIds);
    if (laidOutIds !== tableIds) {
        setLaidOutIds(tableIds);
        setCanvas((prev) => {
            const fresh = layoutTables(tables);
            for (const id of Object.keys(fresh)) if (prev.positions[id]) fresh[id] = prev.positions[id];
            return { positions: fresh, sizes: prev.sizes };
        });
    }

    const onNodesChange = useCallback((changes: NodeChange<Node>[]) => {
        setCanvas((prev) => applyCanvasChanges(prev, changes));
    }, []);

    const rearrange = () => {
        setCanvas((prev) => ({ positions: layoutTables(tables), sizes: prev.sizes }));
        setFitRequest((n) => n + 1);
    };
    return { positions: canvas.positions, sizes: canvas.sizes, onNodesChange, rearrange };
}
