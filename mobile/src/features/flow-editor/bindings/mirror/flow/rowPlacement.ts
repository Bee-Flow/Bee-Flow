/** Shared geometry for desktop and mobile layouts. The return lane must
 * clear both branch siblings and the labels above the next row. */
export const ROW_GAP = 192;
export const DEFAULT_COLUMNS = 5;

type Point = { x: number; y: number };
type Node = { id: string; position?: Point };

function placed(p: Point | undefined): p is Point {
    return !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
}

/** A fresh eight-rank graph fits at four per row. Keep the stable column
 * pitch for incremental additions and for any established layout. */
export function rowCapacity(ranks: number, nodes: Node[], override?: number) {
    if (override != null) return Math.max(1, override);
    if (!ranks || nodes.some(node => placed(node.position))) return DEFAULT_COLUMNS;
    return Math.ceil(ranks / Math.ceil(ranks / DEFAULT_COLUMNS));
}

/** Fill holes in a partially placed graph, including those created by an
 * import. Preserve every existing coordinate, even if an old card already
 * occupies the calculated slot of a new one. */
export function preservePositions(
    fallback: Map<string, Point>, nodes: Node[], dims: { width: number; height: number },
    pitch: number, heightById: Map<string, number>,
) {
    const occupied: Array<Point & { height: number }> = [];
    const result = new Map<string, Point>();
    for (const { id, position } of nodes) {
        if (!placed(position)) continue;
        occupied.push({ ...position, height: heightById.get(id) || dims.height });
        result.set(id, position);
    }
    if (!occupied.length) return fallback;
    for (const [id, point] of fallback) {
        if (result.has(id)) continue;
        const height = heightById.get(id) || dims.height;
        let { x, y } = point;
        // Move strictly past each blocker. A wrap advances below all
        // intersecting cards in this row, including tall tool panels.
        let bottom = y + height;
        for (let i = 0; i <= occupied.length; i++) {
            const blocker = occupied.find(other =>
                Math.abs(other.x - x) < dims.width && other.y < y + height && y < other.y + other.height);
            if (!blocker) break;
            bottom = Math.max(bottom, blocker.y + blocker.height);
            x = Math.max(x + pitch, blocker.x + pitch);
            if (x >= DEFAULT_COLUMNS * pitch) {
                y = bottom + ROW_GAP;
                x = 0;
                bottom = y + height;
            }
        }
        occupied.push({ x, y, height });
        result.set(id, { x, y });
    }
    return result;
}
