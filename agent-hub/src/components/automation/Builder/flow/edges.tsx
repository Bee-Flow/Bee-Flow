import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, useReactFlow, useViewport } from '@xyflow/react';
import type { XYPosition } from '@xyflow/system';
import { Layers, Palette, Plus, TriangleAlert, X } from 'lucide-react';
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { chipPlacement, compactChipText } from './edgeChip';
import { EdgeColourMenu } from './EdgeColourMenu';
import { useEdgeCrossingVersion, useEdgeCrossings } from './EdgeCrossingContext';
import { hopPath } from './edgeHops';
import type { EdgeIdentity, LabelledEdgeProps, ToolLinkEdgeProps } from './edges.types';
import { useNodeRuntime } from './NodeRuntimeContext';
import { PresenterContext } from './PresenterContext';
import useTranslation from '@/hooks/useTranslation';

/**
 * Custom edge that renders `then` / `else` / loop labels as a small
 * theme-tokened chip near the source instead of letting React Flow
 * draw a flat label tag. Falls back to an unlabelled smooth-step edge
 * for edges without a label.
 *
 * In editable mode it also exposes, on hover, midpoint controls:
 *   • a "+" button that inserts a step BETWEEN the two nodes (splices
 *     the edge), via `data.onInsert({ source, target, sourceHandle })` —
 *     sourceHandle carries the branch port (then/else/case:<name>) so the
 *     spliced-in step keeps routing on the same branch
 *   • a "×" button that removes the connection, via
 *     `data.onDelete({ source, target })`
 *   • a palette button that opens a menu with eight colour dots + an
 *     "auto" dot, via `data.onSetColor({ …identity, color|null })` — the
 *     connection's colour is definition data (edge.color, a palette key)
 * The callbacks + the `editable` flag are threaded in through `data`
 * by DiagramPane (the edge component can't reach the parent directly).
 *
 * Parallel edges (several cases routing to the SAME node) fan out: layout.js
 * assigns each a lane (`parallelIndex`/`parallelCount`) and the target-side
 * Y coordinate shifts a few px per lane so the lines stay distinguishable;
 * chips stagger horizontally for the same reason.
 *
 * Hover behaviour (BFSF-331). The chip, the data pill and the action buttons
 * are ONE cluster in ONE EdgeLabelRenderer wrapper that owns the hover state.
 * They used to be two mutually exclusive layers — the chip unmounted the
 * instant you hovered, and the buttons sat at the midpoint the pointer had to
 * leave the line to reach, which fired mouseleave and took them away again.
 * Every control being a DOM descendant of the hovered element makes that
 * impossible (the StepNodeBase idiom).
 */

// Vertical distance between parallel lanes, in flow units. 26 rather than 12
// because the invisible hit band below is up to LANE_PITCH-4 wide: at 12 the
// neighbouring lanes' hit areas overlapped and the wrong edge won the hover.
const LANE_PITCH = 26;
// Horizontal chip stagger for parallel lanes.
const CHIP_PITCH = 28;
// Grace period between leaving the cluster and it closing, so the few pixels
// between the line and a button don't dismiss it.
const CLOSE_DELAY_MS = 220;
// How far from the line's midpoint you have to hover before the cluster comes
// to YOU instead of appearing at the midpoint. Below this the jump would be
// pointless motion; above it, "the buttons are somewhere else on the line" is
// exactly the complaint (BFSF-331). In flow units.
const ANCHOR_DEAD_ZONE = 60;

