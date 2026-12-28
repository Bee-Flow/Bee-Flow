import { protectedText } from './contact';
import { assets } from '../pdf';
import { rectangle, type Mask } from './model';
import type { TextBox } from './model';

// Always initialize the reader with our own same-origin URL. A stable
// overrides object reuses the WASM instance until a read fails.
const localReader = { locateFile: () => assets() + 'zxing_reader.wasm' };
async function decode(image: ImageData) {
    const reader = await import('zxing-wasm/reader');
    reader.prepareZXingModule({ overrides: localReader });
    try {
        return await reader.readBarcodes(image, { tryRotate: true, tryHarder: true, maxNumberOfSymbols: 64 });
    } catch (error) {
        reader.purgeZXingModule();
        throw error;
    }
}

// Keep decoded strings out of application state and diagnostics.
export async function codes(image: ImageData) {
    const masks: Mask[] = [];
    const results = await decode(image);
    for (const result of results) {
        const corners = Object.values(result.position) as { x: number; y: number }[];
        const xs = corners.map((p) => p.x),
            ys = corners.map((p) => p.y);
        const box = rectangle(
            { x: (Math.min(...xs) - 2) / image.width, y: (Math.min(...ys) - 2) / image.height },
            { x: (Math.max(...xs) + 3) / image.width, y: (Math.max(...ys) + 3) / image.height },
            'Barcode'
        );
        if (box && result.isValid) masks.push(box);
    }
    return masks;
}

type Band = { l: number; r: number; top: number; bottom: number; count: number };
function groupStripes(length: number, depth: number, at: (u: number, v: number) => boolean) {
    const bands: Band[] = [];
    for (let v = 0; v < depth; v += 3) {
        const runs: number[] = [];
        let left = 0,
            right = 0;
        function flush() {
            if (runs.length >= 20 && right - left > 48 && Math.max(...runs) >= 1.65 * Math.min(...runs)) {
                const match = bands.findLast(
                    (b) =>
                        b.bottom === v - 3 &&
                        Math.abs(b.l - left) <= 2 &&
                        Math.abs(b.r - right) <= 2 &&
                        Math.abs(b.count - runs.length) <= 2
                );
                if (match) match.bottom = v;
                else if (bands.length < 3000) bands.push({ l: left, r: right, top: v, bottom: v, count: runs.length });
            }
            runs.length = 0;
        }
        for (let u = 0; u < length; ) {
            if (!at(u, v)) {
                u++;
                continue;
            }
            const start = u++;
            while (u < length && at(u, v)) u++;
            if (
                start - right > Math.max(12, ((right - left) / Math.max(1, runs.length)) * 3) ||
                u - start > length * 0.03
            )
                flush();
            if (u - start > length * 0.03) continue;
            if (!runs.length) left = start;
            runs.push(u - start);
            right = u;
        }
        flush();
    }

    return bands;
}
// Raised or damaged bars do not always decode. Find rows of parallel, unequal
// strokes, then require the same edges to persist over a band of scan lines.
export function stripes(image: ImageData, vertical: boolean) {
    const { data, width, height } = image;
    const length = vertical ? height : width,
        depth = vertical ? width : height;
    const at = (u: number, v: number) => data[(vertical ? u * width + v : v * width + u) * 4 + 1] < 128;
    const bands = groupStripes(length, depth, at);
    const masks: Mask[] = [];
    for (const b of bands) {
        const span = b.r - b.l;
        if (b.bottom - b.top < Math.max(12, span * 0.055) || b.bottom - b.top > span * 1.1) continue;
        const point = (u: number, v: number) =>
            vertical ? { x: v / width, y: u / height } : { x: u / width, y: v / height };
        const mask = rectangle(point(b.l - 2, b.top - 3), point(b.r + 2, b.bottom + 4), 'Barcode');
        if (mask) masks.push(mask);
    }
    return masks;
}

