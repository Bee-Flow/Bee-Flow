import { LocalFileError, type Box } from './types';

export function paint(canvas: HTMLCanvasElement, regions: readonly Box[]) {
    const { width, height } = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new LocalFileError('render');
    ctx.fillStyle = 'white';
    for (const r of regions) {
        const x = Math.floor(r.x * width), y = Math.floor(r.y * height);
        ctx.fillRect(x, y, Math.ceil((r.x + r.width) * width) - x, Math.ceil((r.y + r.height) * height) - y);
    }
}
