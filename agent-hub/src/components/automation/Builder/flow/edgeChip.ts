/**
 * Where an edge's chip ("3 of 4 records") sits, in flow units.
 *
 * At the midpoint, as LabelledEdge has always put it, except on an edge that
 * leaves a node with NAMED ports (a Condition's "Match" / "Otherwise", a
 * split's "pdf" / "word" / "Otherwise"). layout.js sets `data.fromPortLabels`
 * on exactly those edges.
 *
 * Buttons sit outside the label's natural width. That keeps the centre of
 * a straight line free for the actual count even when tools are hidden.
 *
 * Out of a named port the resting cluster starts just past the port pill,
 * on the port's own line (sourceY), and grows to the right. Where the gap is
 * too narrow for the whole chip it shows the count alone ("4"); the whole label
 * is its tooltip and comes back the moment you point at the line.
 */
export const PORT_LABEL_ROOM = 88;
export const TARGET_ROOM = 40;

/** How far a port pill reaches past its handle (StepNodeBase's port row), plus a hair. */
export const PORT_PILL_CLEAR = 26;

/**
 * The narrowest gap (flow units, at scale 1) between a port handle and the
 * next card that holds the pill clearance, a whole "11 records" chip and the
 * arrowhead. Below it the chip shrinks to its count.
 */
export const FULL_CHIP_MIN_GAP = 112;

/** The spec's centred anchor; still the rule for an edge whose source has no named ports. */
export function chipAnchorX(labelX: number, sourceX: number, targetX: number, fromPortLabels: boolean): number {
    if (!fromPortLabels) return labelX;
    return Math.min(Math.max(labelX, sourceX + PORT_LABEL_ROOM), targetX - TARGET_ROOM);
}

export interface ChipPlacement {
    x: number;
    y: number;
    /** 'start': `x` is the cluster's LEFT edge; 'center': its centre. */
    align: 'start' | 'center';
    /** Too little room for the whole chip: show the count alone. */
    compact: boolean;
}

export interface ChipGeometry {
    labelX: number;
    labelY: number;
    sourceX: number;
    sourceY: number;
    targetX: number;
}

/**
 * The cluster's resting place. `scale` is the counter-zoom the edge applies to
 * it, so a zoomed-out canvas (a bigger chip in flow units) goes compact sooner.
 */
export function chipPlacement(geo: ChipGeometry, fromPortLabels: boolean, scale = 1): ChipPlacement {
    if (!fromPortLabels) {
        const gap = geo.targetX - geo.sourceX;
        // A straight edge needs room for the label AND the arrowhead. Wrap
        // edges occupy their own row and have no such horizontal constraint.
        return { x: geo.labelX, y: geo.labelY, align: 'center', compact: gap > 0 && gap < 88 * scale };
    }
    return {
        x: geo.sourceX + PORT_PILL_CLEAR,
        y: geo.sourceY,
        align: 'start',
        compact: geo.targetX - geo.sourceX < FULL_CHIP_MIN_GAP * scale,
    };
}

/** The compact chip's text: the count alone, or the whole label when there is no count. */
export function compactChipText(summary: { count?: unknown; label?: unknown } | null | undefined): string {
    const count = summary?.count;
    if (typeof count === 'number' && Number.isFinite(count)) return String(count);
    return typeof summary?.label === 'string' ? summary.label : '';
}
