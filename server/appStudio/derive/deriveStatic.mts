/**
 * "Fixed rules": a proposal for a text column without a model. The rules are chosen from what the
 * column's values show (deriveProfile.mts columnStats), in the shape a model answers
 * (derivePropose.mts PROPOSE_TOOL), so the same checks and the same measuring apply:
 *
 *   maker    the first word, when few different first words carry most values and they rarely
 *            hold a digit (a maker, brand or supplier);
 *   code     the second word that holds a digit (else the third): an article or type code;
 *   kind     the words that recur after the first one, the most frequent first, each a choice
 *            (words of grammar and colours left out);
 *   colour   the colour words of a fixed list (Dutch, English, German) that the values hold;
 *   one number field per unit that numbers carry often enough (16A, 230V, 2.5MM2, 4P, 3000K …),
 *            the pattern anchored so it never matches inside a code.
 *
 * Nothing here is sent anywhere; nothing is logged.
 */

import { columnStats, wordsOf } from './deriveProfile.mts';

type RawRule = Record<string, unknown> & { target: string; kind: string };
type RawField = { key: string; name: string; type: string };
export type StaticAnswer = { fields: RawField[]; rules: RawRule[] };

const NUM = String.raw`(\d+[.,]\d+|\d+)`;
const words = (list: string[]): string => String.raw`\b(?:${list.join('|')})\b`;

/** The units a number field is made for, the spellings that count as that unit, and the field. */
const UNIT_FIELDS: Array<{ units: string[]; key: string; name: string; value?: string }> = [
    { units: ['A'], key: 'current_a', name: 'Current (A)' },
    { units: ['MA'], key: 'current_ma', name: 'Current (mA)' },
    { units: ['KA'], key: 'breaking_ka', name: 'Breaking capacity (kA)' },
    { units: ['V', 'VAC', 'VDC'], key: 'voltage_v', name: 'Voltage (V)' },
    { units: ['W'], key: 'power_w', name: 'Power (W)' },
    { units: ['KW'], key: 'power_kw', name: 'Power (kW)' },
    { units: ['VA'], key: 'power_va', name: 'Power (VA)' },
    { units: ['MM2', 'QMM'], key: 'section_mm2', name: 'Cross-section (mm²)' },
    { units: ['MM'], key: 'size_mm', name: 'Size (mm)' },
    { units: ['CM'], key: 'size_cm', name: 'Size (cm)' },
    { units: ['M', 'MTR', 'METER'], key: 'length_m', name: 'Length (m)' },
    { units: ['P', 'POL', 'POLIG', 'POLE'], key: 'poles', name: 'Poles', value: String.raw`(\d{1,2})` },
    { units: ['KG'], key: 'weight_kg', name: 'Weight (kg)' },
    { units: ['L', 'LTR'], key: 'volume_l', name: 'Volume (l)' },
    { units: ['HZ'], key: 'frequency_hz', name: 'Frequency (Hz)' },
    { units: ['LM'], key: 'luminous_flux_lm', name: 'Luminous flux (lm)' },
    { units: ['K'], key: 'colour_temperature_k', name: 'Colour temperature (K)', value: String.raw`(\d{4})` },
    { units: ['AH', 'MAH'], key: 'capacity_ah', name: 'Capacity (Ah)' },
    { units: ['BAR'], key: 'pressure_bar', name: 'Pressure (bar)' },
];

/** Colours, with the spellings that name them (upper case; matching ignores case). */
const COLOURS: Array<[string, string[]]> = [
    ['Black', ['ZWART', 'ZW', 'BLACK', 'SCHWARZ', 'RAL ?9005']],
    ['White', ['WIT', 'WHITE', 'WEISS', 'WEIß', 'ALPINWIT', 'RAL ?9010', 'RAL ?9016', 'RAL ?9003']],
    ['Cream', ['CREME', 'CRÈME', 'CREAM', 'RAL ?1013']],
    ['Grey', ['GRIJS', 'GREY', 'GRAY', 'GRAU', 'ANTRACIET', 'ANTHRACITE', 'RAL ?7035', 'RAL ?7016']],
    ['Aluminium', ['ALU', 'ALUMINIUM', 'ALUMINUM', 'ZILVER', 'SILVER', 'RAL ?9006']],
    ['Stainless steel', ['RVS', 'INOX', 'EDELSTAHL', 'STAINLESS']],
    ['Chrome', ['CHROOM', 'CHROME', 'CHROM']],
    ['Brass / gold', ['MESSING', 'BRASS', 'GOUD', 'GOLD', 'BRONS', 'BRONZE']],
    ['Red', ['ROOD', 'RED', 'ROT']],
    ['Blue', ['BLAUW', 'BLUE', 'BLAU']],
    ['Green', ['GROEN', 'GREEN', 'GRÜN', 'GRUEN']],
    ['Yellow', ['GEEL', 'YELLOW', 'GELB']],
    ['Orange', ['ORANJE', 'ORANGE']],
    ['Brown', ['BRUIN', 'BROWN', 'BRAUN']],
    ['Transparent', ['TRANSPARANT', 'TRANSPARENT', 'HELDER', 'CLEAR']],
];
const COLOUR_WORDS = new Set(COLOURS.flatMap(([, spellings]) => spellings.filter((s) => !s.includes(' '))));

/** Words of grammar in the languages a catalogue is written in: never a kind. */
const STOPWORDS = new Set([
    'VOOR', 'MET', 'TBV', 'VAN', 'DE', 'HET', 'EEN', 'EN', 'OF', 'IN', 'OP', 'AAN', 'BIJ', 'TOT', 'ZONDER', 'NAAR', 'UIT', 'PER', 'ALS',
    'FOR', 'WITH', 'AND', 'THE', 'OF', 'TO', 'ON', 'AT', 'BY', 'WITHOUT', 'FROM',
    'FÜR', 'MIT', 'UND', 'DER', 'DIE', 'DAS', 'OHNE', 'VON',
    'SET', 'TYPE', 'TYP', 'SERIE', 'SERIES', 'NEW', 'NIEUW',
]);

