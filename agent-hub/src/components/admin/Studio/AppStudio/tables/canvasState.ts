/**
 * What the Relationships canvas keeps of React Flow's node changes.
 *
 * The canvas is controlled: it hands React Flow a fresh `nodes` array whenever a
 * table, a filler or the selected link changes. React Flow hides every node it
 * has not measured, and it re-adopts a node object without `measured` as
 * unmeasured, so the size it reports in a 'dimensions' change must be kept and
 * handed back. Positions come from drags. Every other change (select, hover)
 * returns the SAME state object, so it causes no re-render.
 */

export interface XY { x: number; y: number }
export interface Size { width: number; height: number }

export interface CanvasState {
    positions: Record<string, XY>;
    sizes: Record<string, Size>;
}

/** The slice of a React Flow NodeChange this module reads. */
export interface CanvasChange {
    id?: string;
    type: string;
    position?: XY;
    dimensions?: Size;
}

const samePoint = (a: XY | undefined, b: XY) => !!a && a.x === b.x && a.y === b.y;
const sameSize = (a: Size | undefined, b: Size) => !!a && a.width === b.width && a.height === b.height;

export function applyCanvasChanges(state: CanvasState, changes: readonly CanvasChange[]): CanvasState {
    let positions = state.positions;
    let sizes = state.sizes;
    for (const c of changes) {
        if (!c.id) continue;
        if (c.type === 'position' && c.position && !samePoint(positions[c.id], c.position)) {
            if (positions === state.positions) positions = { ...positions };
            positions[c.id] = c.position;
        } else if (c.type === 'dimensions' && c.dimensions && !sameSize(sizes[c.id], c.dimensions)) {
            if (sizes === state.sizes) sizes = { ...sizes };
            sizes[c.id] = { width: c.dimensions.width, height: c.dimensions.height };
        }
    }
    if (positions === state.positions && sizes === state.sizes) return state;
    return { positions, sizes };
}
