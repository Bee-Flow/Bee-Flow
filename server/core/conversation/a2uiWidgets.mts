/**
 * a2uiWidgets.mts: the domain widget tools. Instead of drawing a surface component by component with `show_ui`,
 * the model fills in a small, flat form (a forecast, a table, a chart, key figures, a record, a list, a
 * comparison, a timeline, a gallery) and the server compiles it into A2UI v1.0 messages on the Bee Flow catalogue
 * with a fixed template. The look is ours, the model only supplies the content: weak models get it right, strong
 * ones need fewer tokens.
 *
 * This module holds the tool definitions, `compileWidget` (input -> messages) and `executeA2uiWidget`, which
 * validates the messages against the conversation's surfaces and returns the show_ui result shape.
 *
 * Every schema is strict-friendly (all fields required, `null` for "none", no unions, no recursion, `maxItems` on
 * every array) so providers that enforce strict function schemas accept it. Every widget also takes `actions`
 * (buttons that send the user's next message back) and `replaceSurfaceId` (update an earlier widget instead of
 * drawing a new one).
 */
import type { A2uiMessage, A2uiState } from '../../shared/a2ui/index.mjs';
import { liveSurface, validateA2uiMessages, applyA2uiMessages, emptyA2uiState } from '../../shared/a2ui/index.mjs';
import type { A2uiTurn } from './a2uiTool.mts';
import { SHOW_UI_NOTE, freeSurfaceId, widgetMessages, readSources, WidgetInputError, type Obj, type Widget } from './a2uiWidgetKit.mts';
import { tableWidget, chartWidget, statsWidget, timelineWidget } from './a2uiWidgetData.mts';
import { forecastWidget, recordWidget, listWidget, comparisonWidget, galleryWidget } from './a2uiWidgetCards.mts';

type Schema = Record<string, unknown>;

const S: Schema = { type: 'string' };
const SN: Schema = { type: ['string', 'null'] };
const strict = (properties: Record<string, Schema>): Schema => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const arrayOf = (items: Schema, maxItems: number, description?: string): Schema => ({ type: 'array', items, maxItems, ...(description ? { description } : {}) });
const text = (description: string, nullable = false): Schema => ({ ...(nullable ? SN : S), description });

const ACTIONS = arrayOf(strict({
    label: text('button text'), event: text('short snake_case event name sent back to you'), primary: { type: 'boolean' },
}), 4, 'Buttons for an obvious next step, or an empty array.');
const REPLACE = text('surfaceId of an earlier widget of this kind to update instead of drawing a new one, or null', true);
const ICON = text('icon name: sun, moon, cloud, cloudSun, cloudRain, cloudSnow, cloudLightning, cloudFog, wind');

const SOURCES = arrayOf(strict({ label: text('the site or document name'), url: text('https URL') }), 3, 'Where the content comes from, shown as a small link at the end of the card, or an empty array.');
const LOCALE = text('the language you answer in as a BCP-47 tag (nl-NL, en-GB): numbers and dates are written that way', true);

const withCommon = (properties: Record<string, Schema>): Schema => strict({ ...properties, sources: SOURCES, actions: ACTIONS, replaceSurfaceId: REPLACE });

interface WidgetSpec {
    name: string;
    surface: string;
    description: string;
    properties: Record<string, Schema>;
    build: (input: Obj) => Widget;
}

