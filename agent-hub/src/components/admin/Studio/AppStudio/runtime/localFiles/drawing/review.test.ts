import { contactBoundary } from './contact';
import { stub } from '@/test/mocks';
import { fittedContact, specificationIssuers } from './specifications';
import { describe, expect, it } from 'vitest';
import { readPlan, suggest } from '../regions';
import { combine } from './review';
import { detect } from './detection';
import { fields } from './fields';
import { scanTitleBlock } from './scanDetection';
import { LocalFileError } from '../types';
import { brandCells, stripes } from './symbols';
import { verifyPixels } from './verifyCopy';
import type { TextBox } from './model';

const box = (text: string, x: number, y: number, w = 40, h = 10) => ({ text, x, y, w, h });
const plan = readPlan({ process: 'review', drawingDetection: true });

describe('adaptive engineering drawings', () => {
    it('never enables the detector for legacy plans, OCR or untyped flags', () => {
        for (const props of [
            {},
            { process: 'review' },
            { process: 'review', drawingDetection: 'true' },
            { process: 'ocr', drawingDetection: true },
            { process: 'collect', drawingDetection: true },
        ]) {
            const saved = readPlan({ ...props, hideDrawingNumbers: true });
            expect(saved.drawingDetection).toBe(false);
            expect(saved.hideDrawingNumbers).toBe(false);
        }
        expect(plan.drawingDetection).toBe(true);
        expect(plan.hideDrawingNumbers).toBe(false);
    });

    it('finds the same value after translating, rotating and shuffling the cells', () => {
        for (const [label, name] of [
            ['Engineer', 'X.X.'],
            ['Getekend/Drawn', 'XX'],
            ['Vérifié par', 'Example Person'],
            ['Projektname', 'Sample Value'],
            ['Företag', 'Övning Test'],
            ['Klant', 'Example Company'],
            ['Tegnet af', 'Test Person'],
            ['Bestellnummer', 'TEST-0001'],
            ['Dibujado por', 'Ejemplo Prueba'],
        ]) {
            for (const turn of [0, 1, 2, 3]) {
                function cell(text: string, offset: number): TextBox {
                    const x = 340 + [offset, 0, -offset - 72, 0][turn];
                    const y = 290 + [0, offset, 0, -offset - 72][turn];
                    return { ...box(text, x, y, turn % 2 ? 10 : 72, turn % 2 ? 72 : 10), turn, vertical: !!(turn % 2) };
                }
                const value = cell(name, 86);
                const found = detect([cell('2000-01-01', 168), value, cell(label, 0)], 720, 600, plan);
                expect(found).toHaveLength(1);
                const [mask] = found;
                expect(mask.x * 720).toBeLessThan(value.x);
                expect(mask.y * 600).toBeLessThan(value.y);
                expect((mask.x + mask.w) * 720).toBeGreaterThan(value.x + value.w);
                expect((mask.y + mask.h) * 600).toBeGreaterThan(value.y + value.h);
            }
        }
    });

    it('links separated words in an OCR heading without depending on a colon', () => {
        for (const [prefix, prep] of [
            ['Ritad', 'av'],
            ['Tegnet', 'af'],
            ['Prepared', 'by'],
            ['Erstellt', 'von'],
        ]) {
            const input = [
                box(prefix, 10, 20, 50),
                box(prep, 74, 22, 18, 8),
                box('Example', 109, 20, 29),
                box('User', 147, 20, 28),
                box('TEST-0000', 205, 20, 45),
            ].map((b) => ({ ...b, word: true }));
            expect([...fields(input).keys()].map((b) => b.text)).toEqual(['Example', 'User']);
            input[1].y += 20;
            expect(fields(input).size).toBe(0);
        }
    });

    it('distinguishes split customer and generic drawing references, with or without a number suffix', () => {
        for (const suffix of [[], ['No.'], ['Nr']]) {
            const tokens = (values: string[]) =>
                values.map((value, i) => ({ ...box(value, 12 + 45 * i, 9), word: true }));
            const customer = tokens(['Customer', 'drawing', ...suffix, 'TEST-0002']);
            const register = tokens(['Drawing', ...suffix, 'TEST-0003']);
            for (const hide of [false, true]) {
                expect([...fields(customer, hide).keys()]).toEqual([customer.at(-1)]);
                expect([...fields(register, hide).keys()]).toEqual(hide ? [register.at(-1)] : []);
            }
        }
    });
    it('keeps neighboring technical dimensions visible when both a line and OCR words are returned', () => {
        const words = [box('test@example.test', 14, 6, 95), box('Ø12', 129, 6, 16), box('±0.1', 152, 6, 18)].map(
            (item) => ({ ...item, word: true })
        );
        const line = box(words.map((w) => w.text).join(' '), 14, 6, 156);
        const masks = detect([line, ...words], 200, 100, plan);
        expect(masks).toHaveLength(1);
        expect(masks[0].label).toBe('Contact');
        expect((masks[0].x + masks[0].w) * 200).toBeLessThan(words[1].x);
    });

    it.each([
        'Test Ltd  Ø12 ±0.1',
        'test@example.test 12mm',
        'test@example.test 12 mm',
        '12mm test@example.test',
        'test @ example.test 12mm',
        'test@example.test 12 ±0.1',
        'Customer: Test 12mm',
        'Customer: Test 12 ±0.1',
        'Customer: Test Ø12',
    ])('does not mask the entire native run %s, including through the common contacts pass', (text) => {
        const item = box(text, 14, 6, 156);
        const flagged: TextBox[] = [];
        expect(detect([item], 200, 100, plan, { onMixed: (run) => flagged.push(run) })).toEqual([]);
        expect(flagged).toEqual([item]);
        const word = { text, x: 0.07, y: 0.06, width: 0.78, height: 0.1 };
        expect(suggest([word], 1, plan)).toEqual([]);
        if (text.includes('@')) expect(suggest([word], 1, { ...plan, drawingDetection: false })).toHaveLength(1);
    });

    it.each(['12 ±0.1', '12.5±0.1', '12,5 ±0,1', '12 +/- 0.1', '12 x 30 mm', '12°', '12 × 30'])(
        'includes the nominal dimension %s in the protected side',
        (dimension) => {
            for (const prefix of ['test @ example.test', 'Test Ltd', 'test@example.test', 'Customer: Test']) {
                expect(contactBoundary(prefix + ' ' + dimension, prefix.startsWith('Customer'))).toEqual({
                    prefix,
                    suffix: false,
                });
            }
        }
    );
    it('keeps dotted names intact and only splits at the whitespace next to a dimension', () => {
        for (const suffix of ['Ltd', 'B.V.', 'GmbH', 'Inc.', 'N.V.']) {
            const name = 'Test.A-B ' + suffix;
            expect(contactBoundary('12 mm\u00a0' + name)).toEqual({ prefix: '12 mm', suffix: true });
            expect(contactBoundary(name + '\t12 mm')).toEqual({ prefix: name, suffix: false });
        }
        expect(detect([box('A.'.repeat(4096), 10, 10)], 300, 240, plan)).toEqual([]);
    });

    it('accepts a full field value without treating the prefix of a longer entry as a match', () => {
        const heading = box('Project', 10, 10);
        const limit = box('A'.repeat(72), 60, 10);
        expect(fields([heading, limit]).get(limit)).toBe('Project');
        expect(fields([heading, { ...limit, text: limit.text + 'B' }]).size).toBe(0);
        const company = box('Steel Example', 60, 10);
        expect(fields([box('Company：', 10, 10), company]).get(company)).toBe('Company');
        expect(fields([heading, company]).size).toBe(0);
    });

    it('never restores a broad mask when contact details span adjacent text runs', () => {
        const words = [
            { x: 0, y: 0, width: 0.1, height: 0.1, text: 'test @' },
            { x: 0.11, y: 0, width: 0.3, height: 0.1, text: 'example.test 12mm' },
        ];
        let warned = false;
        const hits = suggest(words, 1, plan, () => {
            warned = true;
        });
        expect(warned).toBe(true);
        expect(hits).toHaveLength(1);
        expect(hits[0].width).toBeLessThan(0.11);
        expect(suggest(words, 1, { ...plan, drawingDetection: false })).toHaveLength(2);
    });
    it.each(['mm', 'cm', '±0.1', '× 20'])('keeps split dimensions with %s out of an adjacent phone match', (unit) => {
        const tokens = ['Tel:', '0000000', '12', unit].map((text, i) => ({
            text,
            x: 0.1 + i * 0.08,
            y: 0.1,
            width: 0.07,
            height: 0.02,
        }));
        let warned = false;
        const hits = suggest(tokens, 1, plan, () => {
            warned = true;
        });
        expect(warned).toBe(true);
        expect(hits).toHaveLength(2);
        expect(hits.every((hit) => hit.x + hit.width < tokens[2].x)).toBe(true);
        expect(suggest(tokens, 1, { ...plan, drawingDetection: false })).toHaveLength(3);
        const otherRow = tokens.map((t, i) => (i === 3 ? { ...t, y: 0.4 } : t));
        expect(suggest(otherRow, 1, plan)).toHaveLength(3);
    });
    it('keeps the number when an entire phone and nominal value share a native box', () => {
        const mixed = box('Tel: 0000000 12', 4, 15, 114);
        const unit = box('mm', 120, 15, 22);
        const flagged: TextBox[] = [];
        expect(detect([mixed, unit], 200, 100, plan, { onMixed: (run) => flagged.push(run) })).toEqual([]);
        expect(flagged).toEqual([mixed]);
    });
    it('recognizes a neighboring label even when the value is followed by a tolerance', () => {
        const label = box('Customer', 1, 5, 45);
        const mixed = box('Test 12 ±0.1', 48, 5, 112);
        const flagged: TextBox[] = [];
        expect(detect([label, mixed], 200, 100, plan, { onMixed: (run) => flagged.push(run) })).toEqual([]);
        expect(flagged).toEqual([mixed]);
    });
    it.each(['Test Ltd Ø12', '12mm test@example.test'])(
        'measures the ink gap for %s and declines to guess without a gap',
        (text) => {
            const item = box(text, 0, 10, text.length * 10);
            const gap = (text.startsWith('12mm') ? text.indexOf(' ') : text.lastIndexOf(' ')) * 10 + 5;
            const data = new Uint8ClampedArray(item.w * item.h * 4);
            const canvas = stub<HTMLCanvasElement>({
                width: 300,
                height: 100,
                getContext: () => ({
                    getImageData: () => ({ width: item.w, height: item.h, data }),
                    measureText: (value: string) => ({ width: value.length * 10 }),
                }),
            });
            expect(fittedContact(canvas, item, 300, 100)).toBeFalsy();
            for (let y = 0; y < item.h; y++) data.fill(255, 4 * (item.w * y + gap - 3), 4 * (item.w * y + gap + 3));
            const mask = fittedContact(canvas, item, 300, 100)!;
            if (text.startsWith('12mm')) expect(mask.x * 300).toBeCloseTo(gap);
            else expect((mask.x + mask.w) * 300).toBeCloseTo(gap);
        }
    );

    it('uses the same flag for an inline drawing number without punctuation as for separate cells', () => {
        for (const label of ['Drawing No.', 'Tekeningnummer', 'Zeichnung Nr', 'Dwg #']) {
            const ref = box(label + ' TEST-0003', 0, 10, 120);
            expect(fields([ref]).size).toBe(0);
            expect(fields([ref], true).get(ref)).toBe('Reference');
        }
        for (const text of [
            'Customer drawing TEST-0002',
            'Customer drawing No. TEST-0002',
            'Purchase order TEST-0005',
        ]) {
            const ref = box(text, 0, 10, 120);
            expect(fields([ref]).get(ref)).toBe('Reference');
        }
        for (const text of ['Drawing No. M8', 'Drawing: ISO 2768', 'Order 12 mm', 'Drawing No. 2000-01-02'])
            expect(fields([box(text, 0, 10, 120)], true).size).toBe(0);
    });

    it('keeps independently configured regions when a surrounding proposal is removed', () => {
        const term = { kind: 'term' as const, x: 0.1, y: 0.3, width: 0.1, height: 0.1 };
        const template = { kind: 'template' as const, x: 0.22, y: 0.25, width: 0.12, height: 0.1 };
        const panel = { x: 0.05, y: 0.2, w: 0.5, h: 0.4, label: 'Branding' };
        const merged = combine([term, template], [panel]);
        expect(merged.filter((r) => r.kind !== 'drawing')).toEqual([term, template]);
        expect(merged).toHaveLength(3);
    });

    it('does not erase a ruled panel containing a contact and technical dimensions on one OCR line', () => {
        const width = 400,
            height = 300,
            data = new Uint8ClampedArray(width * height * 4).fill(255);
        for (let y = 42; y <= 107; y++)
            for (let x = 40; x <= 240; x++) {
                if (
                    x === 40 ||
                    x === 240 ||
                    y === 42 ||
                    y === 107 ||
                    (x >= 61 && x <= 155 && y >= 55 && y <= 61) ||
                    (x >= 100 && x <= 217 && y >= 84 && y <= 92)
                )
                    data[(y * width + x) * 4 + 1] = 0;
            }
        const img: ImageData = { width, height, data, colorSpace: 'srgb' };
        const contact = box('test@example.test', 64, 60, 142, 10);
        const mixed = { ...contact, text: contact.text + '  Ø12 ±0.1' };
        const attached = { ...contact, text: contact.text + ' 12mm' };
        expect(brandCells(img, [contact], width, height, true)).toHaveLength(1);
        expect(brandCells(img, [contact], width, height, false)).toEqual([]);
        expect(brandCells(img, [{ ...contact, text: 'Tel: 0000000' }], width, height, false)).toEqual([]);
        expect(brandCells(img, [mixed], width, height, true)).toHaveLength(0);
        expect(brandCells(img, [attached], width, height, true)).toHaveLength(0);
    });

    it('keeps general drawing numbers unless requested and always suggests customer identifiers', () => {
        const input = [
            box('Drawing no.', 10, 10, 64),
            box('TEST-0003', 82, 10),
            box('Order', 10, 40),
            box('TEST-0004', 82, 40),
            box('Customer drawing: TEST-0002', 10, 80),
        ];
        expect([...fields(input).keys()].map((b) => b.text)).toEqual(['TEST-0004', 'Customer drawing: TEST-0002']);
        expect(detect(input, 200, 100, { ...plan, hideDrawingNumbers: true })).toHaveLength(3);
        expect(detect([box('test@example.test', 0, 0)], 200, 100, { ...plan, contacts: false })).toEqual([]);
    });

    it('stops split names at technical terms and handles OCR errors only in scans', () => {
        const input = [
            box('Author', 10, 10),
            box('Example', 60, 10, 20),
            box('van', 83, 10, 14),
            box('Test', 101, 10, 22),
            box('Steel', 126, 10, 22),
        ];
        expect([...fields(input).keys()].map((b) => b.text)).toEqual(['Example', 'van', 'Test']);
        const scanned = [box('Designcr:', 15, 15, 51), box('Test User', 78, 15, 54)];
        expect(fields(scanned).size).toBe(0);
        expect(fields(scanned.map((token) => ({ ...token, word: true }))).size).toBe(1);
        for (const value of ['ISO 2768', 'RVS 316', '12 mm', 'Ø10', '01-01-2000', 'Revision', 'Material', 'M8']) {
            expect(fields([box('Project', 10, 10), box(value, 57, 10)]).size).toBe(0);
        }
    });

    it('rejects uniform hatching and finds unequal persistent strokes', () => {
        for (const variable of [false, true]) {
            const width = 700,
                height = 300;
            const data = new Uint8ClampedArray(width * height * 4).fill(255);
            for (let j = 0; j < 40; j++) {
                const span = variable ? 2 + (j % 4) : 3;
                for (let y = 115; y < 169; y++) {
                    const k = 4 * (y * width + 130 + j * 7);
                    data.fill(0, k, k + 4 * span);
                }
            }
            expect(stripes({ width, height, data, colorSpace: 'srgb' }, false)).toHaveLength(Number(variable));
        }
    });

    it('retains protected covers and never exposes a field value in returned regions', () => {
        const cover = { x: 0.1, y: 0.1, width: 0.3, height: 0.3, kind: 'cover' as const };
        const items = [box('Designer: Sample Person', 15, 20, 15), box('Project: Sample', 55, 60)];
        const regions = combine([cover], detect(items, 100, 100, plan));
        expect(regions).toHaveLength(2);
        expect(regions[0]).toEqual(cover);
        expect(regions[1].kind).toBe('drawing');
        expect(JSON.stringify(regions)).not.toMatch(/Person|Sample|Designer|Project/);
    });

    it('separates the issuer of a specification from the technical instruction at a measured gap', () => {
        const data = new Uint8ClampedArray(200 * 12 * 4).fill(0);
        for (let y = 0; y < 12; y++) data.fill(255, 4 * (200 * y + 28), 4 * (200 * y + 32));
        const canvas = stub<HTMLCanvasElement>({
            width: 500,
            height: 300,
            getContext: () => ({
                getImageData: () => ({ width: 200, height: 12, data }),
                measureText: (s: string) => ({ width: s.length }),
            }),
        });
        const check = (text: string) => specificationIssuers(canvas, [box(text, 30, 50, 200, 12)], 500, 300);
        const [mask] = check('TEST Manufacturing specifications');
        expect((mask.x + mask.w) * 500).toBeCloseTo(60);
        for (const text of [
            'ISO Manufacturing standards',
            'NEN Quality requirements',
            'NC Production instructions',
            'DNC Production instructions',
            'CAD Production instructions',
            'General Manufacturing specifications',
            'STEEL',
            'TEST 12 mm',
        ]) {
            expect(check(text)).toHaveLength(0);
        }
    });
    it.each([0, 1, 2, 3])('reads the issuer boundary in direction %i', (turn) => {
        const vertical = turn % 2 === 1;
        const width = vertical ? 12 : 200,
            height = vertical ? 200 : 12;
        const data = new Uint8ClampedArray(width * height * 4).fill(0);
        for (let i = 0; i < 200; i++) {
            const along = turn >= 2 ? 199 - i : i;
            if (along < 28 || along >= 32) continue;
            for (let j = 0; j < 12; j++) data[4 * (vertical ? i * width + j : j * width + i) + 1] = 255;
        }
        const canvas = stub<HTMLCanvasElement>({
            width: 500,
            height: 300,
            getContext: () => ({
                getImageData: () => ({ width, height, data }),
                measureText: (s: string) => ({ width: s.length }),
            }),
        });
        const [mask] = specificationIssuers(
            canvas,
            [{ ...box('TEST Manufacturing specifications', 30, 50, width, height), turn }],
            500,
            300
        );
        const start = vertical ? mask.y * 300 : mask.x * 500;
        const span = vertical ? mask.h * 300 : mask.w * 500;
        expect(span).toBeCloseTo(30.54);
        expect(start).toBeCloseTo((vertical ? 50 : 30) + (turn >= 2 ? 170 : -0.54));
    });

    it('blocks a visible pixel inside a covered region, including a subpixel box', () => {
        const data = new Uint8ClampedArray(10 * 10 * 4).fill(255);
        const image: ImageData = { width: 10, height: 10, colorSpace: 'srgb', data };
        const region = { x: 0.12, y: 0.13, width: 0.01, height: 0.02, kind: 'manual' as const };
        data[0] = 0;
        expect(() => verifyPixels(image, [region])).not.toThrow();
        data[(10 + 1) * 4 + 2] = 120;
        expect(() => verifyPixels(image, [region])).toThrow('verification');
    });
});

