// The selection layer over one page of a presentation in the file panel. Every box comes from the
// hit map (fractions of the page), scaled by percentages to the page as drawn, so nothing here
// measures the PDF.
//
// Hover: a dashed outline of the topmost, smallest object under the pointer. Click: that object
// (empty slide space: the slide); on a line of a body text box, that box with the line's text (one bullet). Shift / Ctrl / Cmd + click: add or remove it. Drag on empty space:
// what is wholly inside the rectangle. Keyboard (the page is a Tab stop): the arrow keys move to the
// next or previous object (Shift adds it), Enter asks about the selection; Escape is the panel's. The
// floating "Ask about this" sits outside the selection on the page that holds the last item.
import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import useTranslation from '@/hooks/useTranslation';
import {
    TOUCH_TARGET_PX, clickSelect, drawOrder, itemOf, objectAt, objectAtTouch, objectsInRect, rectBetween, rectSelect,
    type Box, type HitObject, type HitPage, type SelectedItem,
} from './fileSelection';
import { stepObject } from './overlayGeometry';
import { lineTextAt } from './textSelection';
import { ASK_BUTTON_ATTR, AskButton, Outline, PAGE_FOCUS_RING, boxStyle } from './overlayParts';

const DRAG_START = 0.01;
const FORWARD = new Set(['ArrowRight', 'ArrowDown']);
const BACKWARD = new Set(['ArrowLeft', 'ArrowUp']);

interface FilePageOverlayProps {
    page: HitPage | null;
    /** The page as drawn, in CSS px (places "Ask about this"). */
    pagePx: { w: number; h: number };
    /** Clicks select (the latest version of a selectable file); false: a quiet layer. */
    selectable: boolean;
    selected: readonly SelectedItem[];
    /** Refs the last change touched, outlined for a moment. */
    flash: readonly string[];
    onSelect: (items: SelectedItem[]) => void;
    /** "Ask about this" is shown on this page (it holds the last selected object). */
    askHere: boolean;
    onAsk: () => void;
}

function pointOf(e: ReactPointerEvent<HTMLElement>): { x: number; y: number } {
    const r = e.currentTarget.getBoundingClientRect();
    const w = r.width || 1;
    const h = r.height || 1;
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / w)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / h)) };
}

const onAskButton = (target: EventTarget): boolean => target instanceof Element && !!target.closest(`[${ASK_BUTTON_ATTR}]`);

