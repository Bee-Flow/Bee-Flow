import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { clampPercent } from './pdfCompareMath';

/** The draggable divider of swipe mode: a pointer-draggable and arrow-key accessible slider. */
export default function SwipeSlider({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
    const drag = useRef<{ id: number; offset: number } | null>(null);

    function begin(e: PointerEvent<HTMLDivElement>) {
        if (!e.isPrimary || e.button !== 0 || drag.current) return;
        const line = e.currentTarget;
        const rect = line.getBoundingClientRect();
        // Keep the grab point fixed, including when the thumb is at either page edge.
        line.setPointerCapture?.(e.pointerId);
        drag.current = { id: e.pointerId, offset: e.clientX - rect.left - rect.width / 2 };
    }
    function move(e: PointerEvent<HTMLDivElement>) {
        const active = drag.current;
        if (!active || active.id !== e.pointerId) return;
        const rect = e.currentTarget.parentElement?.getBoundingClientRect();
        if (!rect?.width) return;
        const x = e.clientX - rect.left;
        const next = x <= 0 ? 0 : x >= rect.width ? 100 : (x - active.offset) * 100 / rect.width;
        onChange(clampPercent(next));
    }
    function end(e: PointerEvent<HTMLDivElement>) {
        if (drag.current?.id === e.pointerId) drag.current = null;
    }
    const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
        const step = e.shiftKey ? 10 : 2;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); onChange(clampPercent(value - step)); }
        else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); onChange(clampPercent(value + step)); }
        else if (e.key === 'Home') { e.preventDefault(); onChange(0); }
        else if (e.key === 'End') { e.preventDefault(); onChange(100); }
    };
    const pos = { left: `${value}%` };
    return (
        <div
            role="slider"
            tabIndex={0}
            aria-label={label}
            aria-orientation="horizontal"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(value)}
            onKeyDown={onKey}
            onPointerDown={begin}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onLostPointerCapture={end}
            className="group absolute bottom-0 top-0 z-10 -ml-3 flex w-6 cursor-ew-resize touch-none select-none justify-center outline-none"
            style={pos}
            data-pdf-slider="true"
        >
            <div className="h-full w-0.5 bg-[var(--app-accent,#2563eb)] shadow group-focus-visible:w-1" />
            <div className="absolute top-1/2 h-8 w-4 -translate-y-1/2 rounded-full border-2 border-[var(--app-accent,#2563eb)] bg-white shadow" />
        </div>
    );
}