/** Values a unit must be in (share and count) to get a field, and how many kinds a choice holds. */
const MIN_UNIT_SHARE = 0.005;
const MIN_COUNT = 3;
const MIN_COLOUR_SHARE = 0.01;
const MAX_KINDS = 60;
const MAX_FIELDS = 12;

const share = (count: number, n: number): number => (n ? count / n : 0);
const label = (word: string): string => word.charAt(0) + word.slice(1).toLowerCase();

function makerRule(stats: ReturnType<typeof columnStats>, n: number): RawRule | null {
    const { first } = stats;
    // A maker recurs: first words that are each different are no makers.
    const fewFirsts = first.words.size <= Math.max(50, n * 0.25) && first.words.size <= first.seen * 0.8;
    return first.seen && fewFirsts && share(first.withDigit, first.seen) < 0.3 ? { target: 'maker', kind: 'regex', patterns: [String.raw`^\s*([^\s]+)`] } : null;
}

/** The words of a value split at white space only (the code rule reads them so). */
const spaced = (v: string): string[] => v.split(' ').flatMap((w) => w.split('\t')).filter(Boolean);
const holdsDigit = (w: string | undefined): boolean => !!w && [...w].some((ch) => ch >= '0' && ch <= '9');

function codeRule(values: string[]): RawRule | null {
    const second = String.raw`^\s*[^\s]+\s+([^\s]*\d[^\s]*)`;
    const third = String.raw`^\s*[^\s]+\s+[^\s]+\s+([^\s]*\d[^\s]*)`;
    const hits = values.filter((v) => { const ws = spaced(v); return holdsDigit(ws[1]) || holdsDigit(ws[2]); }).length;
    return share(hits, values.length) >= 0.3 ? { target: 'code', kind: 'regex', patterns: [second, third] } : null;
}

function kindRule(stats: ReturnType<typeof columnStats>, n: number): RawRule | null {
    const firsts = stats.first.words;
    const min = Math.max(MIN_COUNT, Math.ceil(n * 0.002));
    const kinds = [...stats.recurring.words.entries()]
        .filter(([w, c]) => c >= min && w.length >= 3 && !STOPWORDS.has(w) && !COLOUR_WORDS.has(w) && !firsts.has(w) && [...w].every((ch) => ch.toLowerCase() !== ch.toUpperCase()))
        .sort((a, b) => b[1] - a[1]).slice(0, MAX_KINDS);
    if (kinds.length < 3) return null;
    return { target: 'kind', kind: 'keywords', cases: kinds.map(([w]) => ({ value: label(w), patterns: [words([w])] })) };
}

function colourRule(values: string[]): RawRule | null {
    const seen = new Set<string>();
    let hits = 0;
    for (const v of values) {
        const ws = wordsOf(v.toUpperCase());
        const found = ws.filter((w) => COLOUR_WORDS.has(w));
        if (found.length) hits += 1;
        found.forEach((w) => seen.add(w));
    }
    if (share(hits, values.length) < MIN_COLOUR_SHARE) return null;
    const present = COLOURS.filter(([, spellings]) => spellings.some((sp) => seen.has(sp)));
    return { target: 'colour', kind: 'keywords', cases: present.map(([value, spellings]) => ({ value, patterns: [words(spellings)] })) };
}

function unitRules(stats: ReturnType<typeof columnStats>, n: number): Array<{ rule: RawRule; field: RawField; count: number }> {
    const out: Array<{ rule: RawRule; field: RawField; count: number }> = [];
    for (const u of UNIT_FIELDS) {
        const count = u.units.reduce((sum, unit) => sum + (stats.recurring.units.get(unit) || 0), 0);
        if (count < MIN_COUNT || share(count, n) < MIN_UNIT_SHARE) continue;
        const rule: RawRule = { target: u.key, kind: 'regex', patterns: [String.raw`\b${u.value || NUM}\s?(?:${u.units.join('|')})\b`] };
        out.push({ rule, field: { key: u.key, name: u.name, type: 'number' }, count });
    }
    return out.sort((a, b) => b.count - a.count);
}

/** The fixed-rules answer for the values of one column; no fields when nothing recurs. */
export function staticAnswer(values: string[], taken: Iterable<string> = []): StaticAnswer {
    const n = values.length;
    const stats = columnStats(values);
    const fields: RawField[] = [];
    const rules: RawRule[] = [];
    const used = new Set(taken);
    // A field the table already has is never written: the new one gets the next free key.
    const free = (key: string): string => {
        let k = key;
        for (let i = 2; used.has(k); i += 1) k = `${key}_${i}`;
        used.add(k);
        return k;
    };
    const add = (rule: RawRule | null, field: RawField): void => {
        if (!rule || fields.length >= MAX_FIELDS) return;
        const key = free(field.key);
        rules.push({ ...rule, target: key });
        fields.push({ ...field, key });
    };
    add(makerRule(stats, n), { key: 'maker', name: 'Maker', type: 'text' });
    add(codeRule(values), { key: 'code', name: 'Code', type: 'text' });
    add(kindRule(stats, n), { key: 'kind', name: 'Kind', type: 'select' });
    add(colourRule(values), { key: 'colour', name: 'Colour', type: 'select' });
    for (const u of unitRules(stats, n)) add(u.rule, u.field);
    return { fields, rules };
}