const SPECS: WidgetSpec[] = [
    {
        name: 'show_forecast', surface: 'forecast', build: forecastWidget,
        description: 'Show a weather forecast as a card: the current conditions, the next hours and the coming days. Give values with their unit as text ("7 °C", "12 km/h").',
        properties: {
            place: S, updated: text('when the data is from, or null', true),
            current: strict({ temperature: text('only the value with its unit, e.g. "8 °C"'), condition: S, icon: ICON, feelsLike: text('e.g. "Feels like 5 °C"', true), wind: text('e.g. "Wind 12 km/h NW"', true), precipitation: text('e.g. "2 mm"', true) }),
            hours: arrayOf(strict({ time: S, temperature: S, icon: ICON }), 24, 'the next hours, or an empty array'),
            days: arrayOf(strict({
                day: text('e.g. "Mon 7 Dec"'), low: text('e.g. "6 °C"'), high: text('e.g. "8 °C"'), icon: ICON, summary: text('the weather in two or three words, e.g. "Light rain"'),
                precipitation: text('e.g. "3 mm", or null', true), wind: text('in one form for every day, e.g. "Bft 4", or null', true),
            }), 14, 'the coming days'),
        },
    },
    {
        name: 'show_table', surface: 'table', build: tableWidget,
        description: 'Show tabular data as a table: one array per row, values in the order of the columns.',
        properties: {
            title: S, caption: text('a note under the table, or null', true),
            columns: arrayOf(strict({ key: text('short unique key'), label: S, align: text('start or end'), format: text('text, number, currency, date or percent (percent values as a fraction: 0.25 = 25%)') }), 12),
            rows: arrayOf(arrayOf({ type: ['string', 'number'] }, 12), 100, 'numbers as numbers (1234.5, a percentage as a fraction 0.0079), so they are written in the reader\'s locale'),
            currency: text('ISO code for currency columns, or null', true), locale: LOCALE,
        },
    },
    {
        name: 'show_chart', surface: 'chart', build: chartWidget,
        description: 'Show numbers as a chart (bar, line, area, pie or donut): one label per point and one or more series with one value per label.',
        properties: {
            title: S, kind: text('bar, line, area, pie or donut'), labels: arrayOf(S, 120),
            series: arrayOf(strict({ name: S, values: arrayOf({ type: 'number' }, 120) }), 8),
            unit: text('unit of the values (k€, %, visitors); null only for plain counts', true), note: text('a note under the chart, or null', true), locale: LOCALE,
        },
    },
    {
        name: 'show_stats', surface: 'stats', build: statsWidget,
        description: 'Show a few key figures at a glance, each with an optional unit and change.',
        properties: {
            title: S,
            stats: arrayOf(strict({ label: S, value: S, unit: SN, delta: text('change, e.g. "+4,2%"', true), trend: text('up, down, flat or null', true) }), 8),
        },
    },
    {
        name: 'show_record', surface: 'record', build: recordWidget,
        description: 'Show one thing as a card: a person, company, product, place or contact, with facts, labels and links.',
        properties: {
            title: S, subtitle: SN, imageUrl: text('https URL or /api/... path exactly as given, or null', true),
            badges: arrayOf(S, 6, 'short labels'), fields: arrayOf(strict({ label: S, value: S }), 20),
            links: arrayOf(strict({ label: S, url: text('https URL') }), 5),
        },
    },
    {
        name: 'show_list', surface: 'list', build: listWidget,
        description: 'Show a list of items (results, options, products, places), each with a title, optional details, picture and badge.',
        properties: {
            title: S,
            items: arrayOf(strict({ title: S, subtitle: SN, meta: text('e.g. price or distance', true), imageUrl: text('https URL or /api/... path exactly as given, or null', true), badge: SN }), 15),
        },
    },
    {
        name: 'show_comparison', surface: 'comparison', build: comparisonWidget,
        description: 'Compare two to four options side by side, with criteria as rows (one value per option, in the order of the options) and an optional recommendation.',
        properties: {
            title: S,
            options: arrayOf(strict({ name: S, imageUrl: text('https URL or /api/... path exactly as given, or null', true), subtitle: SN, highlights: arrayOf(S, 5) }), 4),
            criteria: arrayOf(strict({ label: S, values: arrayOf(S, 4) }), 12),
            recommendation: text('your advice in a sentence, or null', true),
        },
    },
    {
        name: 'show_timeline', surface: 'timeline', build: timelineWidget,
        description: 'Show events in time order: an itinerary, a schedule, an agenda, a history.',
        properties: { title: S, events: arrayOf(strict({ time: S, title: S, detail: SN, icon: text('an icon name or null', true) }), 30) },
    },
    {
        name: 'show_gallery', surface: 'gallery', build: galleryWidget,
        description: 'Show pictures, e.g. image search results. Give each url exactly as the search returned it.',
        properties: { title: S, images: arrayOf(strict({ url: text('https URL or /api/... path, exactly as given'), caption: SN, sourceUrl: text('https URL of the page it came from, or null', true) }), 12) },
    },
];