const additiveOf = (e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => e.shiftKey || e.ctrlKey || e.metaKey;

/** A line whose middle lies inside the shape's box (fractions of the page). */
const insideBox = (shape: Box) => (line: Box): boolean => {
    const cx = line[0] + line[2] / 2;
    const cy = line[1] + line[3] / 2;
    return cx >= shape[0] && cx <= shape[0] + shape[2] && cy >= shape[1] && cy <= shape[1] + shape[3];
};

/**
 * A click on one line of a body text shape (a bullet): the shape, with the text of that line, so the chip and the
 * request name that paragraph and not the whole box. Read from the page's text layer; without one, the shape alone.
 */
function withClickedLine(item: SelectedItem, o: HitObject, e: ReactPointerEvent<HTMLElement>): SelectedItem {
    if (o.kind !== 'text' || o.role !== 'body') return item;
    const quote = lineTextAt(e.currentTarget.closest('[data-pdf-viewer-page]'), e.clientX, e.clientY, insideBox(o.box));
    return quote ? { ...item, quote } : item;
}

/** The arrow keys and Enter on a page: move between objects, ask about the selection. */
function usePageKeys(page: HitPage | null, selected: readonly SelectedItem[], onSelect: (items: SelectedItem[]) => void, onAsk: () => void) {
    return (e: KeyboardEvent<HTMLDivElement>) => {
        if (!page) return;
        if (e.key === 'Enter') {
            if (!selected.length) return;
            e.preventDefault();
            onAsk();
            return;
        }
        const forward = FORWARD.has(e.key);
        if (!forward && !BACKWARD.has(e.key)) return;
        e.preventDefault();
        const here = [...selected].reverse().find((i) => page.objects.some((o) => o.ref === i.ref));
        const next = stepObject(page.objects, here?.ref ?? null, forward);
        if (!next) return;
        const item = itemOf(page, next);
        if (!e.shiftKey) onSelect([item]);
        else if (!selected.some((i) => i.ref === item.ref)) onSelect(rectSelect(selected, [item], true));
    };
}

export default function FilePageOverlay({ page, pagePx, selectable, selected, flash, onSelect, askHere, onAsk }: FilePageOverlayProps) {
    const { t } = useTranslation();
    const [hover, setHover] = useState<HitObject | null>(null);
    const [drag, setDrag] = useState<Box | null>(null);
    const start = useRef<{ x: number; y: number; onEmpty: boolean; touch: boolean } | null>(null);
    const onKeyDown = usePageKeys(page, selected, onSelect, onAsk);
    if (!page) return null;
    const refs = new Set(selected.map((i) => i.ref));
    const objects = drawOrder(page.objects.filter((o) => o.kind !== 'background'));
    const chosen = objects.filter((o) => refs.has(o.ref));
    const flashing = objects.filter((o) => flash.includes(o.ref));
    const wholeSlide = page.objects.find((o) => o.kind === 'background' && refs.has(o.ref));

    const down = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!selectable || e.button !== 0) return;
        // No native text selection from a Shift-click or a drag over the picture of the page.
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
        const p = pointOf(e);
        start.current = { ...p, onEmpty: objectAt(page, p.x, p.y)?.kind === 'background', touch: e.pointerType === 'touch' };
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
        // Over "Ask about this" nothing under the button is outlined: a dashed box there reads as a second pick.
        const o = onAskButton(e.target) ? null : objectAt(page, p.x, p.y);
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
        // A finger takes a small object from a little beside it too (at least TOUCH_TARGET_PX); the outline stays its own size.
        const min = { w: TOUCH_TARGET_PX / (pagePx.w || 1), h: TOUCH_TARGET_PX / (pagePx.h || 1) };
        const o = s.touch ? objectAtTouch(page, s.x, s.y, min) : objectAt(page, s.x, s.y);
        if (o) onSelect(clickSelect(selected, withClickedLine(itemOf(page, o), o, e), additiveOf(e)));
    };

    return (
        <div
            className={`absolute inset-0 select-none touch-none ${PAGE_FOCUS_RING} ${selectable ? 'cursor-pointer' : ''}`}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerLeave={() => { if (!start.current) setHover(null); }}
            onKeyDown={selectable ? onKeyDown : undefined}
            tabIndex={selectable ? 0 : -1}
            role={selectable ? 'group' : undefined}
            aria-label={selectable ? t('chat_file_viewer.objects_label', 'Slide {slide}. Arrow keys pick an object, Enter asks about it.', { slide: page.slide }) : undefined}
            data-file-overlay={page.slide}
        >
            {wholeSlide && <Outline box={[0, 0, 1, 1]} kind="selected" refName={wholeSlide.ref} />}
            {objects.map((o) => {
                if (refs.has(o.ref)) return <Outline key={o.ref} box={o.box} kind="selected" refName={o.ref} />;
                if (hover?.ref === o.ref) return <Outline key={o.ref} box={o.box} kind="hover" refName={o.ref} />;
                return null;
            })}
            {flashing.map((o) => <Outline key={`f-${o.ref}`} box={o.box} kind="flash" refName={o.ref} />)}
            {drag && <div aria-hidden="true" className="pointer-events-none absolute border border-[#1d4ed8] bg-[#1d4ed8]/10 shadow-[0_0_0_1px_#ffffff]" style={boxStyle(drag)} />}
            {askHere && (chosen.length > 0 || wholeSlide) && (
                <AskButton selected={wholeSlide ? [[0, 0, 1, 1]] : chosen.map((o) => o.box)} page={pagePx} onAsk={onAsk} />
            )}
        </div>
    );
}
