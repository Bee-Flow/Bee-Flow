// @typecheck strict
/**
 * A2UI: what the AI reads about a catalogue, for a tool description.
 *
 *   a2uiCatalogPrompt({ catalogId })  the catalogue as A2UI JSON envelopes. Without a catalogId: the basic
 *                                     catalogue's reference (catalogPromptBasic.mjs); with BEEFLOW_CATALOG_ID: the
 *                                     Bee Flow catalogue, compact, with the look rules
 *   a2uiExpressPrompt({ catalogId })  the same catalogue written in Express (express*.mjs), the compact text form
 *                                     show_ui prefers
 *
 * Both list every component as a signature in the order Express maps positional arguments (HtmlFrame and McpApp
 * are left out: only the server builds those), and stay under 6200 characters.
 */

import { BASIC_FUNCTIONS } from './catalog.mjs';
import { HTML_COMPONENT_NAMES, a2uiCatalogFor } from './catalogBeeflow.mjs';
import { basicCatalogPrompt } from './catalogPromptBasic.mjs';
import { A2UI_LIMITS, BASIC_CATALOG_ID, BEEFLOW_CATALOG_ID } from './limits.mjs';

/** @typedef {import('./catalog.mjs').A2uiCatalog} A2uiCatalog */
/** @typedef {import('./catalog.mjs').A2uiPropSpec} A2uiPropSpec */
/** @typedef {import('./catalog.mjs').A2uiPropKind} A2uiPropKind */

/** @type {Partial<Record<A2uiPropKind, string>>} */
const SHAPE = {
    tabs: '[{title, child}]', options: '[{label, value}]', fraction: '0..1', keyValueItems: '[{label, value}]',
    tableColumns: '[{key, label, align?:start|end, format?:text|number|currency|date|percent (a fraction: 0.25 = 25%)}]', tableRows: '[{<key>: value}]',
    chartLabels: '["Jan",...]', chartSeries: '[{name, values:[numbers]}]', timelineItems: '[{time, title, text?, icon?}]',
    imageFocus: 'top|bottom|left|right|"x% y%"',
};

/** Enums written out where they are short or matter for the look; the others are named once below the list. */
const SHARED_ENUMS = new Set(['justify', 'align']);

/**
 * `Name(prop, prop?, ...)` in property order (weight left out: it is a keyword wherever it is used).
 * @param {string} name
 * @param {A2uiCatalog} catalog
 */
function signature(name, catalog) {
    const spec = catalog.components[name];
    const args = Object.entries(spec.props).filter(([p]) => p !== 'weight').map(([p, s]) => {
        const opt = s.required ? '' : '?';
        if (s.kind === 'enum' && !SHARED_ENUMS.has(p)) return `${p}${opt}:${(s.values || []).join('|')}`;
        const shape = SHAPE[s.kind];
        return shape ? `${p}${opt}:${shape}` : `${p}${opt}`;
    });
    return `${name}(${args.join(', ')})`;
}

/**
 * The catalogue's components, a few per line.
 * @param {A2uiCatalog} catalog
 */
function componentLines(catalog) {
    const names = catalog.names.filter((n) => !HTML_COMPONENT_NAMES.includes(n));
    const groups = [
        names.filter((n) => ['Column', 'Row', 'List', 'Card', 'Tabs', 'Modal', 'Divider'].includes(n)),
        names.filter((n) => ['Text', 'Image', 'Icon', 'Video', 'AudioPlayer', 'Avatar', 'Badge', 'Callout', 'Progress'].includes(n)),
        names.filter((n) => ['Stat', 'KeyValue', 'Table', 'Chart', 'Timeline'].includes(n)),
        names.filter((n) => catalog.components[n].checkable),
    ];
    const listed = new Set(groups.flat());
    groups.push(names.filter((n) => !listed.has(n)));
    return groups.filter((g) => g.length).map((g) => g.map((n) => signature(n, catalog)).join(' '));
}