const BY_NAME = new Map(SPECS.map((s) => [s.name, s]));

const WIDGET_NOTE = 'Prefer a widget tool over show_ui whenever one fits: it needs no layout from you. Put the sources in `sources`, not as a list in your text. Use replaceSurfaceId only when the person asks to change that same widget; a new question gets a new widget.';

export const WIDGET_TOOL_NAMES: readonly string[] = SPECS.map((s) => s.name);

export function isWidgetTool(name: unknown): boolean {
    return typeof name === 'string' && BY_NAME.has(name);
}

export function widgetToolDefs() {
    return SPECS.map((s) => ({
        type: 'function',
        function: {
            name: s.name,
            description: `${s.description} The result is drawn as a card in the chat; do not repeat its content in text, and keep your own text to one or two sentences. ${WIDGET_NOTE}`,
            parameters: withCommon(s.properties),
        },
    }));
}

export type WidgetCompiled = { messages: A2uiMessage[], surfaceId: string } | { error: string };

/** The messages of a widget call, not yet validated; an error text for the model when the input cannot be used. */
export function compileWidget(toolName: string, args: unknown, state: A2uiState): WidgetCompiled {
    const spec = BY_NAME.get(toolName);
    if (!spec) return { error: `Unknown widget tool ${toolName}.` };
    if (!args || typeof args !== 'object' || Array.isArray(args)) return { error: `${toolName} needs an object with the fields of its schema.` };
    const input = args as Obj;
    const replace = typeof input.replaceSurfaceId === 'string' ? input.replaceSurfaceId.trim() : '';
    if (replace && !liveSurface(state, replace)) {
        return { error: `replaceSurfaceId "${replace}" is not a surface shown in this conversation; use null to draw a new ${spec.surface}.` };
    }
    try {
        const surfaceId = replace || freeSurfaceId(spec.surface, (id) => Object.hasOwn(state.surfaces, id));
        const widget = spec.build(input);
        widget.appendSources(readSources(input.sources));
        return { messages: widgetMessages(widget, surfaceId, !!replace), surfaceId };
    } catch (err) {
        if (err instanceof WidgetInputError) return { error: `${toolName}: ${err.message}` };
        throw err;
    }
}

/** Alias for loaders that look up tool definitions by name. */
export const a2uiWidgetToolDefs = widgetToolDefs;

/**
 * The executor of a widget tool: the show_ui result shape on success, `error` (and `errors`) on failure. At the
 * surface cap a new widget retires the oldest surface (`retired`), so a long chat keeps showing widgets.
 */
export function executeA2uiWidget(toolName: string, args: unknown, context?: { a2ui?: A2uiTurn | null }) {
    const turn = context?.a2ui;
    const state = turn ? turn.getState() : emptyA2uiState();
    const compiled = compileWidget(toolName, args, state);
    if ('error' in compiled) return { error: compiled.error };
    const checked = validateA2uiMessages(compiled.messages, { state, allowV09: false, retireOldest: true });
    if (!checked.ok) {
        return { error: `The interface was not shown: it did not pass validation. Fix the listed paths and call ${toolName} again with the corrected input.`, errors: checked.errors };
    }
    turn?.setState(applyA2uiMessages(state, checked.messages));
    return {
        _action: 'a2ui', _messages: checked.messages, shown: true, surfaceIds: [compiled.surfaceId], note: SHOW_UI_NOTE,
        ...(checked.retired.length ? { retired: checked.retired } : {}),
    };
}
