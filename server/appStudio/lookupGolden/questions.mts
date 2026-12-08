/**
 * The golden set's questions about the bike shop price list (bikeShop.mts), each with
 * the answer worked out from the generated rows in plain code (the oracle), never
 * through the lookup under test.
 *
 *   goldenQuestions(rows)    about 30 { id, kind, question, expect }
 *   answerMatches(text, e)   does a model's answer hold the expected values
 *
 * `expect.all`: every value must appear in the answer; `expect.any`: one of them (ties,
 * or the ways to say "not found"). Numbers are compared as words of the answer, with
 * thousands separators and a trailing ".00" taken out.
 */

import type { BikeRow } from './bikeShop.mts';
import { BRANDS } from './bikeShop.mts';

export type Expect = { all?: string[]; any?: string[] };
export type GoldenQuestion = { id: string; kind: 'code' | 'filter' | 'aggregate' | 'fuzzy' | 'relation' | 'derived'; question: string; expect: Expect };

const brandId = (name: string): string => BRANDS.find((b) => b.name === name)?.id ?? '';
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const round1 = (n: number): number => Math.round(n * 10) / 10;

/** The codes of the rows with the lowest (or highest) value of a column: one, or a tie. */
function extremeCodes(rows: BikeRow[], key: 'price' | 'weight_kg', lowest: boolean): string[] {
    const values = rows.map((r) => r[key]);
    const best = lowest ? Math.min(...values) : Math.max(...values);
    return rows.filter((r) => r[key] === best).map((r) => r.code);
}

function codeQuestions(rows: BikeRow[]): GoldenQuestion[] {
    const [a, b, c, d] = [rows[11], rows[123], rows[248], rows[401]];
    const noFrame = rows.find((r) => r.frame_cm === null && r.category === 'city') as BikeRow;
    return [
        { id: 'code-price', kind: 'code', question: `What does item ${a.code} cost?`, expect: { all: [String(a.price)] } },
        { id: 'code-color', kind: 'code', question: `What colour is item ${b.code}?`, expect: { all: [b.color] } },
        { id: 'code-stock', kind: 'code', question: `How many of item ${c.code} are in stock?`, expect: { all: [String(c.stock)] } },
        { id: 'code-lower', kind: 'code', question: `What is the price of ${d.code.toLowerCase()}?`, expect: { all: [String(d.price)] } },
        { id: 'code-brand', kind: 'relation', question: `Which brand makes item ${a.code}, and in which country is that brand based?`, expect: { all: [BRANDS.find((x) => x.id === a.brand)?.name ?? '', BRANDS.find((x) => x.id === a.brand)?.country ?? ''] } },
        { id: 'code-weight', kind: 'code', question: `How heavy is item ${d.code}?`, expect: { all: [String(d.weight_kg)] } },
        { id: 'frame-missing', kind: 'derived', question: `What frame size does item ${noFrame.code} have?`, expect: { any: ['not found', 'not listed', 'unknown', 'not known', 'no frame size', 'not given', 'not stated', 'not available', 'not specified'] } },
        { id: 'frame-known', kind: 'derived', question: `What frame size does item ${b.code} have?`, expect: { all: [String(b.frame_cm ?? 'not found')] } },
    ];
}

function filterQuestions(rows: BikeRow[]): GoldenQuestion[] {
    const vRace = rows.filter((r) => r.brand === brandId('VANTRO') && r.category === 'race');
    const mOut = rows.filter((r) => r.brand === brandId('MERLOK') && r.stock === 0);
    const f56 = rows.filter((r) => r.frame_cm === 56);
    const noFrame = rows.filter((r) => r.frame_cm === null);
    const mid = rows.filter((r) => r.price >= 500 && r.price <= 1000);
    const heavy = rows.filter((r) => r.weight_kg > 20);
    const eDear = rows.filter((r) => r.category === 'e-bike' && r.price > 2600);
    return [
        { id: 'count-all', kind: 'aggregate', question: 'How many items are on the price list?', expect: { all: [String(rows.length)] } },
        { id: 'count-vantro-race', kind: 'filter', question: 'How many race bikes does VANTRO have on the list?', expect: { all: [String(vRace.length)] } },
        { id: 'count-merlok-out', kind: 'filter', question: 'How many MERLOK items are out of stock?', expect: { all: [String(mOut.length)] } },
        { id: 'count-frame56', kind: 'derived', question: 'How many items have a 56 cm frame?', expect: { all: [String(f56.length)] } },
        { id: 'count-noframe', kind: 'derived', question: 'For how many items is no frame size known?', expect: { all: [String(noFrame.length)] } },
        { id: 'count-mid', kind: 'filter', question: 'How many items cost from 500 up to and including 1000 euros?', expect: { all: [String(mid.length)] } },
        { id: 'count-heavy', kind: 'filter', question: 'How many items weigh more than 20 kg?', expect: { all: [String(heavy.length)] } },
        { id: 'count-e-dear', kind: 'filter', question: 'How many e-bikes cost more than 2600 euros?', expect: { all: [String(eDear.length)] } },
        { id: 'colors-vantro-race', kind: 'filter', question: 'Which colours do VANTRO race bikes come in?', expect: { all: [...new Set(vRace.map((r) => r.color))].sort() } },
    ];
}

