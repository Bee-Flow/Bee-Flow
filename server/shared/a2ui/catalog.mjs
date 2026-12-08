// @typecheck strict
/**
 * A2UI: the basic catalogue v1 (https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json) as data.
 *
 * BASIC_COMPONENTS   every component with its properties: the kind of each (what the validator accepts and how the
 *                    renderer reads it), whether it is required, the enum values. `checkable` components take
 *                    `@checks`; `input` components write what the person enters to the path bound to `value`.
 * BASIC_FUNCTIONS    every function with its arguments, return type, who may call it and whether it needs a user
 *                    gesture (openUrl). `@index` is the protocol's system function, listed here too.
 * A2UI_ICON_NAMES    the icon names an Icon may show.
 * BASIC_CATALOG      the three as one A2uiCatalog (catalogBeeflow.mjs has the Bee Flow one, catalogPrompt.mjs the AI's
 *                    reference).
 *
 * Property kinds:
 *   string number boolean stringList value   Dynamic*: a literal, {"@path": ...} or {"@call": ...}
 *   mediaUrl dateTime                         a DynamicString whose literal must be an allowed media URL / ISO date
 *   componentId childList                     references to other components (childList: ids or a template)
 *   enum                                      one of `values`
 *   literalNumber literalInteger literalBoolean   a plain JSON literal, never bound
 *   action tabs options icon                  the catalogue's structured properties
 *   fraction keyValueItems tableColumns tableRows chartLabels chartSeries timelineItems html literalString jsonObject
 *   imageFocus                                the Bee Flow catalogue's own (validateBeeflow.mjs)
 */

import { BASIC_CATALOG_ID } from './limits.mjs';

/**
 * @typedef {'string' | 'number' | 'boolean' | 'stringList' | 'value' | 'mediaUrl' | 'dateTime' | 'componentId' | 'childList'
 *   | 'enum' | 'literalNumber' | 'literalInteger' | 'literalBoolean' | 'action' | 'tabs' | 'options' | 'icon'
 *   | 'fraction' | 'keyValueItems' | 'tableColumns' | 'tableRows' | 'chartLabels' | 'chartSeries' | 'timelineItems' | 'html'
 *   | 'literalString' | 'jsonObject' | 'imageFocus'} A2uiPropKind
 */
/** @typedef {{ kind: A2uiPropKind, required?: boolean, values?: readonly string[], min?: number, description: string }} A2uiPropSpec */
/** @typedef {{ id: string, components: Readonly<Record<string, A2uiComponentSpec>>, names: readonly string[], icons: readonly string[] }} A2uiCatalog */
/** @typedef {{ description: string, props: Readonly<Record<string, A2uiPropSpec>>, checkable: boolean, input: boolean }} A2uiComponentSpec */
/** @typedef {'value' | 'string' | 'number' | 'boolean' | 'literalNumber' | 'literalInteger' | 'pattern' | 'url' | 'booleanList'} A2uiArgKind */
/** @typedef {{ kind: A2uiArgKind, required?: boolean, description: string }} A2uiArgSpec */
/** @typedef {'string' | 'number' | 'boolean' | 'array' | 'object' | 'validationResult' | 'any' | 'void'} A2uiReturnType */
/**
 * @typedef {{
 *   description: string,
 *   args: Readonly<Record<string, A2uiArgSpec>>,
 *   oneOfRequired?: readonly string[],
 *   returns: A2uiReturnType,
 *   allowedCallers: 'rendererOnly' | 'agentOnly' | 'rendererOrAgent',
 *   requiresUserActivation: boolean,
 *   system?: boolean,
 * }} A2uiFunctionSpec
 */

