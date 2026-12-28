import type { TextBox } from './model';
import { rectangle } from './model';

type Window = { left: number; top: number; right: number; bottom: number };
function colorBounds(canvas: HTMLCanvasElement, { left, right, top, bottom }: Window) {
    const { data, width } = canvas.getContext('2d')!.getImageData(left, top, right - left, bottom - top);
    let minX = right,
        minY = bottom,
        maxX = left,
        maxY = top,
        count = 0;
    for (let offset = 0; offset < data.length; offset += 4) {
        const high = Math.max(data[offset], data[offset + 1], data[offset + 2]);
        const low = Math.min(data[offset], data[offset + 1], data[offset + 2]);
        if (high - low < 45 || low > 190) continue;
        const pixel = offset / 4;
        const x = left + (pixel % width);
        const y = top + Math.floor(pixel / width);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
        count++;
    }

    return { minX, minY, maxX, maxY, count };
}
export function reportLogo(canvas: HTMLCanvasElement, heading: TextBox, pageWidth: number, pageHeight: number) {
    const sx = canvas.width / pageWidth;
    const sy = canvas.height / pageHeight;
    const left = Math.ceil((heading.x + heading.w + heading.h * 0.4) * sx);
    const right = Math.min(canvas.width, Math.floor((pageWidth - heading.h * 0.6) * sx));
    const top = Math.max(0, Math.floor((heading.y - heading.h * 0.08) * sy));
    const bottom = Math.min(canvas.height, Math.ceil((heading.y + heading.h * 1.08) * sy));
    if (right <= left || bottom <= top) return null;

    const { minX, maxX, minY, maxY, count } = colorBounds(canvas, { left, right, top, bottom });
    const spanX = maxX - minX + 1;
    const spanY = maxY - minY + 1;
    if (spanX < heading.h * sx * 0.5 || spanY < heading.h * sy * 0.16 || count < spanX * spanY * 0.13) return null;

    const pad = Math.max(2, Math.ceil(heading.h * sx * 0.1));
    return rectangle(
        { x: (minX - pad) / canvas.width, y: (minY - pad) / canvas.height },
        { x: (maxX + pad + 1) / canvas.width, y: (maxY + pad + 1) / canvas.height },
        'Report logo'
    );
}

type InkRun = { start: number; end: number };

