import { hasTechnicalText } from './contact';
import { LocalFileError } from '../types';
import type { TextBox } from './model';
import { rectangle, type Mask } from './model';

type ReadBlock = (canvas: HTMLCanvasElement) => Promise<TextBox[]>;

function scanColumns(source: HTMLCanvasElement, items: TextBox[]) {
    const { width, height } = source;
    const pixels = source.getContext('2d')!.getImageData(0, 0, width, height).data;
    const sizes = items
        .filter((i) => i.word && i.h > 3)
        .map((i) => i.h)
        .sort((a, b) => a - b);
    const unit = Math.max(6, Math.round(sizes[Math.floor(sizes.length / 2)] || Math.min(width, height) / 100));
    const columns = [];
    const ink = (x: number, y: number) => pixels[(y * width + x) * 4 + 1] < 162;
    for (let x = 0; x < width; x += 2) {
        let transitions = 0;
        for (let y = 1; y < height; y++) if (ink(x, y) && !ink(x, y - 1)) transitions++;
        if (transitions >= 24) columns.push(x);
    }

    const groups: { start: number; end: number }[] = [];
    for (const x of columns) {
        const group = groups.at(-1);
        if (!group || x - group.end > unit * 0.65) groups.push({ start: x, end: x });
        else group.end = x;
    }
    const candidates = groups.filter((g) => g.end - g.start >= unit * 0.45 && g.end - g.start < unit * 7);
    const strips = candidates.map((g) => ({
        x: Math.max(0, g.start - unit),
        right: Math.min(width, g.end + unit),
        offset: 0,
    }));

    return { strips, unit };
}
type Strip = ReturnType<typeof scanColumns>['strips'][number];
function drawStrips(
    source: HTMLCanvasElement,
    canvas: HTMLCanvasElement,
    strips: Strip[],
    unit: number,
    clockwise: boolean
) {
    const { height } = source;
    let total = 0;
    for (const s of strips) {
        s.offset = total;
        total += s.right - s.x + unit;
    }
    if (total > 8192 || total * height > 16_000_000) return false;
    canvas.width = height;
    canvas.height = total;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, height, total);
    for (const s of strips) {
        ctx.save();
        ctx.translate(clockwise ? height : 0, s.offset + (clockwise ? 0 : s.right - s.x));
        ctx.rotate(clockwise ? Math.PI / 2 : -Math.PI / 2);
        ctx.drawImage(source, s.x, 0, s.right - s.x, height, 0, 0, s.right - s.x, height);
        ctx.restore();
    }

    return true;
}
// OCR runs are size-checked at ingestion. Start each address or host
// only once per token so even long domains are checked without rescanning.
const ownership =
    /(?:copyright|rights reserved|property|eigen[dt]om|alle rechten|voorbehouden|auteursrecht|vermenigvuld|reproduct|vertrouwelijk|confidential|without permission|eigentum|propriété|(?<![\w.+-])[\w.+-]+@[\w.-]+\.[a-z]{2,20}\b|(?<![\w.-])[\w.-]+\.(?:nl|com|de|eu)\b)/i;

