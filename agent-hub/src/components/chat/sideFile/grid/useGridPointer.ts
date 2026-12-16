import { useEffect, useEffectEvent, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { clickCell, clickColumn, clickRow, dragTo, type GridSel, type Mods } from './gridSelection';
import { selectSheet } from './gridKeys';
import { HEADER_H, ROWNUM_W, type GridGeometry } from './gridLayout';
import { dragCell, edgeSpeed } from './gridViewport';
import type { Cell } from './cellRefs';

type Apply = (fn: (sel: GridSel) => GridSel) => void;
type Hit = Cell | { colHead: number } | { rowHead: number } | { corner: true };
interface Drag {
    el: HTMLDivElement;
    pointer: number;
    cell: Cell;
    clientX: number;
    clientY: number;
    frame?: number;
}

function cellOf(target: EventTarget | null): Hit | null {
    const el = target instanceof Element ? target.closest<HTMLElement>('[data-row][data-col],[data-colhead],[data-rowhead],[data-corner]') : null;
    if (!el) return null;
    const d = el.dataset;
    if (d.corner !== undefined) return { corner: true };
    if (d.colhead) return { colHead: Number(d.colhead) };
    if (d.rowhead) return { rowHead: Number(d.rowhead) };
    return { row: Number(d.row), col: Number(d.col) };
}

function select(drag: Drag, hit: Hit | null, apply: Apply) {
    if (!hit || !('row' in hit) || (drag.cell.row === hit.row && drag.cell.col === hit.col)) return;
    drag.cell = hit;
    apply((sel) => dragTo(sel, hit));
}

/** Read the scroller once before a frame. Selection is based on the new offset, even when the pointer stands still. */
function step(drag: Drag, g: GridGeometry, apply: Apply, scroll: boolean, fallback: EventTarget | null): boolean {
    const { el } = drag;
    const { clientWidth: width, clientHeight: height, scrollLeft: left, scrollTop: top } = el;
    if (!width || !height) {
        select(drag, cellOf(fallback), apply);
        return false;
    }
    const rect = el.getBoundingClientRect();
    const x = drag.clientX - rect.left;
    const y = drag.clientY - rect.top;
    const dx = edgeSpeed(x, ROWNUM_W, width);
    const dy = edgeSpeed(y, HEADER_H, height);
    if (scroll && dx) el.scrollLeft = left + dx;
    if (scroll && dy) el.scrollTop = top + dy;
    const view = { width, height, left: el.scrollLeft, top: el.scrollTop };
    select(drag, dragCell(g, view, x, y), apply);
    return scroll ? left !== view.left || top !== view.top : !!(dx || dy);
}

/** A drag owns its pointer until release, cancellation, a sheet change or loss of focus. */
export function useGridPointer(apply: Apply, g: GridGeometry, sheet: string, selectable: boolean) {
    const drag = useRef<Drag | null>(null);
    const advance = useEffectEvent((scroll: boolean, target: EventTarget | null) => {
        const d = drag.current;
        return d && selectable && step(d, g, apply, scroll, target);
    });
    useEffect(() => {
        const stop = (e?: PointerEvent) => {
            const d = drag.current;
            if (!d || (e && d.pointer !== e.pointerId)) return;
            drag.current = null;
            if (d.frame !== undefined) cancelAnimationFrame(d.frame);
            if (d.el.hasPointerCapture?.(d.pointer)) d.el.releasePointerCapture(d.pointer);
        };
        const frame = () => {
            const d = drag.current;
            if (d) d.frame = advance(true, null) ? requestAnimationFrame(frame) : undefined;
        };
        const move = (e: PointerEvent) => {
            const d = drag.current;
            if (!d || d.pointer !== e.pointerId) return;
            if (e.pointerType === 'mouse' && !(e.buttons & 1)) return stop();
            d.clientX = e.clientX;
            d.clientY = e.clientY;
            if (advance(false, e.target) && d.frame === undefined) d.frame = requestAnimationFrame(frame);
        };
        const blur = () => stop();
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', stop);
        window.addEventListener('pointercancel', stop);
        window.addEventListener('lostpointercapture', stop);
        window.addEventListener('blur', blur);
        return () => {
            stop();
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', stop);
            window.removeEventListener('pointercancel', stop);
            window.removeEventListener('lostpointercapture', stop);
            window.removeEventListener('blur', blur);
        };
    }, [sheet, selectable]);
    return (e: ReactPointerEvent<HTMLDivElement>) => {
        const hit = cellOf(e.target);
        if (!selectable || !hit || e.button !== 0 || drag.current) return;
        e.preventDefault();
        const el = e.currentTarget;
        el.focus({ preventScroll: true });
        const mods: Mods = { shift: e.shiftKey, add: e.ctrlKey || e.metaKey };
        if ('corner' in hit) apply(selectSheet);
        else if ('colHead' in hit) apply((s) => clickColumn(s, hit.colHead, mods));
        else if ('rowHead' in hit) apply((s) => clickRow(s, hit.rowHead, mods));
        else {
            if (!mods.add) {
                drag.current = { el, pointer: e.pointerId, cell: hit, clientX: e.clientX, clientY: e.clientY };
                el.setPointerCapture?.(e.pointerId);
            }
            apply((s) => clickCell(s, hit, mods));
        }
    };
}
