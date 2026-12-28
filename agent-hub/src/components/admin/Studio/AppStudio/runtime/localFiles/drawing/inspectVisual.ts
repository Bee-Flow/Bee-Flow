import { graphicMarks } from './graphicMarks';
import { brandCells, codes, stripes } from './symbols';
import type { TextBox, Mask } from './model';

export async function inspectVisual(
    canvas: HTMLCanvasElement,
    words: TextBox[],
    width: number,
    height: number,
    includeContacts: boolean
) {
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const masks = brandCells(data, words, width, height, includeContacts);
    masks.push(...graphicMarks(data, words, width, height), ...stripes(data, false), ...stripes(data, true));
    let incomplete = false;
    try {
        masks.push(...(await codes(data)));
    } catch {
        incomplete = true;
    }
    return { masks, incomplete };
}

// A PDF font's bounding box can reach into the label above a large drawing
// number. Only separate the two when the raster shows a clear white gap.
export function separateReferenceLabels(canvas: HTMLCanvasElement, masks: Mask[]) {
    const { width, height } = canvas;
    const context = canvas.getContext('2d')!;
    for (const mask of masks) {
        if (mask.label !== 'Reference' || mask.h * height < 24 || mask.w * width < mask.h * height * 1.6) continue;
        const x = Math.floor(mask.x * width),
            y = Math.floor(mask.y * height);
        const w = Math.ceil((mask.x + mask.w) * width) - x,
            h = Math.floor(mask.h * height * 0.34);
        const pixels = context.getImageData(x, y, w, h).data;
        let blank = 0,
            inkAbove = false;
        for (let i = 0; i < h; i++) {
            let ink = false;
            for (let j = 0; j < w; j++)
                if (pixels[(i * w + j) * 4 + 1] < 236) {
                    ink = true;
                    break;
                }
            if (ink) {
                if (inkAbove && blank >= 2) {
                    const next = (y + i - 1) / height;
                    mask.h -= next - mask.y;
                    mask.y = next;
                    break;
                }
                inkAbove = true;
                blank = 0;
            } else blank++;
        }
    }
}
