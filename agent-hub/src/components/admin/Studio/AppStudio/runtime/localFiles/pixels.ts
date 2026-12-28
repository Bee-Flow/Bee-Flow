import { LocalFileError, type Box } from './types';

export function paint(canvas: HTMLCanvasElement, regions: readonly Box[], drawingDetection = false) {
    // Compose the same one-pixel safety margin before preview reduction and export.
    const padding = drawingDetection ? 1 : 0;
    const { width, height } = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new LocalFileError('render');
    ctx.fillStyle = 'white';
    for (const r of regions) {
        const x = Math.floor(r.x * width), y = Math.floor(r.y * height);
        ctx.fillRect(x - padding, y - padding,
            Math.ceil((r.x + r.width) * width) - x + 2 * padding,
            Math.ceil((r.y + r.height) * height) - y + 2 * padding);
    }
}