/** The icon names of the basic catalogue (camelCase; the renderer maps them to its own icon set). */
export const A2UI_ICON_NAMES = Object.freeze([
    'accountCircle', 'add', 'arrowBack', 'arrowForward', 'attachFile', 'calendarToday', 'call', 'camera', 'check', 'close',
    'delete', 'download', 'edit', 'event', 'error', 'fastForward', 'favorite', 'favoriteOff', 'folder', 'help', 'home',
    'info', 'locationOn', 'lock', 'lockOpen', 'mail', 'menu', 'moreVert', 'moreHoriz', 'notificationsOff', 'notifications',
    'pause', 'payment', 'person', 'phone', 'photo', 'play', 'print', 'refresh', 'rewind', 'search', 'send', 'settings',
    'share', 'shoppingCart', 'skipNext', 'skipPrevious', 'star', 'starHalf', 'starOff', 'stop', 'upload', 'visibility',
    'visibilityOff', 'volumeDown', 'volumeMute', 'volumeOff', 'volumeUp', 'warning',
]);

/** @type {A2uiPropSpec} */
const WEIGHT = { kind: 'literalNumber', description: 'flex-grow inside a Row or Column' };
const JUSTIFY = Object.freeze(['start', 'center', 'end', 'spaceBetween', 'spaceAround', 'spaceEvenly', 'stretch']);
const ALIGN = Object.freeze(['start', 'center', 'end', 'stretch']);

/**
 * @param {string} description
 * @param {Record<string, A2uiPropSpec>} props
 * @param {{ checkable?: boolean, input?: boolean }} [flags]
 * @returns {A2uiComponentSpec}
 */
export function component(description, props, flags = {}) {
    return Object.freeze({ description, props: Object.freeze({ ...props, weight: WEIGHT }), checkable: !!flags.checkable, input: !!flags.input });
}

