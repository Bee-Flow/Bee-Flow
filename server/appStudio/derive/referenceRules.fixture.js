/**
 * A reference rule set for the derive rules: a synthetic bicycle shop catalogue whose description
 * text holds a category and, for complete bikes, a set of properties (the frame material, an
 * electric yes/no, the battery, the number of speeds, the chainring teeth, the wheel size, the
 * weight and the accessories from bracketed codes). The brand, models and descriptions are
 * invented sample data.
 *
 * The same logic twice:
 *   DECLARATIVE  rules of the kinds regex, keywords, map and expr, with every pattern inside the
 *                regular-expression subset (no look-around, no back-references, no repeat inside
 *                a repeated group);
 *   CODE         one `code` rule in plain JavaScript, where look-ahead is allowed.
 * and SAMPLES, the descriptions both must read alike.
 *
 * What the subset asked for in the declarative set, pattern by pattern:
 *   - the model code `\d\w*(-\w+)?` (a repeat inside an optional group) became the class `\d[\w-]*`;
 *   - the accessory list `\[([A-Z]+(?:\/[A-Z]+)*)\]` became `\[([A-Z/]+)\]`; the codes are then read
 *     one by one (regexAll, joined by commas) and named by a map rule with splitBy;
 *   - the look-ahead `(?=\s|$)` after the wheel size (`29"` ends in a quote, so `\b` cannot close
 *     it) became the consuming `(?:\s|$)`;
 *   - the negative look-ahead `(?!\s?MAX\b)` (a rack's "60KG MAX" is its load limit, not the
 *     bike's weight) became: remove what it excludes first (regexReplace), then extract;
 *   - one pattern with three groups (the chainring teeth, `50/34T` or `48/36/26T`, the third ring
 *     optional and its group holding a repeat) became three rules with one group each;
 *   - the checker reads the `?` of `(?:` as a repeat, so `(?:\.\d)?` is a quantified group that
 *     holds one: the optional parts are plain groups, `(\.\d)?`, `(\.5)?` and `(/\d\d)?`.
 */

'use strict';

const BIKE = 'bike';

const FIELDS = [
    { id: 'fld_bksku001', key: 'sku', name: 'SKU', type: 'text' },
    { id: 'fld_bkdesc01', key: 'description', name: 'Description', type: 'text' },
    { id: 'fld_bkcat001', key: 'category', name: 'Category', type: 'text' },
    { id: 'fld_bkspec01', key: 'spec', name: 'Spec', type: 'text' },
    { id: 'fld_bkfram01', key: 'frame', name: 'Frame', type: 'select', options: ['alu', 'carbon', 'steel', 'unknown'] },
    { id: 'fld_bkebik01', key: 'ebike', name: 'Electric', type: 'bool' },
    { id: 'fld_bkbatt01', key: 'battery_wh', name: 'Battery (Wh)', type: 'number', subtype: 'integer' },
    { id: 'fld_bkspd001', key: 'speeds', name: 'Speeds', type: 'number', subtype: 'integer' },
    { id: 'fld_bkring01', key: 'ring_1', name: 'Chainring 1 (teeth)', type: 'number', subtype: 'integer' },
    { id: 'fld_bkring02', key: 'ring_2', name: 'Chainring 2 (teeth)', type: 'number', subtype: 'integer' },
    { id: 'fld_bkring03', key: 'ring_3', name: 'Chainring 3 (teeth)', type: 'number', subtype: 'integer' },
    { id: 'fld_bkwhl001', key: 'wheel_in', name: 'Wheel (inch)', type: 'number' },
    { id: 'fld_bkwgt001', key: 'weight_kg', name: 'Weight (kg)', type: 'number' },
    { id: 'fld_bkacc001', key: 'acc_codes', name: 'Accessory codes', type: 'text' },
    { id: 'fld_bkacc002', key: 'accessories', name: 'Accessories', type: 'text' },
];

const TABLE = { id: 'tbl_bike0001', key: 'catalogue', name: 'Catalogue', fields: FIELDS };

const ACCESSORIES = { L: 'lights', R: 'rack', M: 'mudguards', K: 'kickstand', TL: 'tubeless' };