function aggregateQuestions(rows: BikeRow[]): GoldenQuestion[] {
    const tE = rows.filter((r) => r.brand === brandId('TORVEL') && r.category === 'e-bike');
    const kids = rows.filter((r) => r.category === 'kids');
    const city = rows.filter((r) => r.category === 'city');
    const torvel = rows.filter((r) => r.brand === brandId('TORVEL'));
    const perBrand = BRANDS.map((b) => String(rows.filter((r) => r.brand === b.id).length));
    const perCat = new Map<string, number>();
    for (const r of rows) perCat.set(r.category, (perCat.get(r.category) ?? 0) + 1);
    const fewest = Math.min(...perCat.values());
    return [
        { id: 'avg-torvel-e', kind: 'aggregate', question: 'What is the average price of TORVEL e-bikes, rounded to whole euros?', expect: { all: [String(Math.round(sum(tE.map((r) => r.price)) / tE.length))] } },
        { id: 'sum-kids-stock', kind: 'aggregate', question: 'How many kids bikes are in stock in total?', expect: { all: [String(sum(kids.map((r) => r.stock)))] } },
        { id: 'max-city', kind: 'aggregate', question: 'What is the highest price of a city bike?', expect: { all: [String(Math.max(...city.map((r) => r.price)))] } },
        { id: 'sum-torvel-stock', kind: 'aggregate', question: 'What is the total stock of all TORVEL items?', expect: { all: [String(sum(torvel.map((r) => r.stock)))] } },
        { id: 'avg-kids-weight', kind: 'aggregate', question: 'What do kids bikes weigh on average, to one decimal?', expect: { all: [String(round1(sum(kids.map((r) => r.weight_kg)) / kids.length))] } },
        { id: 'distinct-colors', kind: 'aggregate', question: 'How many different colours are on the price list?', expect: { all: [String(new Set(rows.map((r) => r.color)).size)] } },
        { id: 'per-brand', kind: 'aggregate', question: 'How many items does each brand have?', expect: { all: perBrand } },
        { id: 'small-category', kind: 'aggregate', question: 'Which category has the fewest items?', expect: { any: [...perCat].filter(([, n]) => n === fewest).map(([c]) => c) } },
        { id: 'cheapest-merlok-mtb', kind: 'aggregate', question: 'Which MERLOK mountain bike is the cheapest? Give its item code.', expect: { any: extremeCodes(rows.filter((r) => r.brand === brandId('MERLOK') && r.category === 'mountain'), 'price', true) } },
        { id: 'dearest', kind: 'aggregate', question: 'Which item is the most expensive? Give its code.', expect: { any: extremeCodes(rows, 'price', false) } },
        { id: 'lightest-race', kind: 'aggregate', question: 'Which race bike is the lightest? Give its code.', expect: { any: extremeCodes(rows.filter((r) => r.category === 'race'), 'weight_kg', true) } },
    ];
}

function fuzzyQuestions(rows: BikeRow[]): GoldenQuestion[] {
    const urban = rows.filter((r) => r.description.includes('URBAN 7') && r.color === 'Matte Black' && r.brand === brandId('TORVEL'));
    const carbon = rows.filter((r) => r.description.includes('CARBON'));
    const red = rows.filter((r) => r.color === 'Racing Red');
    const belgian = rows.filter((r) => r.brand === brandId('MERLOK'));
    return [
        { id: 'fuzzy-urban', kind: 'fuzzy', question: 'Do you have a Torvel Urbn 7 in matt black? Give the item codes.', expect: { all: urban.map((r) => r.code).slice(0, 3) } },
        { id: 'fuzzy-carbon', kind: 'fuzzy', question: 'How many items have a carbon frame?', expect: { all: [String(carbon.length)] } },
        { id: 'fuzzy-red', kind: 'fuzzy', question: 'How many bikes are there in racing red?', expect: { all: [String(red.length)] } },
        { id: 'relation-belgium', kind: 'relation', question: 'How many items come from the brand that is based in Belgium?', expect: { all: [String(belgian.length)] } },
    ];
}

export function goldenQuestions(rows: BikeRow[]): GoldenQuestion[] {
    return [...codeQuestions(rows), ...filterQuestions(rows), ...aggregateQuestions(rows), ...fuzzyQuestions(rows)];
}

/** How many characters at `i` are left out: a thousands separator, or the ".00" of whole money. */
function skipAt(s: string, i: number): number {
    const digit = (j: number): boolean => isDigit(s[j] ?? '');
    if (s[i] === ',' && digit(i - 1) && digit(i + 1) && digit(i + 2) && digit(i + 3) && !digit(i + 4)) return 1;
    if (s[i] === '.' && digit(i - 1) && s[i + 1] === '0' && s[i + 2] === '0' && !digit(i + 3)) return 3;
    return 0;
}

/** The answer as words: lower case, thousands separators and ".00" taken out, punctuation split off. */
function words(text: string): string {
    let out = '';
    const s = text.toLowerCase();
    for (let i = 0; i < s.length; i++) {
        const skip = skipAt(s, i);
        if (skip) { i += skip - 1; continue; }
        const ch = s[i];
        const decimalPoint = ch === '.' && isDigit(s[i - 1] ?? '') && isDigit(s[i + 1] ?? '');
        out += isWordChar(ch) || decimalPoint ? ch : ' ';
    }
    return ` ${out.split(' ').filter(Boolean).join(' ')} `;
}
function isDigit(ch: string): boolean { return ch >= '0' && ch <= '9'; }
function isWordChar(ch: string): boolean { return isDigit(ch) || (ch >= 'a' && ch <= 'z') || ch === '-'; }

function holds(answer: string, value: string): boolean {
    return answer.includes(words(value));
}

export function answerMatches(text: string | null | undefined, expect: Expect): boolean {
    const answer = words(String(text ?? ''));
    if (expect.all && !expect.all.every((v) => holds(answer, v))) return false;
    if (expect.any && !expect.any.some((v) => holds(answer, v))) return false;
    return Boolean(expect.all?.length || expect.any?.length);
}