function brandingAnchors(items: TextBox[], includeContacts: boolean) {
    const contacts = new Set(items.filter((t) => /(?:www\.|https?:\/\/|@|\bphone\b|\btel\b)/i.test(t.text)));
    const owners = new Set(
        items
            .map((t) =>
                t.text
                    .match(/(?:property of|eigendom van|eigentum von|propriété de)\s+(.+?)(?:\.\s+all rights|$)/iu)?.[1]
                    ?.trim()
                    .toLowerCase()
            )
            .filter(Boolean)
    );
    const anchors = items.filter(
        (t) => !t.vertical && !t.word && (contacts.has(t) ? includeContacts : owners.has(t.text.trim().toLowerCase()))
    );

    const allowed = (a: TextBox, { l, r, t, b }: CellEdges, sx: number, sy: number) => {
        const inCell = items.filter(
            (i) =>
                (i.x + i.w / 2) * sx > l &&
                (i.x + i.w / 2) * sx < r &&
                (i.y + i.h / 2) * sy > t &&
                (i.y + i.h / 2) * sy < b
        );
        // One OCR line may span a contact and a neighboring tolerance. Its
        // words can still be marked separately, but the panel must stay.
        if (!includeContacts && inCell.some((item) => contacts.has(item))) return false;
        if (protectedText.test(a.text) || inCell.some((i) => protectedText.test(i.text))) return false;
        return !inCell.some(
            (i) =>
                i !== a &&
                !contacts.has(i) &&
                !owners.has(i.text.trim().toLowerCase()) &&
                !/property of|all rights|unauth|document is illegal|copyright/i.test(i.text)
        );
    };
    return { anchors, allowed };
}
interface CellEdges {
    l: number;
    r: number;
    t: number;
    b: number;
}
interface SearchAxis {
    along: number;
    max: number;
    distance: number;
    limit: number;
    start: number;
    end: number;
    threshold: number;
}
type Ink = (x: number, y: number) => boolean;

function findEdge({ along, max, distance, limit, start, end, threshold }: SearchAxis, dir: number, ink: Ink) {
    for (let j = along + dir * Math.max(1, Math.floor(distance * 0.4)); j > 0 && j < max - 1; j += dir) {
        if (Math.abs(j - along) > limit) break;
        let hit = 0;
        for (let k = start; k <= end; k++) if (ink(j, k)) hit++;
        if (hit > threshold) return j;
    }
    return -1;
}

function surroundingCell(image: ImageData, a: TextBox, sx: number, sy: number, ink: Ink): CellEdges | null {
    const { width, height } = image;
    const x = Math.round((a.x + a.w / 2) * sx);
    const y = Math.round((a.y + a.h / 2) * sy);
    const unit = Math.max(4, Math.round(a.h * sy));
    if (unit > Math.min(height, width) / 5 || x < 0 || y < 0 || x >= width || y >= height) return null;
    const columns = {
        along: x,
        max: width,
        distance: a.w * sx,
        limit: unit * 65,
        start: Math.max(0, y - unit),
        end: Math.min(height - 1, y + unit),
        threshold: unit * 1.84,
    };
    const l = findEdge(columns, -1, ink),
        r = findEdge(columns, 1, ink);
    if (l < 0 || r <= l || r - l < unit * 3 || r - l > width * 0.55) return null;
    const rows = {
        along: y,
        max: height,
        distance: a.h * sy,
        limit: unit * 16,
        start: l + 2,
        end: r - 2,
        threshold: (r - l - 3) * 0.89,
    };
    const flipped: Ink = (row, col) => ink(col, row);
    const t = findEdge(rows, -1, flipped),
        b = findEdge(rows, 1, flipped);
    if (t < 0 || b - t < unit * 1.8 || b - t > height * 0.27) return null;
    return { l, r, t, b };
}

function cellMask(image: ImageData, { l, r, t, b }: CellEdges, unit: number, ink: Ink) {
    const { width, height } = image;
    let x0 = r,
        x1 = l,
        y0 = b,
        y1 = t;
    for (let j = t + 3; j < b - 2; j++)
        for (let k = l + 3; k < r - 2; k++)
            if (ink(k, j)) {
                x0 = Math.min(k, x0);
                x1 = Math.max(k, x1);
                y0 = Math.min(j, y0);
                y1 = Math.max(j, y1);
            }
    if (y1 - y0 < unit * 1.5 || x1 - x0 < unit * 3) return null;
    const box = rectangle(
        { x: (x0 - 2) / width, y: (y0 - 2) / height },
        { x: (x1 + 3) / width, y: (y1 + 3) / height },
        'Branding'
    );

    return box;
}

// Recover the surrounding ruled cell from the actual ink. Interrupted rules
// are tolerated. Reject the cell if it would obscure technical content.
export function brandCells(
    image: ImageData,
    items: TextBox[],
    pageWidth: number,
    pageHeight: number,
    includeContacts: boolean
) {
    const { width, height, data } = image;
    const sx = width / pageWidth,
        sy = height / pageHeight;
    const masks: Mask[] = [];
    const ink: Ink = (x, y) => data[(y * width + x) * 4 + 1] < 212;
    const { anchors, allowed } = brandingAnchors(items, includeContacts);
    for (const a of anchors.slice(0, 40)) {
        const bounds = surroundingCell(image, a, sx, sy, ink);
        if (!bounds || !allowed(a, bounds, sx, sy)) continue;
        const mask = cellMask(image, bounds, Math.max(4, Math.round(a.h * sy)), ink);
        if (mask) masks.push(mask);
    }
    return masks;
}