function functionLine() {
    return Object.entries(BASIC_FUNCTIONS).map(([name, spec]) => {
        const args = Object.entries(spec.args).map(([a, s]) => `${a}${s.required ? '' : '?'}`);
        return `${name}(${args.join(', ')})`;
    }).join(' ');
}

/** @param {A2uiCatalog} catalog */
function referenceLines(catalog) {
    return [
        'Components (? optional; Express takes positional arguments in this order):',
        ...componentLines(catalog),
        'justify: start|center|end|spaceBetween|spaceAround|spaceEvenly|stretch; align: start|center|end|stretch. weight (number, inside Row/Column) by name only.',
        `Icon names: ${catalog.icons.join(' ')}`,
        `Functions: ${functionLine()}. openUrl only as a Button action. formatString interpolates \${/path} and \${fn(arg:value)}.`,
        `Limits: ${A2UI_LIMITS.componentsPerSurface} components, depth ${A2UI_LIMITS.depth}, chart ${A2UI_LIMITS.chartSeries} series x ${A2UI_LIMITS.chartPoints} points, table ${A2UI_LIMITS.tableRows} rows.`,
    ];
}

const LOOK = [
    'Look (the chat draws it; you choose components, never colours or sizes):',
    '- Card > Column. First the title: Text variant h2, sentence case, no colon. A key figure: Stat, or Text variant display.',
    '- Data: Stat for figures, KeyValue for facts, Table for rows, Chart for series, Timeline for events, Badge for a status. Never fake them with Rows of Text.',
    '- Labels and buttons: short, sentence case. Icons from the list, never emoji. Tone only where it means something (positive, negative, warning).',
    '- Images: https URLs or /api/storage/file/... exactly as given (a #focus=x,y marks the subject); never invent one. A source: a small link at the end of the card (Icon link + a borderless Button with openUrl).',
    '- Crop like a person: focus where faces or the subject are, when you know it; aspect shapes the frame.',
    '- Show each fact once: a Timeline OR a list per day, not both; no heading that repeats the card title.',
    '- Table and Chart: set locale to the language you answer in (nl-NL, en-GB); give numbers as numbers, percentages as fractions (0.25), and the unit of a Chart.',
    '- Change an existing surface only when the person asks to change that same thing; a new question gets a new surface.',
];

/** @type {Map<string, string>} */
const cache = new Map();

/**
 * @param {string} key
 * @param {() => string} build
 */
function cached(key, build) {
    const hit = cache.get(key);
    if (hit) return hit;
    const text = build();
    cache.set(key, text);
    return text;
}

const JSON_EXAMPLE = `[{"version":"1.0","createSurface":{"surfaceId":"sales_q3","catalogId":"${BEEFLOW_CATALOG_ID}","components":[`
    + '{"id":"root","component":"Card","child":"col"},{"id":"col","component":"Column","children":["title","total","ok"]},'
    + '{"id":"title","component":"Text","text":"Sales Q3","variant":"h2"},'
    + '{"id":"total","component":"Stat","label":"Revenue","value":{"@call":"formatCurrency","args":{"value":{"@path":"/total"},"currency":"EUR"}},"delta":"+8%","trend":"up"},'
    + '{"id":"ok_label","component":"Text","text":"Send report"},'
    + '{"id":"ok","component":"Button","child":"ok_label","variant":"primary","action":{"event":{"name":"send_report","context":{"total":{"@path":"/total"}}}}}],'
    + '"dataModel":{"total":48200}}}]';

/**
 * The catalogue as A2UI JSON envelopes. No catalogId: the basic catalogue, as before.
 * @param {{ catalogId?: string }} [options]
 * @returns {string}
 */
