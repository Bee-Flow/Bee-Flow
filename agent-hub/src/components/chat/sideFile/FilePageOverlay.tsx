// The selection layer over one page of the file panel. Every box comes from the hit map (fractions
// of the page), scaled by percentages to the page as drawn, so nothing here measures the PDF.
//
// Hover: a thin outline. Click: that object (empty slide space: the slide). Shift / Ctrl / Cmd +
// click: add or remove it. Drag on empty space: what is wholly inside the rectangle. The floating
// "Ask for a change" sits next to the last selected object on its page.
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Sparkles } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import {
    clickSelect, itemOf, objectAt, objectsInRect, rectBetween, rectSelect,
    type Box, type HitObject, type HitPage, type SelectedItem,
} from './fileSelection';

const DRAG_START = 0.01;

interface FilePageOverlayProps {
    page: HitPage | null;
    /** Clicks select (the latest version of a selectable file); false: a quiet layer. */
    selectable: boolean;
    selected: readonly SelectedItem[];
    /** Refs the last change touched, outlined for a moment. */
    flash: readonly string[];
    onSelect: (items: SelectedItem[]) => void;
    /** "Ask for a change" is shown on this page (it holds the last selected object). */
    askHere: boolean;
    onAsk: () => void;
}

const pct = (v: number) => `${(v * 100).toFixed(3)}%`;
const boxStyle = (b: Box) => ({ left: pct(b[0]), top: pct(b[1]), width: pct(b[2]), height: pct(b[3]) });
/** Just under the object's box, kept on the page. */
const askStyle = (b: Box) => ({ left: pct(Math.min(b[0], 0.75)), top: `calc(${pct(Math.min(b[1] + b[3], 0.92))} + 6px)` });

function pointOf(e: ReactPointerEvent<HTMLElement>): { x: number; y: number } {
    const r = e.currentTarget.getBoundingClientRect();
    const w = r.width || 1;
    const h = r.height || 1;
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / w)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / h)) };
}

const additiveOf = (e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => e.shiftKey || e.ctrlKey || e.metaKey;

function Outline({ o, kind }: { o: HitObject; kind: 'hover' | 'selected' | 'flash' }) {
    const look = kind === 'selected'
        ? 'border-2 border-[var(--accent-primary)]'
        : kind === 'flash' ? 'border-2 border-[var(--success,#16a34a)]' : 'border border-dashed border-[var(--accent-primary)]/70';
    // The style carries the hit map's box: positions are data, not a design choice.
    return <div aria-hidden="true" className={`pointer-events-none absolute rounded-[2px] ${look}`} style={boxStyle(o.box)} data-outline={kind} data-ref={o.ref} />;
}

export default function FilePageOverlay({ page, selectable, selected, flash, onSelect, askHere, onAsk }: FilePageOverlayProps) {
    const { t } = useTranslation();
    const [hover, setHover] = useState<HitObject | null>(null);
    const [drag, setDrag] = useState<Box | null>(null);
    const start = useRef<{ x: number; y: number; onEmpty: boolean } | null>(null);
    if (!page) return null;
    const refs = new Set(selected.map((i) => i.ref));
    const objects = page.objects;
    const flashing = objects.filter((o) => flash.includes(o.ref));
    const last = [...selected].reverse().find((i) => objects.some((o) => o.ref === i.ref));
    const anchor = last ? objects.find((o) => o.ref === last.ref) : undefined;

    const down = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!selectable || e.button !== 0) return;
        const p = pointOf(e);
        start.current = { ...p, onEmpty: objectAt(page, p.x, p.y)?.kind === 'background' };
        e.currentTarget.setPointerCapture?.(e.pointerId);
    };
    const move = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!selectable) return;
        const p = pointOf(e);
        const s = start.current;
        if (s && s.onEmpty && (Math.abs(p.x - s.x) > DRAG_START || Math.abs(p.y - s.y) > DRAG_START)) {
            setDrag(rectBetween(s, p));
            return;
        }
        const o = objectAt(page, p.x, p.y);
        setHover(o && o.kind !== 'background' ? o : null);
    };
    const up = (e: ReactPointerEvent<HTMLDivElement>) => {
        const s = start.current;
        start.current = null;
        if (!selectable || !s) return;
        if (drag) {
            onSelect(rectSelect(selected, objectsInRect(page, drag), additiveOf(e)));
            setDrag(null);
            return;
        }
        const o = objectAt(page, s.x, s.y);
        if (o) onSelect(clickSelect(selected, itemOf(page, o), additiveOf(e)));
    };

    return (
        <div
            className={`absolute inset-0 ${selectable ? 'cursor-pointer' : ''} touch-none`}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerLeave={() => { if (!start.current) setHover(null); }}
            data-file-overlay={page.slide}
        >
            {hover && !refs.has(hover.ref) && <Outline o={hover} kind="hover" />}
            {objects.filter((o) => refs.has(o.ref)).map((o) => <Outline key={o.ref} o={o} kind="selected" />)}
            {flashing.map((o) => <Outline key={`f-${o.ref}`} o={o} kind="flash" />)}
            {drag && <div aria-hidden="true" className="pointer-events-none absolute border border-[var(--accent-primary)] bg-[var(--accent-primary)]/10" style={boxStyle(drag)} />}
            {askHere && anchor && (
                <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onPointerUp={(e) => e.stopPropagation()}
                    onClick={onAsk}
                    className="absolute z-10 inline-flex items-center gap-1 rounded-full bg-[var(--text-primary)] px-2.5 py-1 text-xs font-medium text-[var(--bg-primary)] shadow"
                    style={askStyle(anchor.box)}
                    data-testid="ask-for-change"
                >
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    {t('chat_file_viewer.ask_change', 'Ask for a change')}
                </button>
            )}
        </div>
    );
}