/** @type {Readonly<Record<string, A2uiComponentSpec>>} */
export const BASIC_COMPONENTS = Object.freeze({
    Text: component('text, simple Markdown (headings with #)', {
        text: { kind: 'string', required: true, description: 'the text' },
        variant: { kind: 'enum', values: ['caption', 'body'], description: 'style, default body' },
    }),
    Image: component('an image', {
        url: { kind: 'mediaUrl', required: true, description: 'image URL' },
        description: { kind: 'string', description: 'accessibility text' },
        fit: { kind: 'enum', values: ['contain', 'cover', 'fill', 'none', 'scaleDown'], description: 'scaling, default fill' },
        variant: { kind: 'enum', values: ['icon', 'avatar', 'smallFeature', 'mediumFeature', 'largeFeature', 'header'], description: 'size, default mediumFeature' },
    }),
    Icon: component('a system icon', {
        name: { kind: 'icon', required: true, description: 'an icon name, {"svgPath": "..."} or a binding' },
    }),
    Video: component('a video player', {
        url: { kind: 'mediaUrl', required: true, description: 'video URL' },
        posterUrl: { kind: 'mediaUrl', description: 'image shown before playing' },
    }),
    AudioPlayer: component('an audio player', {
        url: { kind: 'mediaUrl', required: true, description: 'audio URL' },
        description: { kind: 'string', description: 'title or summary' },
    }),
    Row: component('horizontal layout', {
        children: { kind: 'childList', required: true, description: 'child ids or a template' },
        justify: { kind: 'enum', values: JUSTIFY, description: 'main axis, default start' },
        align: { kind: 'enum', values: ALIGN, description: 'cross axis, default stretch' },
    }),
    Column: component('vertical layout', {
        children: { kind: 'childList', required: true, description: 'child ids or a template' },
        justify: { kind: 'enum', values: JUSTIFY, description: 'main axis, default start' },
        align: { kind: 'enum', values: ALIGN, description: 'cross axis, default stretch' },
    }),
    List: component('a scrollable list', {
        children: { kind: 'childList', required: true, description: 'child ids or a template' },
        direction: { kind: 'enum', values: ['vertical', 'horizontal'], description: 'default vertical' },
        align: { kind: 'enum', values: ALIGN, description: 'cross axis, default stretch' },
    }),
    Card: component('a card around ONE child (wrap several in a Column)', {
        child: { kind: 'componentId', required: true, description: 'the one child' },
    }),
    Tabs: component('tabs, one child each', {
        tabs: { kind: 'tabs', required: true, description: '[{title, child}]' },
    }),
    Modal: component('a dialog opened by its trigger', {
        trigger: { kind: 'componentId', required: true, description: 'what opens it, usually a Button' },
        content: { kind: 'componentId', required: true, description: 'what the dialog shows' },
    }),
    Divider: component('a dividing line', {
        axis: { kind: 'enum', values: ['horizontal', 'vertical'], description: 'default horizontal' },
    }),
    Button: component('a button', {
        child: { kind: 'componentId', required: true, description: 'its label, usually a Text' },
        variant: { kind: 'enum', values: ['default', 'primary', 'borderless'], description: 'style' },
        action: { kind: 'action', required: true, description: 'what a press does' },
    }, { checkable: true }),
    TextField: component('a text input', {
        label: { kind: 'string', required: true, description: 'label' },
        value: { kind: 'string', required: true, description: 'bind to a path: {"@path":"/form/x"}' },
        placeholder: { kind: 'string', description: 'placeholder' },
        variant: { kind: 'enum', values: ['shortText', 'longText', 'number', 'obscured'], description: 'default shortText' },
    }, { checkable: true, input: true }),
    CheckBox: component('a checkbox', {
        label: { kind: 'string', required: true, description: 'label' },
        value: { kind: 'boolean', required: true, description: 'bind to a boolean path' },
    }, { checkable: true, input: true }),
    ChoicePicker: component('pick one or more options', {
        label: { kind: 'string', description: 'label' },
        variant: { kind: 'enum', values: ['multipleSelection', 'mutuallyExclusive'], description: 'default mutuallyExclusive' },
        options: { kind: 'options', required: true, description: '[{label, value}]' },
        value: { kind: 'stringList', required: true, description: 'bind to a string array path' },
        displayStyle: { kind: 'enum', values: ['checkbox', 'chips'], description: 'default checkbox' },
        filterable: { kind: 'literalBoolean', description: 'show a filter box' },
    }, { checkable: true, input: true }),
    Slider: component('a numeric slider', {
        label: { kind: 'string', description: 'label' },
        min: { kind: 'literalNumber', description: 'default 0' },
        max: { kind: 'literalNumber', required: true, description: 'maximum' },
        value: { kind: 'number', required: true, description: 'bind to a number path' },
        steps: { kind: 'literalInteger', min: 1, description: 'number of discrete steps' },
    }, { checkable: true, input: true }),
    DateTimeInput: component('a date and/or time input (ISO 8601)', {
        value: { kind: 'string', required: true, description: 'bind to a path; start with ""' },
        enableDate: { kind: 'literalBoolean', description: 'pick a date' },
        enableTime: { kind: 'literalBoolean', description: 'pick a time' },
        min: { kind: 'dateTime', description: 'earliest, ISO 8601' },
        max: { kind: 'dateTime', description: 'latest, ISO 8601' },
        label: { kind: 'string', description: 'label' },
    }, { checkable: true, input: true }),
});

/** The component names, in catalogue order. */
export const BASIC_COMPONENT_NAMES = Object.freeze(Object.keys(BASIC_COMPONENTS));

/**
 * @param {string} description
 * @param {A2uiReturnType} returns
 * @param {Record<string, A2uiArgSpec>} args
 * @param {Partial<A2uiFunctionSpec>} [extra]
 * @returns {A2uiFunctionSpec}
 */
function fn(description, returns, args, extra = {}) {
    return Object.freeze({ description, returns, args: Object.freeze(args), allowedCallers: 'rendererOnly', requiresUserActivation: false, ...extra });
}

