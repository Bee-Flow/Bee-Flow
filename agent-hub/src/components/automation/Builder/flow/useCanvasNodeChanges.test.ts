import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCanvasNodeChanges } from './useCanvasNodeChanges';
import { useLiveNodeMirror } from './useLiveNodeMirror';

function mirror() {
    const initial = [{ id: 'a', position: { x: 0, y: 0 }, data: {} }];
    const commitNodePositions = vi.fn();
    return renderHook(() => {
        const live = useLiveNodeMirror(initial);
        const { onNodesChange } = useCanvasNodeChanges({ ...live, editable: true, commitNodePositions });
        return { nodes: live.nodes, onNodesChange };
    });
}

const labelSize = { type: 'dimensions' as const, id: '__row__1', dimensions: { width: 94, height: 16 } };

describe('canvas measurements', () => {
    afterEach(cleanup);

    it('does not rebuild a graph on measurements of its own synthetic labels', () => {
        const { result } = mirror();
        const original = result.current.nodes;
        act(() => result.current.onNodesChange([labelSize]));
        expect(result.current.nodes).toBe(original);
    });

    it('applies measurements to real nodes in a mixed batch and preserves selection', () => {
        const { result } = mirror();
        act(() => result.current.onNodesChange([labelSize, { type: 'dimensions', id: 'a', dimensions: { width: 240, height: 72 } }]));
        expect(result.current.nodes[0].measured).toEqual({ width: 240, height: 72 });
        act(() => result.current.onNodesChange([labelSize, { type: 'select', id: 'a', selected: true }]));
        expect(result.current.nodes[0].selected).toBe(true);
        expect(result.current.nodes).toHaveLength(1);
    });
});
