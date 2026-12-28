import { commonContacts, normalize, protectedText } from './drawing/contact';
import type { Box, Plan, Region, Template, Word } from './types';

const isRecord = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const clamp = (n: number) => Math.min(1, Math.max(0, n));

export function rectangle(x0: number, y0: number, x1: number, y1: number): Box | null {
    if (![x0, x1, y0, y1].every(Number.isFinite)) return null;
    const x = clamp(Math.min(x0, x1)), y = clamp(Math.min(y0, y1));
    const width = clamp(Math.max(x0, x1)) - x, height = clamp(Math.max(y0, y1)) - y;
    return width > 0 && height > 0 ? { x, y, width, height } : null;
}

function validRegion(raw: Record<string, unknown>): Box {
    const { x, y, width, height } = raw;
    if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number'
        || x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1.0000001 || y + height > 1.0000001) {
        throw new RangeError('coordinates');
    }
    const box = rectangle(x, y, x + width, y + height);
    if (!box) throw new RangeError('coordinates');
    return box;
}

function readTemplate(raw: unknown): Template {
    if (!isRecord(raw)) throw new TypeError('region');
    const template: Template = validRegion(raw);
    const { page, anchor } = raw;
    if (page !== undefined) {
        if (typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page > 100) throw new RangeError('page');
        template.page = page;
    }
    if (anchor !== undefined) {
        if (typeof anchor !== 'string' || !anchor.trim() || anchor.length > 200) throw new TypeError('anchor');
        template.anchor = normalize(anchor);
    }
    return template;
}

export function readTemplates(raw: unknown): Template[] {
    if (raw == null || raw === '') return [];
    if (!Array.isArray(raw) || raw.length > 250) throw new TypeError('regions');
    return raw.map(readTemplate);
}

function readTerms(value: unknown): string[] {
    if (value == null || value === '') return [];
    const items = typeof value === 'string' ? value.split(/[,;\n]/u) : value;
    if (!Array.isArray(items) || items.length > 100) throw new TypeError('terms');
    const terms = new Set<string>();
    for (const term of items) {
        if (typeof term !== 'string' || term.length > 200) throw new TypeError('term');
        const normalized = normalize(term);
        if (normalized) terms.add(normalized);
    }
    return [...terms];
}

export function readPlan(input: Record<string, unknown>): Plan {
    const { process, language, scanMode } = input;
    return {
        process: process === 'review' || process === 'ocr' ? process : 'collect',
        language: language === 'nld' || language === 'deu' || language === 'fra' || language === 'nld+eng' ? language : 'eng',
        scanMode: scanMode === 'always' || scanMode === 'never' ? scanMode : 'auto',
        contacts: input.contacts !== false,
        drawingDetection: process === 'review' && input.drawingDetection === true,
        hideDrawingNumbers: process === 'review' && input.drawingDetection === true && input.hideDrawingNumbers === true,
        terms: readTerms(input.terms),
        regions: readTemplates(input.regions),
    };
}

/** A template is never applied to a different page number or an absent anchor. */
export function templateRegions(templates: readonly Template[], page: number, words: readonly Word[]): Region[] {
    if (!templates.length) return [];
    const text = normalize(words.map(w => w.text).join(' '));
    return templates.filter(t => (t.page == null || t.page === page) && (!t.anchor || text.includes(t.anchor)))
        .map(({ x, y, width, height }) => ({ x, y, width, height, kind: 'template' }));
}

// OCR returns separate words even for a single contact. Only join nearby
// boxes along a line. A new column or row must stop a phone number.
function adjacent(a: Word, b: Word) {
    const gap = b.x - a.x - a.width;
    const dy = Math.abs(b.y + b.height / 2 - a.y - a.height / 2);
    return dy < Math.max(a.height, b.height) * .6 && gap >= -.005 && gap < .035;
}

// Separators always take one character, so literal terms can ignore line
// breaks while contacts use the same offsets and respect line boundaries.
function indexWords(words: readonly Word[]) {
    const chunks: string[] = [];
    const offsets: number[] = [];
    let length = 0;
    words.forEach((word, i) => {
        if (i) {
            chunks.push(adjacent(words[i - 1], word) ? ' ' : '\n');
            length++;
        }
        offsets.push(length);
        const value = normalize(word.text);
        chunks.push(value);
        length += value.length;
    });
    return { text: chunks.join(''), offsets };
}

type WordIndex = ReturnType<typeof indexWords>;

// Keep a cursor per pattern. Mark boxes separately to preserve visible gaps.
function marker(offsets: number[], found: Set<number>) {
    let start = 0;
    return (at: number, length: number) => {
        while (start + 1 < offsets.length && offsets[start + 1] <= at) start++;
        for (let i = start; i < offsets.length && offsets[i] < at + length; i++) found.add(i);
    };
}

// A phone match can absorb the numeric part of a dimension from the
// next box. Respect the same line and column boundaries as contactWords.
const technicalSpans = new RegExp(protectedText, 'giu');

function technicalBoxes({ text, offsets }: WordIndex) {
    const found = new Set<number>();
    const mark = marker(offsets, found);
    // Word separators stay one character wide. A hard break must never
    // behave as optional whitespace between a number and its unit.
    for (const match of text.replaceAll('\n', '\0').matchAll(technicalSpans)) {
        mark(match.index, match[0].length);
    }
    return found;
}

export function technicalWords(words: readonly Word[]) {
    return technicalBoxes(indexWords(words));
}

function contactWords({ text, offsets }: WordIndex) {
    const found = new Set<number>();
    for (const matches of commonContacts(text)) {
        const mark = marker(offsets, found);
        for (const match of matches) {
            mark(match.index, match[0].length);
        }
    }
    return found;
}

function padded(box: Box, kind: Region['kind']): Region {
    const m = Math.min(.0015, box.height / 5);
    const area = rectangle(box.x - m, box.y - m, box.x + box.width + m, box.y + box.height + m);
    return { ...(area || box), kind };
}

function termWords(index: WordIndex, terms: string[]) {
    const found = new Set<number>();
    const text = index.text.replaceAll('\n', ' ');
    for (const term of terms) {
        const mark = marker(index.offsets, found);
        for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + term.length)) mark(at, term.length);
    }
    return found;
}

export function suggest(words: readonly Word[], page: number, plan: Plan, onMixed?: () => void): Region[] {
    const result = templateRegions(plan.regions, page, words);
    if (plan.process !== 'review') return result;
    const index = indexWords(words);
    const matches = termWords(index, plan.terms);
    const contacts = plan.contacts ? contactWords(index) : undefined;
    const technical = plan.drawingDetection && contacts?.size ? technicalBoxes(index) : undefined;
    words.forEach((word, i) => {
        if (matches.has(i)) result.push(padded(word, 'term'));
        else if (contacts?.has(i)) {
            // A match may span several boxes, only one of which also holds
            // dimensions. Never restore a full-width mask over that box.
            if (technical?.has(i)) onMixed?.();
            else result.push(padded(word, 'contact'));
        }
    });
    return uniqueRegions(result);
}

export function uniqueRegions(regions: readonly Region[]): Region[] {
    const seen = new Set<string>();
    return regions.filter(r => {
        const key = [r.x, r.y, r.width, r.height].join('/');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}