/** @type {Readonly<Record<string, A2uiFunctionSpec>>} */
export const BASIC_FUNCTIONS = Object.freeze({
    required: fn('value is not null, empty string or empty list', 'validationResult', { value: { kind: 'value', required: true, description: 'the value' } }),
    regex: fn('value contains a match of pattern (A2UI regex dialect)', 'validationResult', {
        value: { kind: 'string', required: true, description: 'the text' },
        pattern: { kind: 'pattern', required: true, description: 'literal pattern' },
    }),
    length: fn('string length within min/max', 'validationResult', {
        value: { kind: 'string', required: true, description: 'the text' },
        min: { kind: 'literalInteger', description: 'minimum' },
        max: { kind: 'literalInteger', description: 'maximum' },
    }, { oneOfRequired: ['min', 'max'] }),
    numeric: fn('number within min/max', 'validationResult', {
        value: { kind: 'number', required: true, description: 'the number' },
        min: { kind: 'literalNumber', description: 'minimum' },
        max: { kind: 'literalNumber', description: 'maximum' },
    }, { oneOfRequired: ['min', 'max'] }),
    email: fn('value is an e-mail address', 'validationResult', { value: { kind: 'string', required: true, description: 'the text' } }),
    formatString: fn('interpolates ${...} expressions', 'string', { value: { kind: 'string', required: true, description: 'template' } }),
    formatNumber: fn('formats a number for the locale', 'string', {
        value: { kind: 'number', required: true, description: 'the number' },
        decimals: { kind: 'number', description: 'fraction digits' },
        grouping: { kind: 'boolean', description: 'thousands separators, default true' },
    }),
    formatCurrency: fn('formats an amount of money', 'string', {
        value: { kind: 'number', required: true, description: 'the amount' },
        currency: { kind: 'string', required: true, description: 'ISO 4217 code such as EUR' },
        decimals: { kind: 'number', description: 'fraction digits' },
        grouping: { kind: 'boolean', description: 'thousands separators, default true' },
    }),
    formatDate: fn('formats an ISO 8601 date with a TR35 pattern', 'string', {
        value: { kind: 'value', required: true, description: 'ISO 8601 date or time' },
        format: { kind: 'string', required: true, description: "pattern such as 'd MMM yyyy HH:mm'" },
    }),
    pluralize: fn('picks the plural form for a count', 'string', {
        value: { kind: 'number', required: true, description: 'the count' },
        zero: { kind: 'string', description: 'zero form' },
        one: { kind: 'string', description: 'singular' },
        two: { kind: 'string', description: 'dual' },
        few: { kind: 'string', description: 'few form' },
        many: { kind: 'string', description: 'many form' },
        other: { kind: 'string', required: true, description: 'general plural' },
    }),
    calculate: fn('the number a formula gives over named values (+ - * / ^, parentheses, round, min, max, pow, sqrt, abs); none when it has no number', 'number', {
        formula: { kind: 'string', required: true, description: "arithmetic over the names of values, such as 'price * qty'" },
        values: { kind: 'value', required: true, description: 'the named inputs: {"price": {"@path": "/in/price"}}' },
    }),
    openUrl: fn('opens an http(s) or mailto URL; only as a Button action.functionCall', 'void', {
        url: { kind: 'url', required: true, description: 'the URL' },
    }, { requiresUserActivation: true }),
    and: fn('all values true', 'boolean', { values: { kind: 'booleanList', required: true, description: 'at least 2' } }),
    or: fn('any value true', 'boolean', { values: { kind: 'booleanList', required: true, description: 'at least 2' } }),
    not: fn('negation', 'boolean', { value: { kind: 'boolean', required: true, description: 'the value' } }),
    '@index': fn('0-based index of the template item', 'number', { offset: { kind: 'number', description: 'added to the index' } }, { system: true, allowedCallers: 'rendererOrAgent' }),
});

/** @type {A2uiCatalog} */
export const BASIC_CATALOG = Object.freeze({ id: BASIC_CATALOG_ID, components: BASIC_COMPONENTS, names: BASIC_COMPONENT_NAMES, icons: A2UI_ICON_NAMES });