export function a2uiCatalogPrompt(options = {}) {
    const catalog = a2uiCatalogFor(options.catalogId ?? BASIC_CATALOG_ID);
    if (!catalog || catalog.id === BASIC_CATALOG_ID) return basicCatalogPrompt();
    return cached(`json:${catalog.id}`, () => [
        'A2UI v1.0. Send a JSON array of envelopes {"version":"1.0", <one of>}:',
        `- createSurface {surfaceId, catalogId:"${catalog.id}", components, dataModel?} (a new surfaceId, never reused)`,
        '- updateComponents {surfaceId, components} replaces components by id; updateDataModel {surfaceId, path?:"/a", value}; deleteSurface {surfaceId}',
        'A component is {"id","component",...props}; ids are identifiers (letters, digits, _); the top one is "root". Children are ids, never inline.',
        'Values: a literal, {"@path":"/abs"} or {"@call":"fn","args":{...}}. children: ["a","b"] or {"componentId":"row","path":"/items"} (paths without / are relative to the item).',
        'action: {"event":{"name":"x","context":{"k":{"@path":"/form/k"}}}} reaches you as the person\'s next message; {"functionCall":{"@call":"openUrl","args":{"url":"https://..."}}} opens a link.',
        'Inputs bind value to a path; "@checks":[{"condition":{"@call":"required","args":{"value":{"@path":"/form/x"}}},"message":"..."}].',
        ...referenceLines(catalog),
        ...LOOK,
        'Example:',
        JSON_EXAMPLE,
    ].join('\n'));
}

const EXPRESS_EXAMPLES = [
    'Example, a card with figures:',
    'surface("weather_ams")',
    '$/now = {temp: 14, feels: 12}',
    'root = Card(Column([title, Row([now, wind]), Text("Dry until 18:00", "caption")]))',
    'title = Text("Weather in Amsterdam", "h2")',
    'now = Stat("Now", formatNumber($/now/temp, 0), "°C", icon="cloudSun")',
    'wind = Stat("Wind", "5", "Bft", icon="wind")',
    'Example, a table and a form that answers you:',
    '$/rows = [{name: "Acme", amount: 1200}, {name: "Globex", amount: 860}]',
    '$/form/note = ""',
    'root = Card(Column([Text("Open invoices", "h2"), table, note, send]))',
    'table = Table([{key: "name", label: "Customer"}, {key: "amount", label: "Amount", align: "end", format: "currency"}], $/rows, currency="EUR")',
    'note = TextField("Note", $/form/note, [?required("Write a note.")])',
    'send = Button(Text("Send reminder"), "primary", Event("send_reminder", {note: $/form/note}))',
];

/**
 * The catalogue in Express, the compact text form compileA2uiExpress reads (show_ui's `express`).
 * @param {{ catalogId?: string }} [options]  default the Bee Flow catalogue
 * @returns {string}
 */
export function a2uiExpressPrompt(options = {}) {
    const catalog = a2uiCatalogFor(options.catalogId ?? BEEFLOW_CATALOG_ID) || /** @type {A2uiCatalog} */ (a2uiCatalogFor(BEEFLOW_CATALOG_ID));
    return cached(`express:${catalog.id}`, () => [
        'Write the interface in A2UI Express, one statement per line:',
        '- surface("order_42") names a new surface (letters, digits, _). Leave it out for a fresh one. To change a surface you showed before, start with its surface("id") and write only what changes.',
        '- $/path = value fills the data model: "text", 12.5, true, null, [..], {key: value}.',
        '- name = Component(args) declares a component; the name is its id, "root" is the top one. A child is a name or an inline call: Card(Column([title, Text("Hi")])).',
        '- Arguments: positional in signature order, or name=value; _ skips an optional one.',
        '- $/abs/path binds a value; _template($/items, row) repeats row for each item, and row reads the item with $field (no slash).',
        '- Function calls: formatCurrency($/total, "EUR"), formatString("Hi ${/user/name}").',
        '- Actions: Event("name", {key: $/form/key}) reaches you as the person\'s next message; openUrl("https://...") opens a link.',
        '- Inputs: bind value to a path; checks as the last argument: [?required("Enter a name."), ?email].',
        '- Strings: "..." (\\n \\" escapes), """multi-line""", r"raw". Comments: # or //.',
        ...referenceLines(catalog),
        ...LOOK,
        ...EXPRESS_EXAMPLES,
    ].join('\n'));
}