function stripedSample() {
    const width = 320,
        height = 96;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let i = 0; i < 13; i++)
        for (let y = 1; y < height; y += 3) {
            for (let x = 10 + i * 24; x < 15 + i * 24; x++) data[(width * y + x) * 4 + 1] = 0;
        }
    const source = stub<HTMLCanvasElement>({ width, height, getContext: () => ({ getImageData: () => ({ data }) }) });
    const empty = () => undefined;
    const create = () =>
        stub<HTMLCanvasElement>({
            getContext: () => ({
                save: empty,
                restore: empty,
                drawImage: empty,
                fillRect: empty,
                rotate: empty,
                translate: empty,
            }),
        });
    return { source, create };
}

it('reads sideways text beyond twelve candidate columns in bounded batches', async () => {
    const { source, create } = stripedSample();
    let pass = 0;
    const found = await scanTitleBlock(
        source,
        [],
        async () => (++pass === 3 ? [box('Copyright', 10, 3, 44, 8)] : []),
        create
    );
    expect(pass).toBe(4);
    expect(found.incomplete).toBe(false);
    expect(found.masks).toHaveLength(1);
    expect(found.masks[0].x).toBeGreaterThan(0.85);
});

it('flags an incomplete sideways read without losing earlier detections', async () => {
    const { source, create } = stripedSample();
    let pass = 0;
    const found = await scanTitleBlock(
        source,
        [],
        async () => {
            if (pass++) throw new LocalFileError('ocr');
            return [box('Copyright', 10, 3, 44, 8)];
        },
        create
    );
    expect(found.incomplete).toBe(true);
    expect(found.masks).toHaveLength(1);
});

it('finds long email domains on sideways lines and in individual OCR words', async () => {
    const { source, create } = stripedSample();
    const address = 'a@' + ['a', 'b', 'c'].map((letter) => letter.repeat(60)).join('.') + '.test';
    for (const word of [true, false]) {
        const input = { ...box(address, 5, 4, 82, 8), word };
        const found = await scanTitleBlock(source, [], async () => [input], create);
        expect(found.incomplete).toBe(false);
        expect(found.masks).toHaveLength(4);
    }
});

it.each(['Ø12 ±0.1', '12mm'])('keeps %s outside the rotated contact word in both orientations', async (dimension) => {
    const { source, create } = stripedSample();
    const line = box('test@example.test ' + dimension, 5, 4, 82, 8);
    const email = { ...box('test@example.test', 5, 4, 41, 8), word: true };
    const size = { ...box(dimension, 58, 4, 15, 8), word: true };
    const result = await scanTitleBlock(source, [], async () => [line, email, size], create);
    expect(result.incomplete).toBe(false);
    expect(result.masks).toHaveLength(4);
    for (const mask of result.masks) expect(mask.h * source.height).toBeCloseTo(45);
});