function barcodeProfile(image: ImageData) {
    const { data, width, height } = image;
    const columns = new Uint16Array(width);
    const divider = new Uint8Array(height);
    const ink = (x: number, y: number) => {
        const offset = (y * width + x) * 4;
        return Math.min(data[offset], data[offset + 1], data[offset + 2]) < 234;
    };
    const vertical = new Uint16Array(width);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) if (ink(x, y)) vertical[x]++;
    }
    function hasDivider(y: number) {
        for (let x = 0; x < width; ) {
            if (!ink(x, y)) {
                x++;
                continue;
            }
            const start = x++;
            while (x < width && ink(x, y)) x++;
            // A horizontal stroke joins a frame or extends beyond the search window.
            const supported =
                start === 0 || x === width || vertical[start] >= height * 0.92 || vertical[x - 1] >= height * 0.92;
            if (supported && x - start >= width * 0.65) {
                return true;
            }
        }

        return false;
    }
    for (let y = 0; y < height; y++) {
        if (hasDivider(y)) divider[y] = 1;
        if (!divider[y]) for (let x = 0; x < width; x++) if (ink(x, y)) columns[x]++;
    }

    return { width, height, columns, divider, ink };
}
type Profile = ReturnType<typeof barcodeProfile>;
function columnRuns({ width, height, columns }: Profile) {
    const runs: InkRun[] = [];
    const isFrame = (x: number) => columns[x] >= height * 0.92;
    for (let x = 0; x < width; ) {
        if (columns[x] < 2 || isFrame(x)) {
            x++;
            continue;
        }
        const start = x++;
        while (x < width && columns[x] >= 2 && !isFrame(x)) x++;
        runs.push({ start, end: x });
    }

    return { runs, isFrame };
}
type ColumnRuns = ReturnType<typeof columnRuns>;
function includeAdjacentInk(profile: Profile, group: ColumnRuns, central: InkRun, gapLimit: number) {
    const { ink, columns, height, divider } = profile;
    const { runs, isFrame } = group;
    let start = central.start;
    const hasInk = (run: InkRun, y: number) => {
        for (let x = run.start; x < run.end; x++) if (ink(x, y)) return true;
        return false;
    };

    // Letters in a fallback font can leave narrow gaps between ink runs.
    // Extend only across a short gap to ink sharing the main run's rows.

    for (const run of runs.filter((run) => run.end <= central.start).reverse()) {
        if (start - run.end > gapLimit || columns.subarray(run.end, start).some((_, index) => isFrame(run.end + index)))
            break;
        let aligned = 0;
        for (let y = 0; y < height; y++) {
            if (!divider[y] && hasInk(run, y) && hasInk(central, y)) aligned++;
        }
        if (aligned < height * 0.07) break;
        start = run.start;
    }

    return start;
}
function verticalExtent(profile: Profile, isFrame: ColumnRuns['isFrame'], start: number, end: number) {
    const { width, height, ink, divider } = profile;
    // Leave room for border antialiasing and the export's outer pixel.
    if (start < 2 || end > width - 2 || isFrame(start - 1) || isFrame(start - 2) || isFrame(end) || isFrame(end + 1))
        return null;
    let first = height,
        last = -1;
    for (let y = 0; y < height; y++) {
        if (divider[y]) continue;
        for (let x = start; x < end; x++) {
            if (!ink(x, y)) continue;
            first = Math.min(first, y);
            last = y;
            break;
        }
    }
    if (last - first < height * 0.45) return null;

    return { first, last };
}
function fitInk(canvas: HTMLCanvasElement, box: TextBox, pageWidth: number, pageHeight: number, beside?: TextBox) {
    const sx = canvas.width / pageWidth;
    const sy = canvas.height / pageHeight;
    // A substitute font can extend rotated glyphs toward their caption. Limit the
    // extra reading area to that side and keep the original bounds as the anchor.
    const searchLeft = beside ? Math.max(box.x - box.w / 3, Math.min(box.x, beside.x)) : box.x;
    const left = Math.max(0, Math.floor((searchLeft - 1) * sx));
    const top = Math.max(0, Math.floor((box.y - 1) * sy));
    const right = Math.min(canvas.width, Math.ceil((box.x + box.w + 1) * sx));
    const bottom = Math.min(canvas.height, Math.ceil((box.y + box.h + 1) * sy));
    if (right <= left || bottom <= top) return null;

    const profile = barcodeProfile(canvas.getContext('2d')!.getImageData(left, top, right - left, bottom - top));
    const group = columnRuns(profile);
    const { runs, isFrame } = group;
    const nominalLeft = Math.floor(box.x * sx) - left;
    const central = runs
        .filter((run) => run.end > nominalLeft)
        .reduce<
            InkRun | undefined
        >((widest, run) => (!widest || run.end - run.start > widest.end - widest.start ? run : widest), undefined);
    if (!central || central.end - central.start < box.w * sx * 0.29) return null;

    const { end } = central;
    const start = beside ? includeAdjacentInk(profile, group, central, Math.ceil(beside.w * sx)) : central.start;
    const extent = verticalExtent(profile, isFrame, start, end);
    if (!extent) return null;
    const { first, last } = extent;
    const pad = 1;
    return rectangle(
        { x: (left + start - pad) / canvas.width, y: (top + first - pad) / canvas.height },
        { x: (left + end + pad) / canvas.width, y: (top + last + pad + 1) / canvas.height },
        'Barcode'
    );
}

export function fittedBarcode(
    canvas: HTMLCanvasElement,
    { caption, bars }: { caption: TextBox; bars: TextBox },
    pageWidth: number,
    pageHeight: number
) {
    return {
        captionMask: fitInk(canvas, caption, pageWidth, pageHeight),
        barsMask: fitInk(canvas, bars, pageWidth, pageHeight, caption),
    };
}
