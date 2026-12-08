// @typecheck strict
/**
 * A2UI: the Bee Flow catalogue (BEEFLOW_CATALOG_ID) as data: the basic catalogue plus components for data the
 * person scans (Stat, KeyValue, Table, Chart, Timeline, Badge, Callout, Progress, Avatar), more Text variants, a crop
 * for Image (focus, aspect) and more icon names. The chat owns the look: the AI says what to show, never how it is drawn.
 *
 * HtmlFrame and McpApp (a sandboxed HTML frame, an MCP App view) are in the catalogue too, but only a validation
 * run with `allowHtml: true` accepts them: the server builds those surfaces itself (show_visual, MCP Apps), never
 * from the AI's own A2UI. HTML_COMPONENT_NAMES lists them.
 *
 * a2uiCatalogFor(catalogId) is the catalogue a surface is checked against: the basic one, the Bee Flow one, or
 * null for any other id (UNSUPPORTED).
 */

import { A2UI_ICON_NAMES, BASIC_CATALOG, BASIC_COMPONENTS, component } from './catalog.mjs';
import { IMAGE_ASPECTS } from './imageFrame.mjs';
import { BEEFLOW_CATALOG_ID } from './limits.mjs';

/** @typedef {import('./catalog.mjs').A2uiCatalog} A2uiCatalog */
/** @typedef {import('./catalog.mjs').A2uiComponentSpec} A2uiComponentSpec */

/** The icon names the Bee Flow catalogue adds to the basic ones. */
const EXTRA_ICON_NAMES = [
    'sun', 'moon', 'cloud', 'cloudSun', 'cloudRain', 'cloudSnow', 'cloudLightning', 'cloudFog', 'wind', 'thermometer', 'droplet',
    'umbrella', 'trendingUp', 'trendingDown', 'building', 'globe', 'link', 'clock', 'euro', 'chart', 'user', 'users', 'briefcase',
    'mapPin', 'car', 'plane', 'train', 'food', 'heart',
];

/** Every icon name an Icon (or a Stat or Timeline item) may show in the Bee Flow catalogue. */
export const BEEFLOW_ICON_NAMES = Object.freeze([...A2UI_ICON_NAMES, ...EXTRA_ICON_NAMES]);

/** The tones of Badge and Callout: the renderer draws them as text and outline colour, never as a coloured fill. */
export const BEEFLOW_TONES = Object.freeze(['neutral', 'positive', 'negative', 'warning', 'info']);

/** The components only a validation run with allowHtml accepts. */
export const HTML_COMPONENT_NAMES = Object.freeze(['HtmlFrame', 'McpApp']);

const TONE = { kind: /** @type {const} */ ('enum'), values: BEEFLOW_TONES, description: 'colour of text and outline, default neutral' };