/** The fields every bike rule fills (spec and acc_codes are steps on the way). */
const BIKE_FIELDS = ['frame', 'ebike', 'battery_wh', 'speeds', 'ring_1', 'ring_2', 'ring_3', 'wheel_in', 'weight_kg', 'accessories'];

// Chainrings times cogs: "2X11" is twenty-two speeds. "12X148" (an axle) never matches: one digit first.
const GEARS = '\\b([1-3])X(\\d{1,2})\\b';
const SPEEDS_EXPR = `regexMatch(spec, "${GEARS}")`
    + ` ? number(regexExtract(spec, "${GEARS}", 1)) * number(regexExtract(spec, "${GEARS}", 2))`
    + ' : (regexMatch(spec, "\\bSINGLESPEED\\b|\\bFIXIE\\b") ? 1 : null)';
// The text without "60KG MAX" (what a rack carries, not what the bike weighs).
const NO_LOAD = 'regexReplace(spec, "\\b\\d{1,2}(\\.\\d)?\\s?KG\\s?MAX\\b", " ")';
const WEIGHT_EXPR = `number(regexExtract(${NO_LOAD}, "\\b(\\d{1,2}(\\.\\d)?)\\s?KG\\b", 1))`;

const isBike = { field: 'category', op: 'eq', value: BIKE };
const bikeRule = (id, kind, target, rest) => ({ id, kind, target, from: 'spec', ...rest });

const DECLARATIVE = [
    {
        id: 'dr_cat001', kind: 'keywords', target: 'category', from: 'description', otherwise: 'other',
        cases: [
            // A bike that comes with a light is a bike: this case comes first.
            { value: BIKE, patterns: ['^TORVEL [A-Z]{2}\\d[\\w-]*\\s+E?BIKE\\b', '\\b(CITYBIKE|ROADBIKE|GRAVELBIKE|CARGOBIKE)\\b'] },
            { value: 'light', patterns: ['\\b(LIGHT|LAMP)\\b|\\d+\\s?LM\\b'] },
            { value: 'tyre', patterns: ['\\b(TYRE|TIRE|INNER TUBE)\\b'] },
            { value: 'chain', patterns: ['\\bCHAIN\\b'] },
            { value: 'lock', patterns: ['\\b(LOCK|D-LOCK|CHAINLOCK)\\b'] },
            { value: 'saddle', patterns: ['\\bSADDLE\\b'] },
            { value: 'pump', patterns: ['\\bPUMP\\b'] },
        ],
    },
    // The text the bike rules read: empty for every other product, so they give nothing there.
    { id: 'dr_spec01', kind: 'expr', target: 'spec', expr: 'upper(description)', when: isBike },
    bikeRule('dr_frame1', 'keywords', 'frame', {
        otherwise: 'unknown',
        cases: [
            { value: 'carbon', patterns: ['\\bCARBON\\b|\\bCF\\b'] },
            { value: 'steel', patterns: ['\\bSTEEL\\b|\\bCR-?MO\\b'] },
            { value: 'alu', patterns: ['\\bALU\\w*|\\bAL\\d{4}\\b'] },
        ],
    }),
    bikeRule('dr_ebike1', 'regex', 'ebike', { patterns: ['\\bEBIKE\\b|\\d{3}\\s?WH\\b'] }),
    bikeRule('dr_batt01', 'regex', 'battery_wh', { patterns: ['\\b(\\d{3})\\s?WH\\b'] }),
    { id: 'dr_speed1', kind: 'expr', target: 'speeds', expr: SPEEDS_EXPR, when: isBike },
    // No gears written as "2X11", but as "8 SPEED".
    bikeRule('dr_speed2', 'regex', 'speeds', { patterns: ['\\b(\\d{1,2})\\s?(?:SPEED|SPD)\\b'], when: { field: 'speeds', op: 'isNull' } }),
    bikeRule('dr_ring01', 'regex', 'ring_1', { patterns: ['\\b(\\d{2})/\\d{2}(/\\d\\d)?T\\b'] }),
    bikeRule('dr_ring02', 'regex', 'ring_2', { patterns: ['\\b\\d{2}/(\\d{2})(/\\d\\d)?T\\b'] }),
    bikeRule('dr_ring03', 'regex', 'ring_3', { patterns: ['\\b\\d{2}/\\d{2}/(\\d{2})T\\b'] }),
    bikeRule('dr_wheel1', 'regex', 'wheel_in', { patterns: ['\\b(\\d{2}(\\.5)?)(?:"|IN)(?:\\s|$)'], range: [12, 29] }),
    { id: 'dr_weight1', kind: 'expr', target: 'weight_kg', expr: WEIGHT_EXPR, when: isBike },
    bikeRule('dr_accod1', 'regex', 'acc_codes', { patterns: ['\\[([A-Z/]+)\\]'] }),
    // Codes written together ("[LRM]") are one letter each; "TL" is one code of two letters.
    { id: 'dr_accod2', kind: 'expr', target: 'acc_codes', expr: 'join(regexAll(acc_codes, "TL|[A-Z]"), ",")', when: { field: 'acc_codes', op: 'isNotNull' } },
    { id: 'dr_acces1', kind: 'map', target: 'accessories', from: 'acc_codes', values: ACCESSORIES, splitBy: ',', join: ', ' },
];

