import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { placeCards, READABLE_SCALE, type TablesMap } from './tablesMapModel';

const MIN = 0.2;
const MAX = 1.8;
type Drag = { x: number; y: number; left: number; top: number };

/** A readable initial scale. Fit is an explicit action on a large data model. */
export function useMapViewport(map: TablesMap) {
    const view = useRef<HTMLDivElement>(null);
    const drag = useRef<Drag | null>(null);
    const [box, setBox] = useState({ width: Infinity, height: Infinity });
    const layout = useMemo(() => placeCards(map, box.width), [map, box.width]);
    const fit = Math.min(box.width / layout.width, box.height / layout.height, 1);
    const [zoom, setZoom] = useState<number | 'fit' | null>(null);
    useEffect(() => {
        const element = view.current;
        if (!element || typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(([entry]) => {
            const rect = entry.contentRect;
            if (rect.width && rect.height) setBox({ width: rect.width, height: rect.height });
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);
    const scale = zoom === 'fit' ? fit : zoom ?? Math.max(READABLE_SCALE, fit);
    function start(e: PointerEvent<HTMLDivElement>) {
        if (e.pointerType === 'touch' || e.button !== 0 || (e.target as Element).closest('button')) return;
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    }
    function move(e: PointerEvent<HTMLDivElement>) {
        const d = drag.current;
        if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        e.currentTarget.scrollLeft = d.left + d.x - e.clientX;
        e.currentTarget.scrollTop = d.top + d.y - e.clientY;
    }
    const change = (amount: number) => setZoom(Math.max(MIN, Math.min(MAX, scale + amount)));
    return {
        layout,
        events: { ref: view, onPointerDown: start, onPointerMove: move, onLostPointerCapture: () => { drag.current = null; } },
        scale, change, smaller: scale > MIN, bigger: scale < MAX, fit: () => setZoom('fit'), reset: () => setZoom(1),
    };
}