/** @type {Readonly<Record<string, A2uiComponentSpec>>} */
const EXTRA_COMPONENTS = Object.freeze({
    Stat: component('a key figure with its label', {
        label: { kind: 'string', required: true, description: 'what the figure is, sentence case' },
        value: { kind: 'string', required: true, description: 'the figure' },
        unit: { kind: 'string', description: 'unit after the value, such as °C or %' },
        delta: { kind: 'string', description: 'change, such as +4% or -2' },
        trend: { kind: 'enum', values: ['up', 'down', 'flat'], description: 'direction of the change' },
        icon: { kind: 'icon', description: 'an icon name' },
    }),
    KeyValue: component('label and value pairs', {
        items: { kind: 'keyValueItems', required: true, description: '[{label, value}] or a {"@path"} to such a list' },
    }),
    Badge: component('a small label', {
        text: { kind: 'string', required: true, description: 'the text' },
        tone: TONE,
    }),
    Callout: component('a note that stands out', {
        text: { kind: 'string', required: true, description: 'the text' },
        title: { kind: 'string', description: 'a short title' },
        tone: TONE,
    }),
    Progress: component('a progress bar', {
        value: { kind: 'fraction', required: true, description: 'a number from 0 to 1' },
        label: { kind: 'string', description: 'label' },
    }),
    Avatar: component('a person or organisation', {
        name: { kind: 'string', required: true, description: 'the name (initials are shown without url)' },
        url: { kind: 'mediaUrl', description: 'picture URL' },
    }),
    Table: component('a table of rows', {
        columns: { kind: 'tableColumns', required: true, description: '[{key, label, align?: start|end, format?: text|number|currency|date|percent (a fraction: 0.25 = 25%)}]' },
        rows: { kind: 'tableRows', required: true, description: '[{<key>: value}] or a {"@path"} to such a list' },
        caption: { kind: 'string', description: 'caption' },
        currency: { kind: 'string', description: 'ISO 4217 code for format currency, such as EUR' },
        locale: { kind: 'literalString', description: 'language of the conversation as a BCP-47 tag (nl-NL, en-GB): numbers and dates are written that way' },
    }),
    Chart: component('a chart', {
        kind: { kind: 'enum', required: true, values: ['bar', 'line', 'area', 'pie', 'donut'], description: 'chart type' },
        labels: { kind: 'chartLabels', required: true, description: 'string[] or a {"@path"}' },
        series: { kind: 'chartSeries', required: true, description: '[{name, values: number[] or {"@path"}}]' },
        unit: { kind: 'string', description: 'unit of the values, shown once (k€, %, visitors)' },
        stacked: { kind: 'literalBoolean', description: 'stack the series' },
        locale: { kind: 'literalString', description: 'language of the conversation as a BCP-47 tag (nl-NL, en-GB): numbers and dates are written that way' },
    }),
    Timeline: component('events in time order', {
        items: { kind: 'timelineItems', required: true, description: '[{time, title, text?, icon?}] or a {"@path"}' },
    }),
    HtmlFrame: component('sandboxed HTML (server only)', {
        title: { kind: 'string', required: true, description: 'title' },
        html: { kind: 'html', required: true, description: 'the HTML document' },
        height: { kind: 'literalNumber', description: 'height in pixels' },
    }),
    McpApp: component('an MCP App view (server only)', {
        title: { kind: 'string', required: true, description: 'title' },
        html: { kind: 'html', required: true, description: 'the view HTML' },
        serverName: { kind: 'literalString', required: true, description: 'the MCP server' },
        resourceUri: { kind: 'literalString', required: true, description: 'the ui:// resource' },
        toolName: { kind: 'literalString', required: true, description: 'the tool whose result it shows' },
        toolInput: { kind: 'jsonObject', description: 'the tool call arguments' },
        toolResult: { kind: 'jsonObject', description: 'the tool result' },
    }),
});

const TEXT = component('text, simple Markdown', {
    text: { kind: 'string', required: true, description: 'the text' },
    variant: { kind: 'enum', values: ['display', 'h1', 'h2', 'h3', 'body', 'label', 'caption'], description: 'style, default body' },
});

/** The basic Image's properties without weight: component() adds it last, after the crop. */
const BASIC_IMAGE_PROPS = Object.fromEntries(Object.entries(BASIC_COMPONENTS.Image.props).filter(([p]) => p !== 'weight'));

/** The basic Image with a crop: where a cover image is cut (./imageFrame.mjs) and the shape of its frame. */
const IMAGE = component(BASIC_COMPONENTS.Image.description, {
    ...BASIC_IMAGE_PROPS,
    focus: { kind: 'imageFocus', description: 'what stays in view when the image is cropped' },
    aspect: { kind: 'enum', values: IMAGE_ASPECTS, description: 'frame shape, width:height' },
});

/**
 * Every component of the Bee Flow catalogue: the basic ones (Text with more variants, Image with a crop) and the
 * extras.
 * @type {Readonly<Record<string, A2uiComponentSpec>>}
 */
export const BEEFLOW_COMPONENTS = Object.freeze({ ...BASIC_COMPONENTS, Text: TEXT, Image: IMAGE, ...EXTRA_COMPONENTS });

/** The component names, basic first. */
export const BEEFLOW_COMPONENT_NAMES = Object.freeze(Object.keys(BEEFLOW_COMPONENTS));

/** The names the Bee Flow catalogue adds to the basic one. */
export const BEEFLOW_EXTRA_COMPONENT_NAMES = Object.freeze(Object.keys(EXTRA_COMPONENTS));

/** @type {A2uiCatalog} */
export const BEEFLOW_CATALOG = Object.freeze({
    id: BEEFLOW_CATALOG_ID, components: BEEFLOW_COMPONENTS, names: BEEFLOW_COMPONENT_NAMES, icons: BEEFLOW_ICON_NAMES,
});

/**
 * The catalogue with this id, or null when Bee Flow does not draw it.
 * @param {unknown} catalogId
 * @returns {A2uiCatalog | null}
 */
export function a2uiCatalogFor(catalogId) {
    if (catalogId === BEEFLOW_CATALOG_ID) return BEEFLOW_CATALOG;
    if (catalogId === BASIC_CATALOG.id) return BASIC_CATALOG;
    return null;
}
