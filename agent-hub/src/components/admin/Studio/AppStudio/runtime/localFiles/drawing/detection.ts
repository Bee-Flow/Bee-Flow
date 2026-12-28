import { technicalWords } from '../regions';
import { contact, firstContact, protectedText } from './contact';
import { fields } from './fields';
import type { Plan } from '../types';
import { rectangle, type Mask, type TextBox } from './model';

const normalize = (s: string) =>
    s
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();

function itemMask(item: TextBox, width: number, height: number, label: string) {
    const pad = (item.vertical ? item.w : item.h) * (label === 'Reference' ? 0.02 : 0.12);
    return rectangle(
        { x: (item.x - pad) / width, y: (item.y - pad) / height },
        { x: (item.x + item.w + pad) / width, y: (item.y + item.h + pad) / height },
        label
    );
}

const centerY = (item: TextBox) => item.y + item.h / 2;
const sameRow = (a: TextBox, b: TextBox) => Math.abs(centerY(a) - centerY(b)) < 0.5 * Math.max(a.h, b.h);

export function barcodePairs(items: TextBox[]) {
    const barcodes: { caption: TextBox; bars: TextBox }[] = [];
    for (const caption of items.filter((item) => item.vertical && /^bar\s*code\b/i.test(item.text.trim()))) {
        const bars = items.find(
            (item) =>
                item.vertical &&
                item.x + item.w / 2 > caption.x + caption.w &&
                item.x + item.w / 2 - caption.x < 10 * caption.w &&
                item.w > 4 * caption.w &&
                item.h > 3 * caption.h &&
                Math.abs(item.y + item.h - caption.y - caption.h) < 2 * caption.w
        );
        if (bars) barcodes.push({ caption, bars });
    }
    return barcodes;
}

function manufacturerItems(items: TextBox[]) {
    const horizontal = items.filter((item) => !item.vertical && !item.word);
    const quantity = horizontal.filter((item) => /^(?:qty\.?|quantity|aantal)$/i.test(item.text.trim()));
    const descriptions = horizontal.filter((item) => /^(?:description|omschrijving)$/i.test(item.text.trim()));
    return horizontal
        .filter((heading) => /^(?:manufacturer|fabrikant)$/i.test(heading.text.trim()))
        .flatMap((heading) => {
            const qty = quantity.find((item) => item.x < heading.x && sameRow(item, heading));
            if (!qty || !descriptions.some((item) => qty.x < item.x && item.x < heading.x && sameRow(item, heading)))
                return [];
            return horizontal.filter((item) => {
                const rowDistance = Math.abs(centerY(heading) - centerY(item));
                return (
                    Math.abs(item.x - heading.x) < heading.h * 0.5 &&
                    rowDistance > heading.h &&
                    rowDistance < heading.h * 8 &&
                    item.w < heading.w * 1.4 &&
                    /^[\p{L}][\p{L} .'’&-]{2,45}$/u.test(item.text.trim()) &&
                    horizontal.some(
                        (count) =>
                            Math.abs(count.x + count.w / 2 - qty.x - qty.w / 2) < qty.w &&
                            sameRow(count, item) &&
                            /^\d{1,4}$/.test(count.text.trim())
                    )
                );
            });
        });
}

export function reportHeading(items: TextBox[], width: number) {
    return items
        .filter(
            (item) =>
                !item.vertical &&
                !item.word &&
                /^(?:measurement report|meetrapport)(?: (?:measurement report|meetrapport))?$/.test(
                    normalize(item.text)
                ) &&
                item.h >= width * 0.022
        )
        .sort((a, b) => b.h - a.h)[0];
}

// A sparse OCR line can span a title block and the drawing itself. Prefer
// individual words for contacts and keep whole-line ownership notices only
// when the line has no dimension or technical specification attached.
const notice =
    /(?:copyright|rights reserved|property of|eigen(?:dom|aar) van|unauthou?ri[sz]ed use|droits réservés|alle rechten voorbehouden|urheberrecht|propriété de|eigentum von|use of this document is illegal|\b(?:GmbH|B\.?V\.?|Ltd|Inc\.?|N\.?V\.?)\b)/iu;
function isContact(item: TextBox, scan: boolean) {
    if (!contact.test(item.text)) return false;
    return !scan || item.word || (notice.test(item.text) && !protectedText.test(item.text));
}
function fieldMatches(items: TextBox[], options: Plan) {
    const semantic = fields(
        items.some((i) => i.word) ? items.filter((i) => i.word) : items,
        options.hideDrawingNumbers
    );
    for (const item of items) {
        if (!item.word && item.text.includes(':') && !semantic.has(item) && !protectedText.test(item.text)) {
            const label = fields([item], options.hideDrawingNumbers).get(item);
            if (label) semantic.set(item, label);
        }
    }
    return semantic;
}

interface Evidence {
    captions?: ReadonlyMap<TextBox, Mask>;
    onMixed?: (item: TextBox, semantic: boolean) => void;
}
// Never cover an entire technical run. Native text can be split using
// measured whitespace, and OCR supplies individual word boxes.
function protectTechnical(
    item: TextBox,
    technical: boolean,
    semantic: boolean,
    contacts: boolean,
    evidence?: Evidence
) {
    if (!technical && !protectedText.test(item.text)) return false;
    if (semantic || (contacts && firstContact(item.text))) evidence?.onMixed?.(item, semantic);
    return true;
}

export function detect(items: TextBox[], width: number, height: number, options: Plan, evidence?: Evidence): Mask[] {
    // Literal terms, including split phrases, are handled once by the workspace.
    const masks: Mask[] = [];
    const semantic = fieldMatches(items, options);
    const scan = items.some((i) => i.word);
    const technical = technicalWords(
        items.map((item) => ({
            x: item.x / width,
            y: item.y / height,
            width: item.w / width,
            height: item.h / height,
            text: item.text,
        }))
    );
    for (const [i, item] of items.entries()) {
        if (protectTechnical(item, technical.has(i), semantic.has(item), options.contacts, evidence)) continue;
        const label = options.contacts && isContact(item, scan) ? 'Contact' : semantic.get(item) || '';
        const fitted = evidence?.captions?.get(item);
        const mask = fitted ?? (label ? itemMask(item, width, height, label) : null);
        if (mask) masks.push(mask);
    }
    if (options.contacts) {
        for (const item of manufacturerItems(items)) {
            const mask = itemMask(item, width, height, 'Manufacturer');
            if (mask) masks.push(mask);
        }
    }
    return masks;
}
