import { contactBoundary } from './contact';
import { rectangle, type Mask, type TextBox } from './model';

// An internal document title can reveal the issuer after the logo and owner
// have disappeared. Do not mask a process, material or standard on its own.
const title =
    /^(["“«]?([\p{L}][\p{L}\d&.-]{1,14}))\s+(?:(?:manufacturing|supplier|production|quality|engineering|inspection)\s+(?:specifications?|requirements?|instructions?|manual|guidelines?|standards?)|(?:productie|fabricage|kwaliteits)(?:voorschriften|eisen|specificaties)|(?:fertigungs|qualitäts)(?:vorschriften|richtlinien))["”»\s.]*$/iu;
const reserved =
    /^(?:ASTM|ANSI|ISO|EN|DIN|BS|NEN|IEC|JIS|AWS|NF|BSI|SAE|ASME|MIL|VDI|IATF|EU|OEM|QC|QA|CE|[CD]?NC|CMM|CAD|WELD|GENERAL|STANDARD|STEEL)$/;

function issuer(text: string) {
    const match = title.exec(text.trim());
    if (match && match[2] === match[2].toUpperCase() && !reserved.test(match[2])) return match[1];
}

// Measure the gap after the first token in the actual rendered line. A
// character-count split can leave a wide capital visible in proportional type.
function spaceAfter(image: ImageData, estimate: number, turn: number, minGap: number) {
    const { data } = image;
    const vertical = turn % 2 === 1;
    const width = vertical ? image.height : image.width;
    const height = vertical ? image.width : image.height;
    const blank = (x: number) => {
        const along = turn >= 2 ? width - 1 - x : x;
        for (let y = 0; y < height; y++) {
            const offset = vertical ? along * image.width + y : y * image.width + along;
            if (data[4 * offset + 1] < 200) return false;
        }
        return true;
    };
    const distance = Math.max(2, height * 0.65);
    let best = 0,
        score = 0;
    for (let i = 1; i < width; ) {
        if (!blank(i)) {
            i++;
            continue;
        }
        const start = i++;
        while (i < width && blank(i)) i++;
        const gap = i - start,
            middle = (start + i) / 2;
        if (
            start === 1 ||
            i === width ||
            gap < Math.max(minGap, height * 0.09) ||
            Math.abs(middle - estimate) > distance
        )
            continue;
        const quality = gap / (1 + Math.abs(middle - estimate) / distance);
        if (quality > score) {
            best = middle;
            score = quality;
        }
    }
    return best;
}

function segment(
    canvas: HTMLCanvasElement,
    box: TextBox,
    { prefix, suffix }: { prefix: string; suffix?: boolean },
    sx: number,
    sy: number
) {
    const ctx = canvas.getContext('2d')!;
    const x = Math.floor(box.x * sx),
        y = Math.floor(box.y * sy);
    const width = Math.ceil(box.w * sx),
        height = Math.ceil(box.h * sy);
    if (x < 0 || y < 0 || width < 1 || height < 1 || x + width > canvas.width || y + height > canvas.height) return;
    const turn = box.turn ?? 0;
    const span = turn % 2 ? height : width;
    const estimate = (span * ctx.measureText(prefix + ' ').width) / ctx.measureText(box.text.trim()).width;
    const boundary = spaceAfter(ctx.getImageData(x, y, width, height), estimate, turn, suffix == null ? 0 : 3);
    if (!boundary) return;
    const gap = suffix ? span - boundary : boundary;
    const facing = suffix ? (turn + 2) % 4 : turn;
    return clip(box, facing, gap / sx, gap / sy);
}
function clip(box: TextBox, facing: number, dx: number, dy: number) {
    if (facing === 1) return { ...box, turn: facing, h: dy };
    if (facing === 2) return { ...box, turn: facing, x: box.x + box.w - dx, w: dx };
    if (facing === 3) return { ...box, turn: facing, y: box.y + box.h - dy, h: dy };
    return { ...box, turn: facing, w: dx };
}

export function specificationIssuers(canvas: HTMLCanvasElement, words: TextBox[], width: number, height: number) {
    const masks: Mask[] = [];
    for (const item of words) {
        const prefix = issuer(item.text);
        if (!prefix) continue;
        const box = segment(canvas, item, { prefix }, canvas.width / width, canvas.height / height) ?? item;
        const mask = segmentMask(box, width, height, 'Issuer');
        if (mask) masks.push(mask);
    }
    return masks;
}

function segmentMask(box: TextBox, width: number, height: number, label: string) {
    const pad = Math.min(box.w, box.h) * 0.045;
    // Padding stops at the measured gap in the reading direction.
    const turn = box.turn ?? 0;
    return rectangle(
        { x: (box.x - (turn === 2 ? 0 : pad)) / width, y: (box.y - (turn === 3 ? 0 : pad)) / height },
        {
            x: (box.x + box.w + (turn === 0 ? 0 : pad)) / width,
            y: (box.y + box.h + (turn === 1 ? 0 : pad)) / height,
        },
        label
    );
}

export function fittedContact(
    canvas: HTMLCanvasElement,
    item: TextBox,
    width: number,
    height: number,
    semantic = false
) {
    const split = contactBoundary(item.text.trim(), semantic);
    if (!split) return;
    const box = segment(canvas, item, split, canvas.width / width, canvas.height / height);
    return box && segmentMask(box, width, height, 'Contact');
}