const CODE_SOURCE = String.raw`
var CATEGORIES = [
    ['light', /\b(LIGHT|LAMP)\b|\d+\s?LM\b/],
    ['tyre', /\b(TYRE|TIRE|INNER TUBE)\b/],
    ['chain', /\bCHAIN\b/],
    ['lock', /\b(LOCK|D-LOCK|CHAINLOCK)\b/],
    ['saddle', /\bSADDLE\b/],
    ['pump', /\bPUMP\b/],
];
var ACCESSORIES = { L: 'lights', R: 'rack', M: 'mudguards', K: 'kickstand', TL: 'tubeless' };

function isBike(O) {
    return /^TORVEL [A-Z]{2}\d\w*(-\w+)?\s+E?BIKE\b/.test(O) || /\b(CITYBIKE|ROADBIKE|GRAVELBIKE|CARGOBIKE)\b/.test(O);
}

function category(O) {
    if (isBike(O)) return 'bike';
    for (var i = 0; i < CATEGORIES.length; i += 1) if (CATEGORIES[i][1].test(O)) return CATEGORIES[i][0];
    return 'other';
}

function int(text) { return text === undefined || text === null ? null : parseInt(text, 10); }
function num(text) { return text === undefined || text === null ? null : parseFloat(text); }

function frameOf(O) {
    if (/\bCARBON\b|\bCF\b/.test(O)) return 'carbon';
    if (/\bSTEEL\b|\bCR-?MO\b/.test(O)) return 'steel';
    return /\bALU\w*|\bAL\d{4}\b/.test(O) ? 'alu' : 'unknown';
}

function speedsOf(O) {
    var gears = /\b([1-3])X(\d{1,2})\b/.exec(O);
    if (gears) return int(gears[1]) * int(gears[2]);
    if (/\bSINGLESPEED\b|\bFIXIE\b/.test(O)) return 1;
    var written = /\b(\d{1,2})\s?(?:SPEED|SPD)\b/.exec(O);
    return written ? int(written[1]) : null;
}

function wheelOf(O) {
    // A quote ends the size, so a word boundary cannot close it: the look-ahead the declarative rules cannot write.
    var each = /\b(\d{2}(?:\.5)?)(?:"|IN)(?=\s|$)/g;
    var m;
    while ((m = each.exec(O)) !== null) {
        var n = num(m[1]);
        if (n >= 12 && n <= 29) return n;
    }
    return null;
}

function accessoriesOf(O) {
    var list = /\[([A-Z]+(?:\/[A-Z]+)*)\]/.exec(O);
    if (!list) return null;
    var codes = list[1].match(/TL|[A-Z]/g) || [];
    return codes.map(function (c) { return ACCESSORIES[c] || c; }).join(', ') || null;
}

function derive(row) {
    var O = String(row.description || '').toUpperCase();
    var out = { category: O ? category(O) : null };
    if (out.category !== 'bike') return out;
    var battery = /\b(\d{3})\s?WH\b/.exec(O);
    var rings = /\b(\d{2})\/(\d{2})(?:\/(\d{2}))?T\b/.exec(O);
    // "60KG MAX" is what the rack carries: skipped by a negative look-ahead.
    var weight = /\b(\d{1,2}(?:\.\d)?)\s?KG\b(?!\s?MAX\b)/.exec(O);
    out.frame = frameOf(O);
    out.ebike = /\bEBIKE\b|\d{3}\s?WH\b/.test(O);
    out.battery_wh = battery ? int(battery[1]) : null;
    out.speeds = speedsOf(O);
    out.ring_1 = rings ? int(rings[1]) : null;
    out.ring_2 = rings ? int(rings[2]) : null;
    out.ring_3 = rings ? int(rings[3]) : null;
    out.wheel_in = wheelOf(O);
    out.weight_kg = weight ? num(weight[1]) : null;
    out.accessories = accessoriesOf(O);
    return out;
}
`;