function ownershipNotices(source: HTMLCanvasElement, items: TextBox[], strips: Strip[], clockwise: boolean) {
    const { width, height } = source;
    const masks: Mask[] = [];
    // A mixed line must not become one large rotated mask. Keep individual
    // contact words for these rows, even when the line box is unusable.
    const lines = items.filter((t) => !t.word && !hasTechnicalText(t.text));
    const clues = lines.filter((line) => ownership.test(line.text));
    const words = items.filter((t) => t.word && ownership.test(t.text) && !hasTechnicalText(t.text));
    const anchors = new Set([...clues, ...words]);
    for (const line of [...lines, ...words]) {
        const s = strips.find((s) => line.y >= s.offset && line.y + line.h <= s.offset + s.right - s.x);
        if (
            !s ||
            (!anchors.has(line) &&
                !clues.some(
                    (c) =>
                        Math.abs(c.y - line.y) < 3 * c.h &&
                        Math.min(c.x + c.w, line.x + line.w) > Math.max(c.x, line.x) &&
                        c.y >= s.offset &&
                        c.y < s.offset + s.right - s.x &&
                        /[a-z]{3}/i.test(line.text) &&
                        !/\d{3}|ISO|DIN|[Ø±]/i.test(line.text)
                ))
        )
            continue;
        const x = clockwise ? s.x + line.y - s.offset : s.right - line.y + s.offset - line.h;
        const y = clockwise ? height - line.x - line.w : line.x;
        const mask = rectangle(
            { x: (x - 2) / width, y: (y - 2) / height },
            { x: (x + line.h + 2) / width, y: (y + line.w + 2) / height },
            'Ownership notice'
        );
        if (mask) masks.push(mask);
    }

    return masks;
}
function* groupsOfStrips(strips: Strip[], unit: number, height: number) {
    const limit = Math.min(8192, Math.floor(16_000_000 / height));
    let batch: Strip[] = [];
    let total = 0;
    for (const strip of strips) {
        const span = strip.right - strip.x + unit;
        if (batch.length && (batch.length >= 12 || total + span > limit)) {
            yield batch;
            batch = [];
            total = 0;
        }
        total += span;
        batch.push(strip);
    }
    if (batch.length) yield batch;
}

// Sideways text produces clusters of short vertical ink runs. Locate columns
// anywhere on the drawing and OCR their actual content in both directions.
export async function scanTitleBlock(
    source: HTMLCanvasElement,
    items: TextBox[],
    read: ReadBlock,
    createCanvas: () => HTMLCanvasElement
) {
    const { strips, unit } = scanColumns(source, items);
    const masks: Mask[] = [];
    let incomplete = false;
    // Keep both orientations within the bitmap limits, even on crowded scans.
    for (const group of groupsOfStrips(strips, unit, source.height)) {
        for (const clockwise of [true, false]) {
            const canvas = createCanvas();
            try {
                if (!drawStrips(source, canvas, group, unit, clockwise)) {
                    incomplete = true;
                    break;
                }
                const lines = await read(canvas);
                masks.push(...ownershipNotices(source, lines, group, clockwise));
            } catch (error) {
                if (!(error instanceof LocalFileError) || error.reason !== 'ocr') throw error;
                return { masks, incomplete: true };
            } finally {
                canvas.width = canvas.height = 1;
            }
        }
    }
    return { masks, incomplete };
}

// Long rules often join several OCR words into a single unreadable blob.
// Remove them from the OCR working copy only, never the displayed drawing.
export function clearRules(canvas: HTMLCanvasElement) {
    const { width, height } = canvas;
    const context = canvas.getContext('2d')!;
    const image = context.getImageData(0, 0, width, height);
    const pixels = image.data;
    for (const vertical of [false, true]) clearRuns(pixels, width, height, vertical);
    context.putImageData(image, 0, 0);
}
function clearRuns(pixels: Uint8ClampedArray, width: number, height: number, vertical: boolean) {
    const length = vertical ? height : width,
        depth = vertical ? width : height,
        step = vertical ? width * 4 : 4;
    const minimum = Math.max(55, Math.round(length * 0.032));
    for (let i = 0; i < depth; i++) {
        const origin = vertical ? i * 4 : i * width * 4;
        for (let j = 0; j < length; ) {
            if (pixels[origin + j * step + 1] > 174) {
                j++;
                continue;
            }
            const start = j++;
            while (j < length && pixels[origin + j * step + 1] <= 174) j++;
            if (j - start < minimum) continue;
            const mid = origin + Math.floor((start + j) / 2) * step;
            const cross = vertical ? 4 : width * 4;
            if (pixels[mid - 4 * cross + 1] < 174 || pixels[mid + 4 * cross + 1] < 174) continue;
            for (let k = start; k < j; k++) {
                const index = origin + k * step;
                pixels[index] = pixels[index + 1] = pixels[index + 2] = 255;
            }
        }
    }
}
