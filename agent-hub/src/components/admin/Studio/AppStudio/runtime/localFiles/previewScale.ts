import { useLayoutEffect, useState } from 'react';
import { paint } from './pixels';
import type { Region } from './types';

// Keep the source at its intrinsic resolution. Measuring a resized output
// canvas instead would feed its rounded dimensions back into the layout.
export function usePreviewWidth(source: HTMLCanvasElement) {
    const [width, setWidth] = useState(0);
    useLayoutEffect(() => {
        function measure() {
            const pixels = Math.round(source.getBoundingClientRect().width * (window.devicePixelRatio || 1));
            setWidth(pixels > 0 ? Math.min(source.width, pixels) : source.width);
        }
        measure();
        const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
        observer?.observe(source);
        window.addEventListener('resize', measure);
        return () => {
            observer?.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, [source]);
    return width;
}

function context(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas context unavailable');
    return ctx;
}

// A CSS-only reduction can skip one-pixel strokes between samples. Resize
// from the source for every zoom level so zooming back in restores detail.
function reduce(source: HTMLCanvasElement, output: HTMLCanvasElement) {
    const ctx = context(output);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, output.width, output.height);
}

export function paintPreview(source: HTMLCanvasElement, output: HTMLCanvasElement, regions: readonly Region[], drawingDetection = false) {
    if (!regions.length) {
        reduce(source, output);
        return;
    }
    // Mask at full resolution before filtering. Otherwise downsampling could
    // blend the hidden content into pixels just outside a mask.
    const copy = output.width === source.width ? output : document.createElement('canvas');
    try {
        copy.width = source.width;
        copy.height = source.height;
        context(copy).drawImage(source, 0, 0);
        paint(copy, regions, drawingDetection);
        if (copy !== output) reduce(copy, output);
    } finally {
        if (copy !== output) copy.width = copy.height = 1;
    }
}