const CODE = [{ id: 'dr_code01', kind: 'code', targets: ['category', ...BIKE_FIELDS], code: CODE_SOURCE }];

const none = { frame: null, ebike: null, battery_wh: null, speeds: null, ring_1: null, ring_2: null, ring_3: null, wheel_in: null, weight_kg: null, accessories: null };
const bike = (values) => ({ ...none, category: BIKE, frame: 'unknown', ebike: false, ...values });

/** Descriptions and what both rule sets must make of them. */
const SAMPLES = [
    ['TORVEL RD5-PRO BIKE CARBON 2X12 50/34T 28" 7.9KG', bike({ frame: 'carbon', speeds: 24, ring_1: 50, ring_2: 34, wheel_in: 28, weight_kg: 7.9 })],
    ['TORVEL GX3 BIKE ALU 1X11 27.5" 13.1KG [LRM]', bike({ frame: 'alu', speeds: 11, wheel_in: 27.5, weight_kg: 13.1, accessories: 'lights, rack, mudguards' })],
    ['TORVEL CT2-LTD EBIKE AL6061 3X8 48/36/26T 28" 24.5KG 500WH [TL]', bike({ frame: 'alu', ebike: true, battery_wh: 500, speeds: 24, ring_1: 48, ring_2: 36, ring_3: 26, wheel_in: 28, weight_kg: 24.5, accessories: 'tubeless' })],
    ['TORVEL TR1 BIKE STEEL SINGLESPEED 26" 11KG', bike({ frame: 'steel', speeds: 1, wheel_in: 26, weight_kg: 11 })],
    ['TORVEL TR4 BIKE CR-MO 8 SPEED 28" 14.2KG [L/Q]', bike({ frame: 'steel', speeds: 8, wheel_in: 28, weight_kg: 14.2, accessories: 'lights, Q' })],
    ['TORVEL CB7 EBIKE ALU 1X10 20" RACK 60KG MAX 32.5KG 625WH [R/K]', bike({ frame: 'alu', ebike: true, battery_wh: 625, speeds: 10, wheel_in: 20, weight_kg: 32.5, accessories: 'rack, kickstand' })],
    ['TORVEL MT9 BIKE CF 12X148 AXLE 1X12 29" 11.8KG [TL/L]', bike({ frame: 'carbon', speeds: 12, wheel_in: 29, weight_kg: 11.8, accessories: 'tubeless, lights' })],
    ['TORVEL KD1 BIKE ALU 16IN 7.2KG', bike({ frame: 'alu', wheel_in: 16, weight_kg: 7.2 })],
    ['citybike 7 speed with light 28"', bike({ speeds: 7, wheel_in: 28 })],
    ['GRAVELBIKE 2X10 46/30T 700C', bike({ speeds: 20, ring_1: 46, ring_2: 30 })],
    ['TORVEL LX200 LIGHT SET 400LM USB', { ...none, category: 'light' }],
    ['TORVEL TY29 TYRE 29X2.4 TUBELESS', { ...none, category: 'tyre' }],
    ['CHAIN 12 SPEED 126L', { ...none, category: 'chain' }],
    ['TORVEL LK5 D-LOCK 1.2KG [K]', { ...none, category: 'lock' }],
    ['SADDLE GEL 145MM', { ...none, category: 'saddle' }],
    ['FLOOR PUMP 11 BAR', { ...none, category: 'pump' }],
    ['WATER BOTTLE 750ML', { ...none, category: 'other' }],
];

module.exports = { TABLE, FIELDS, DECLARATIVE, CODE, SAMPLES, BIKE_FIELDS, BIKE };