// Keep labels on the line. An opaque backing keeps the stroke from showing
// through without shifting the label into a card or a port on a vertical riser.
export function LabelledEdge({ id, source, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd, style }: LabelledEdgeProps) {
    const laneCount = data?.parallelCount || 1;
    const laneIndex = data?.parallelIndex || 0;
    const laneDy = laneCount > 1 ? (laneIndex - (laneCount - 1) / 2) * LANE_PITCH : 0;
    const [edgePath, labelX, labelY] = getSmoothStepPath({
        sourceX, sourceY, targetX, targetY: targetY + laneDy, sourcePosition, targetPosition, borderRadius: 12,
    });

    // ── line hops ───────────────────────────────────────────────────────
    // A plain crossing is ambiguous: where two lines meet there is nothing to
    // say whether the one you are following carries on or turns. Publish our
    // own geometry, read everyone else's, and bridge over theirs. The DRAWN
    // path is the hopped one; `edgePath` stays the geometry of record, so the
    // label position and what we publish are unaffected by decoration.
    // The API is stable by construction — depending on a value that changed per
    // bump made this effect tear down and re-publish on every bump, which fed
    // the next one and locked the canvas up the moment a drag ended.
    const crossings = useEdgeCrossings();
    useLayoutEffect(() => {
        if (!crossings) return undefined;
        crossings.publish(id, edgePath);
        return () => crossings.retract(id);
    }, [crossings, id, edgePath]);
    // The version is a RENDER-time signal that some other edge moved. Nothing
    // may hang off it in an effect.
    const crossingVersion = useEdgeCrossingVersion();
    const drawnPath = useMemo(
        () => (crossings ? hopPath(edgePath, crossings.others(id)) : edgePath),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- crossingVersion is the invalidation signal: others() reads a mutable registry, and without it an edge keeps bridging lines that moved
        [crossings, crossingVersion, edgePath, id],
    );

    const chipDx = laneCount > 1 ? (laneIndex - (laneCount - 1) / 2) * CHIP_PITCH : 0;
    const [hovered, setHovered] = useState(false);
    // Clicking the line LATCHES the cluster open, so the buttons stay put
    // while you aim at them (and survive a stray mouseleave entirely).
    const [latched, setLatched] = useState(false);
    const [swatchesOpen, setSwatchesOpen] = useState(false);
    const colourButton = useRef<HTMLButtonElement>(null);
    const closeColours = useCallback(() => setSwatchesOpen(false), []);
    const cluster = useRef<HTMLDivElement>(null);
    // EdgeLabelRenderer content lives inside the viewport transform, so at 2×
    // zoom the cluster would blow up into billboard-sized dots. Counter-scale
    // by the zoom (clamped so extreme zoom-out doesn't make it unhittable).
    // The whole cluster scales together now — chip, data pill and buttons —
    // because they are one unit; a chip that grew while its buttons shrank
    // read as two unrelated things.
    const { zoom } = useViewport();
    const controlScale = Math.min(2, Math.max(0.5, 1 / (zoom || 1)));
    // Out of a node with named ports, the resting chip keeps clear of them;
    // where the gap is too narrow for the whole chip it shows its count alone
    // (edgeChip.ts) and the whole label returns on hover.
    const chipAt = chipPlacement({ labelX, labelY, sourceX, sourceY, targetX }, !!data?.fromPortLabels, controlScale);
    const kind = data?.kind || null;
    const editable = !!data?.editable;
    const dataSummary = data?.dataSummary || null;
    // A wrap-around connection (layout.js data.wrap): the line that runs
    // from the end of one row back to the start of the next. Dashed, and
    // labelled with where it lands, so the eye can follow the fold.
    const wrap = data?.wrap || null;
    const { stepNumberById } = useNodeRuntime();
    const { t } = useTranslation();
    const wrapStep = wrap ? stepNumberById?.get?.(target) : null;
    const wrapText = wrap
        ? (wrapStep != null
            ? t('automations.canvas.wrap_chip', '→ row {row} · step {step}', { row: wrap.toRow, step: wrapStep })
            : t('automations.canvas.wrap_chip_row', '→ row {row}', { row: wrap.toRow }))
        : null;
    // The line's identity colour (manual or mode-derived) — stamped by
    // DiagramPane's identity pass. Case-name chips tint to match; the
    // SEMANTIC chips (then/else/on error/never runs) keep their fixed tones.
    const chipColor = data?.chipColor || null;
    const tone = kind === 'pii_found'
        // Amber, not red: personal data is a finding to act on, not a failure.
        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
        : kind === 'then' || kind === 'pii_clean'
            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
            : kind === 'else'
            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
            : kind === 'default'
                ? 'bg-[var(--bg-tertiary)] text-[var(--text-tertiary)] border-[var(--border-default)] italic'
                : kind === 'on_error'
                    ? 'bg-red-500/15 text-red-700 dark:text-red-300 border-red-500/30'
                    : kind === 'unrouted'
                        ? 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/40 border-dashed'
                        : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border-default)]';
    // 'unrouted' flags an unlabelled edge out of a brancher — the runtime
    // never follows it (routing is label-only), so it must not read as a
    // working connection. The chip text says so; delete-and-redraw from a
    // branch port is the fix.
    // then/else are the runtime's names; the canvas shows the unified node's
    // wording so a chip reads the same as the port it came out of.
    // pii_found / pii_clean are a GUARD's two branches. They are the same
    // then/else edges underneath, but "match" / "otherwise" tells you nothing
    // about what the guard decided.
    const CHIP_TEXT: Record<string, string> = {
        unrouted: t('automation_library.unrouted', 'never runs'),
        on_error: t('automation_library.on_error', 'on error'),
        then: t('automation_library.match', 'match'),
        else: t('automation_library.otherwise', 'otherwise'),
        default: t('automation_library.otherwise', 'otherwise'),
        pii_found: t('automation_library.personal', 'personal data'),
        pii_clean: t('automation_library.clean', 'clean'),
    };
    const chipText = CHIP_TEXT[kind as string] || kind;
    const semanticChip = !!CHIP_TEXT[kind as string];
    const chipTint = chipColor && !semanticChip
        ? { color: chipColor, borderColor: `${chipColor}55`, background: `${chipColor}22` }
        : null;
    // Every brancher node already prints this branch's name at its own port
    // (StepNodeBase's sourceHandles). Repeating it on the line gave each branch
    // TWO labels forty pixels apart, which is most of what made a switch look
    // like a mess. layout.js sets the flag only where the port really carries
    // the name — an "on error" out of an ordinary step, or an `unrouted`
    // warning, has no port chip and keeps its own.
    const showKindChip = !!kind && !data?.labelledAtPort;

    const identity = () => ({
        source, target,
        sourceHandle: data?.sourceHandle || null,
        label: data?.defLabel ?? null,
        caseName: data?.defCaseName ?? null,
    });

    // ── open / close ────────────────────────────────────────────────────
    const closeTimer = useRef<NodeJS.Timeout>(null);
    const cancelClose = useCallback(() => {
        if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
    }, []);
    const open = useCallback(() => { cancelClose(); setHovered(true); }, [cancelClose]);
    const swatchesRef = useRef(false);
    swatchesRef.current = swatchesOpen;
    const latchedRef = useRef(false);
    latchedRef.current = latched;
    const scheduleClose = useCallback(() => {
        cancelClose();
        // A latched cluster and an OPEN colour picker both stay: dismissing the
        // swatches on mouseleave meant the palette closed the moment you moved
        // towards it.
        if (latchedRef.current || swatchesRef.current) return;
        closeTimer.current = setTimeout(() => {
            closeTimer.current = null;
            if (cluster.current?.contains(document.activeElement)) return;
            setHovered(false);
            // Back to the midpoint, so the resting chip/badge sits where a
            // label belongs rather than wherever you last pointed.
            setAnchor(null);
        }, CLOSE_DELAY_MS);
    }, [cancelClose]);
    useEffect(() => cancelClose, [cancelClose]);

    // ── where the cluster appears ───────────────────────────────────────
    //
    // At rest it sits at the line's midpoint, which is where a label belongs.
    // But on a long connection the midpoint can be hundreds of pixels from
    // where you actually pointed, so the controls "appeared somewhere else" —
    // the reachability half of BFSF-331. On hover the cluster moves to the
    // point you entered the line at.
    //
    // It anchors ON ENTER and then stays put: a cluster that tracks the pointer
    // is a moving target you can never land on. Clicking latches it where it
    // already is.
    const [anchor, setAnchor] = useState<XYPosition | null>(null);
    const rf = useReactFlow();
    // Presenter mode (flow/presenterMode.js): every line one pixel heavier.
    // Done here and not in the stylesheet because the width is INLINE and
    // carries meaning — 1.5 plain, 2 identity-coloured, 2.5 traversed, 3 the
    // drop target — and a CSS `!important` would flatten all four to one.
    const presenter = useContext(PresenterContext);
    const anchorAt = useCallback((event: React.MouseEvent<SVGPathElement, MouseEvent>) => {
        if (!rf?.screenToFlowPosition || event?.clientX == null) return;
        const p = rf.screenToFlowPosition({ x: event.clientX, y: event.clientY });
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
        // Near the middle the midpoint IS the natural spot — don't nudge it.
        if (Math.hypot(p.x - labelX, p.y - labelY) < ANCHOR_DEAD_ZONE) { setAnchor(null); return; }
        setAnchor(p);
    }, [rf, labelX, labelY]);

    const dismiss = useCallback(() => {
        cancelClose();
        setLatched(false);
        setSwatchesOpen(false);
        setHovered(false);
        setAnchor(null);
    }, [cancelClose]);

    // Only while latched: a click anywhere else, or Escape, releases it.
    useEffect(() => {
        if (!latched || swatchesOpen) return undefined;
        const onDown = (e: MouseEvent) => { if (!cluster.current?.contains(e.target as Node | null)) dismiss(); };
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') dismiss(); };
        document.addEventListener('mousedown', onDown, true);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDown, true);
            document.removeEventListener('keydown', onKey);
        };
    }, [latched, swatchesOpen, dismiss]);

    const active = editable && (hovered || latched || swatchesOpen);
    // The count-only chip (edgeChip.ts) only at rest: pointing at the line shows the whole label.
    const compact = chipAt.compact && !anchor && !hovered && !latched && !wrap;
    const compactChip = !!dataSummary && compact;
    const hasLabel = !!(showKindChip || dataSummary || wrap);
    const warning = kind === 'unrouted' ? t('automation_library.unrouted_hint', 'This connection never runs. Reconnect it to a named output on the branch.') : undefined;
    const shortWarning = !!warning && compact;
    const showLayers = compactChip && !data?.fromPortLabels && (targetX - sourceX) / controlScale >= 48;
    const controls = hasLabel ? 'absolute bottom-full pb-1 left-1/2 -translate-x-1/2' : 'relative';

    // The invisible hit band is measured in SCREEN pixels: a fixed flow-unit
    // width shrank to 12px at 0.5× zoom, and fitView lands below 1× on most
    // graphs — which is exactly the "I have to hit the middle of the line"
    // report. Parallel lanes cap it so neighbouring bands can't overlap.
    const hitWidth = Math.min(
        laneCount > 1 ? LANE_PITCH - 4 : 96,
        Math.max(16, 30 / (zoom || 1)),
    );

    // `showKindChip`, not `kind`: a read-only edge whose only content was a
    // chip the port already prints would otherwise mount an empty cluster.
    const showCluster = editable || showKindChip || dataSummary || wrap;

    // A connection the AI just added draws in from its source (build
    // choreography — flow/useRenderedGraph.js stamps data.buildFx). BaseEdge
    // spreads these onto its <path>: pathLength=1 makes the dash unit "the
    // whole path", so a 320px link and a 1500px wrap edge draw in at the same
    // pace, and the delay rides on the same custom property the card reads.
    const buildFx = data?.buildFx || null;
    const buildProps = buildFx ? { className: 'bf-edge-draw', pathLength: 1 } : null;
    const buildStyle = buildFx ? { '--bf-reveal-delay': `${Number(buildFx.delayMs) || 0}ms` } : null;
    const pathStyle = { stroke: 'var(--border-default)', strokeWidth: 1.5, ...(style || null), ...(wrap ? { strokeDasharray: '6 5' } : null), ...buildStyle };
    if (presenter) pathStyle.strokeWidth = (Number(pathStyle.strokeWidth) || 1.5) + 1;

    return (
        <>
            {/* The caller's `style` MERGES over the base look — DiagramPane uses
                it for identity colours, run colouring (traversed/in-flight/
                failed) and the drop-target accent while a step is being dragged
                in from the ribbon. It used to be dropped on the floor here, so
                none of those strokes ever showed. */}
            <BaseEdge
                id={id}
                path={drawnPath}
                markerEnd={markerEnd}
                {...buildProps}
                style={pathStyle}
            />
            {/* Invisible fat hit-area so the thin edge is easy to hover and
                the controls have a forgiving target.

                Follows `drawnPath`, not `edgePath`: where this line bridges over
                another the two diverge, and a band on the undecorated geometry
                sits beside the line you can see.

                Rendered for a read-only edge too when it carries a data badge —
                on a run replay the badge is the point of the edge, and gating
                the band on `editable` left it with no hover target at all. */}
            {(editable || dataSummary) && (
                <path
                    d={drawnPath}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={hitWidth}
                    style={{ pointerEvents: 'stroke', cursor: editable ? 'pointer' : 'default' }}
                    onMouseEnter={(e) => { open(); anchorAt(e); }}
                    onMouseLeave={scheduleClose}
                    onClick={editable ? ((e) => {
                        e.stopPropagation();
                        anchorAt(e);
                        setLatched(l => !l);
                        setHovered(true);
                    }) : undefined}
                />
            )}
            {showCluster && (
                <EdgeLabelRenderer>
                    <div
                        ref={cluster}
                        data-edge-cluster
                        style={{
                            position: 'absolute',
                            // Anchored to the point you entered the line at
                            // while open, back to the midpoint at rest. The
                            // lane stagger only applies at the midpoint — the
                            // anchor is already on this lane's own band.
                            transform: anchor
                                ? `translate(-50%, -50%) translate(${anchor.x}px, ${anchor.y}px) scale(${controlScale})`
                                : chipAt.align === 'start'
                                    ? `translate(0, -50%) translate(${chipAt.x}px, ${chipAt.y}px) scale(${controlScale})`
                                    : `translate(-50%, -50%) translate(${chipAt.x + chipDx}px, ${chipAt.y}px) scale(${controlScale})`,
                            // A cluster that starts at a port grows rightwards, zoom included.
                            ...(!anchor && chipAt.align === 'start' ? { transformOrigin: 'left center' } : null),
                            // Inert unless there is something to interact with,
                            // so a plain label chip never occludes the line.
                            // A count-only chip at rest is squeezed against the next card: its
                            // invisible siblings must not swallow clicks meant for that card.
                            pointerEvents: (editable || dataSummary) && !compactChip ? 'all' : 'none',
                            // Above the cards. The label layer carries no
                            // z-index of its own and is painted BEFORE the node
                            // layer, so a chip that does overlap a card vanishes
                            // behind it — which on a hand-placed canvas, where
                            // two nodes can sit almost touching, is a label you
                            // simply cannot find. 1001 clears a normal node (0)
                            // and a selected one, which React Flow elevates to
                            // 1000. On top is never worse than behind.
                            zIndex: active ? 1002 : 1001,
                        }}
                        className={`flex items-center nodrag nopan ${compact && showKindChip ? 'flex-col gap-0.5' : 'gap-1'}`}
                        onFocus={open}
                        onBlur={event => {
                            if (!event.currentTarget.contains(event.relatedTarget) && !swatchesOpen) scheduleClose();
                        }}
                        onMouseEnter={editable || dataSummary ? open : undefined}
                        onMouseLeave={editable || dataSummary ? scheduleClose : undefined}
                    >
                        {/* A separate opaque wrapper lets a tinted child cover the line. */}
                        {wrap && (
                            <span
                                className="text-[10px] font-medium px-1.5 py-0.5 rounded-full border bg-[var(--bg-primary)] text-[var(--text-secondary)] border-[var(--border-default)] whitespace-nowrap"
                                data-testid="wrap-chip"
                            >
                                {wrapText}
                            </span>
                        )}
                        {showKindChip && (
                            <span className="inline-flex rounded-full bg-[var(--bg-primary)]">
                                <span
                                    className={`inline-flex items-center text-[11px] font-semibold rounded-full border ${tone} ${shortWarning ? 'p-0.5' : 'px-1.5 py-0.5'}`}
                                    style={chipTint || undefined}
                                    title={warning || chipText || undefined}
                                >
                                    {shortWarning
                                        ? <TriangleAlert size={14} role="img" aria-label={warning} />
                                        : chipText}
                                </span>
                            </span>
                        )}
                        {/* What the last run actually sent down this connection.
                            Clicking it opens the source step's full view, where
                            the data itself is. It stays visible while the
                            actions are up — they are siblings now, not rivals. */}
                        {dataSummary && (
                            <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); data?.onInspect?.(source); }}
                                title={data?.piiTooltip || dataSummary.title || t('automation_library.inspect_records', 'Inspect the {records} sent to the next step', { records: dataSummary.label })}
                                aria-label={compactChip ? dataSummary.label : undefined}
                                data-compact={compactChip ? 'true' : undefined}
                                className="pointer-events-auto inline-flex items-center justify-center gap-1 text-[11px] font-medium min-w-5 px-1.5 data-[compact]:px-1 py-0.5 rounded-full border bg-[var(--bg-primary)] text-[var(--text-secondary)] border-[var(--border-default)] shadow-sm hover:text-[var(--text-primary)] hover:border-[var(--accent)] tabular-nums whitespace-nowrap"
                            >
                                {showLayers && <Layers size={12} aria-hidden="true" />}
                                {compactChip ? compactChipText(dataSummary) : dataSummary.label}
                            </button>
                        )}
                        {/* label/caseName = the DEFINITION row's identity
                            (layout.js data.defLabel/defCaseName) — handlers
                            must target exactly this edge, not every edge
                            between the same pair. sourceHandle remains as a
                            fallback for stale renders. */}
                        {editable && swatchesOpen && (
                            <EdgeColourMenu
                                anchorRef={colourButton}
                                value={data?.defColor}
                                onSelect={color => data?.onSetColor?.({ ...identity(), color })}
                                onClose={closeColours}
                            />
                        )}
                        {editable && (
                            <div className={`${controls} flex items-center gap-1 ${!active && hasLabel ? 'pointer-events-none' : 'pointer-events-auto'}`}>
                                {/* Keep the label centred over its line. Hidden buttons
                                    must not reserve space against either step. */}
                                <button
                                    type="button"
                                    title={t('automations.edges.insert_a_step_here', 'Insert a step here')} aria-label={t('automations.edges.insert_a_step_here', 'Insert a step here')}
                                    onClick={(e) => { e.stopPropagation(); data?.onInsert?.(identity()); }}
                                    style={{ opacity: active ? 1 : (hasLabel ? 0 : 0.35), transition: 'opacity 120ms ease' }}
                                    className="flex items-center justify-center size-6 rounded-full bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] shadow-sm hover:opacity-90"
                                >
                                    <Plus size={12} strokeWidth={2.5} />
                                </button>
                                {/* Colour and delete are omitted, not disabled,
                                    when the canvas withholds their handler. A
                                    line inside an expanded loop is DERIVED from
                                    the body's order (inlineFlowlets.js), so
                                    there is nothing there to recolour or
                                    remove — the next render would draw it
                                    straight back. "+" still applies: inserting
                                    a step IS an order change. */}
                                {data?.onSetColor && (
                                    <button
                                        type="button"
                                        ref={colourButton}
                                        aria-haspopup="menu"
                                        aria-expanded={swatchesOpen}
                                        title={t('automations.edges.colour_this_connection', 'Colour this connection')}
                                        aria-label={t('automations.edges.colour_this_connection', 'Colour this connection')}
                                        onClick={(e) => { e.stopPropagation(); setSwatchesOpen(current => !current); }}
                                        style={{ opacity: active ? 1 : 0, pointerEvents: active ? 'all' : 'none', transition: 'opacity 120ms ease' }}
                                        className={`${hasLabel ? '' : 'absolute right-full mr-1'} flex items-center justify-center size-6 rounded-full bg-[var(--bg-primary)] border border-[var(--border-default)] text-[var(--text-secondary)] shadow-sm hover:text-[var(--text-primary)] hover:border-[var(--accent)]`}
                                    >
                                        <Palette size={12} strokeWidth={2} />
                                    </button>
                                )}
                                {data?.onDelete && (
                                    <button
                                        type="button"
                                        title={t('automations.edges.remove_this_connection', 'Remove this connection')} aria-label={t('automations.edges.remove_this_connection', 'Remove this connection')}
                                        onClick={(e) => { e.stopPropagation(); (data.onDelete as (identity: EdgeIdentity) => void)(identity()); }}
                                        style={{ opacity: active ? 1 : 0, pointerEvents: active ? 'all' : 'none', transition: 'opacity 120ms ease' }}
                                        className={`${hasLabel ? '' : 'absolute left-full ml-1'} flex items-center justify-center size-6 rounded-full bg-[var(--bg-primary)] border border-[var(--border-default)] text-[var(--text-secondary)] shadow-sm hover:text-[var(--error-ink)] hover:border-[var(--error)]`}
                                    >
                                        <X size={12} strokeWidth={2.5} />
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                </EdgeLabelRenderer>
            )}
        </>
    );
}

function ToolLinkEdge({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }: ToolLinkEdgeProps) {
    const [path] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 12 });
    return (
        <BaseEdge
            path={path}
            style={{ stroke: 'var(--border-default)', strokeWidth: 1.5, strokeDasharray: '4 3' }}
            interactionWidth={0}
        />
    );
}

export const edgeTypes = { labelled: LabelledEdge, toolLink: ToolLinkEdge };
