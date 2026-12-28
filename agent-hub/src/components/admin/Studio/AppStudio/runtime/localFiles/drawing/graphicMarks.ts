import type { TextBox } from './model';
import { rectangle, type Mask } from './model';

// Group adjacent patches of solid colour using a low-resolution occupancy map.
// A candidate must have internal whitespace and be isolated from lettering,
// outlines and leaders. Flat swatches, thin linework and text are excluded.
function colorGrid(image: ImageData) {
    const { data, width, height } = image;
    const side = Math.min(width, height);
    const step = Math.max(2, Math.round(side / 600));
    const cols = Math.ceil(width / step),
        rows = Math.ceil(height / step);
    const bins = new Uint16Array(cols * rows);
    const dark = new Uint16Array(cols * rows);
    for (let y = 0; y < height; y++) {
        const row = Math.floor(y / step) * cols;
        for (let x = 0; x < width; x++) {
            const p = 4 * (y * width + x);
            const r = data[p],
                g = data[p + 1],
                b = data[p + 2];
            if (r > 215 && g > 215 && b > 215) continue;
            const cell = row + Math.floor(x / step);
            dark[cell]++;
            if (Math.max(r, g, b) - Math.min(r, g, b) > 52) bins[cell]++;
        }
    }
    const min = step * step * 0.45;
    return { bins, cols, rows, step, dark, min, visited: new Uint8Array(bins.length) };
}
type Grid = ReturnType<typeof colorGrid>;

// Cluster thick strokes and local motifs. Bridging is proportional to the
// page resolution, independent of the logo's colour, orientation or corner.
function cluster(grid: Grid, start: number) {
    const { bins, cols, rows, step, min, visited } = grid;
    const reach = 8;
    let l = cols,
        r = 0,
        t = rows,
        b = 0,
        count = 0,
        solid = 0;
    const queue = [start];
    visited[start] = 1;
    for (let q = 0; q < queue.length; q++) {
        const k = queue[q],
            x = k % cols,
            y = Math.floor(k / cols);
        l = Math.min(l, x);
        r = Math.max(r, x);
        t = Math.min(t, y);
        b = Math.max(b, y);
        count += bins[k];
        if (bins[k] === step * step) solid++;
        for (let j = Math.max(0, y - reach); j <= Math.min(rows - 1, y + reach); j++) {
            for (let i = Math.max(0, x - reach); i <= Math.min(cols - 1, x + reach); i++) {
                const n = j * cols + i;
                if (!visited[n] && bins[n] >= min) {
                    queue.push(n);
                    visited[n] = 1;
                }
            }
        }
    }

    return { l, r, t, b, count, solid, size: queue.length };
}
function isIsolated(grid: Grid, group: ReturnType<typeof cluster>) {
    const { l, r, t, b, count, solid, size } = group;
    const { step, rows, cols, dark } = grid;
    const w = r - l + 1,
        h = b - t + 1;
    const coverage = count / (w * h * step * step);
    if (
        Math.min(w, h) < 10 ||
        Math.max(w, h) > 165 ||
        Math.max(w / h, h / w) > 6 ||
        coverage < 0.19 ||
        coverage > 0.84 ||
        solid < 0.34 * size
    )
        return false;
    // Reject anything joined to the drawing or surrounded by other ink.
    let outside = 0;
    for (let j = Math.max(0, t - 5); j <= Math.min(rows - 1, b + 5); j++)
        for (let i = Math.max(0, l - 5); i <= Math.min(cols - 1, r + 5); i++)
            if (i < l - 1 || i > r + 1 || j < t - 1 || j > b + 1) outside += dark[j * cols + i];
    return outside <= step * step * 1.5;
}
export function graphicMarks(image: ImageData, items: TextBox[], pageWidth: number, pageHeight: number) {
    const { width, height } = image;
    const grid = colorGrid(image);
    const { bins, min, visited, step } = grid;
    const masks: Mask[] = [];
    for (let start = 0; start < bins.length; start++) {
        if (bins[start] < min || visited[start]) continue;
        const group = cluster(grid, start);
        if (!isIsolated(grid, group)) continue;
        const { l, r, t, b } = group;
        const left = ((l - 2) * step) / width,
            right = ((r + 3) * step) / width,
            top = ((t - 2) * step) / height,
            bottom = ((b + 3) * step) / height;
        if (
            items.some(
                (a) =>
                    a.x / pageWidth < right &&
                    (a.x + a.w) / pageWidth > left &&
                    a.y / pageHeight < bottom &&
                    (a.y + a.h) / pageHeight > top
            )
        )
            continue;
        const m = rectangle({ x: left, y: top }, { x: right, y: bottom }, 'Branding');
        if (m) masks.push(m);
    }
    return masks;
}
