// @typecheck strict
/**
 * A2UI: the basic catalogue's reference for the AI, as JSON envelopes (catalogPrompt.mjs has the Bee Flow one and
 * Express). Kept as it was before the Bee Flow catalogue, for callers that draw the basic catalogue only.
 */

import { A2UI_ICON_NAMES, BASIC_COMPONENTS, BASIC_COMPONENT_NAMES, BASIC_FUNCTIONS } from './catalog.mjs';
import { A2UI_LIMITS, BASIC_CATALOG_ID } from './limits.mjs';

/** @typedef {import('./catalog.mjs').A2uiPropKind} A2uiPropKind */
/** @typedef {import('./catalog.mjs').A2uiArgKind} A2uiArgKind */

/** @type {Partial<Record<A2uiPropKind, string>>} */
const KIND_LABEL = {
    string: 'S', number: 'N', boolean: 'B', stringList: 'S[]', value: 'V', mediaUrl: 'url', dateTime: 'S(ISO)', componentId: 'id',
    childList: 'children', enum: '', literalNumber: 'number', literalInteger: 'int', literalBoolean: 'true|false', action: 'action',
    tabs: '[{title:S,child:id}]', options: '[{label:S,value:"lit"}]', icon: 'iconName|{svgPath:S}',
};

/** @type {Record<A2uiArgKind, string>} */
const ARG_LABEL = {
    value: 'V', string: 'S', number: 'N', boolean: 'B', literalNumber: 'number', literalInteger: 'int', pattern: '"regex"', url: 'S', booleanList: '[B,B,...]',
};

/** One line per component: `Name: prop*:kind, ...` (* = required); components with the same properties share a line. */
function componentLines() {
    /** @type {Map<string, string[]>} */
    const byProps = new Map();
    for (const name of BASIC_COMPONENT_NAMES) {
        const spec = BASIC_COMPONENTS[name];
        const props = Object.entries(spec.props).filter(([p]) => p !== 'weight').map(([p, s]) => {
            const label = s.kind === 'enum' ? (s.values || []).join('|') : KIND_LABEL[s.kind];
            return `${p}${s.required ? '*' : ''}:${label}`;
        });
        const key = `${spec.checkable ? ' (@checks)' : ''}: ${props.join(', ')}`;
        byProps.set(key, [...(byProps.get(key) || []), name]);
    }
    return [...byProps].map(([props, names]) => `${names.join(', ')}${props}`);
}

function functionLines() {
    return Object.entries(BASIC_FUNCTIONS).map(([name, spec]) => {
        const args = Object.entries(spec.args).map(([a, s]) => `${a}${s.required ? '*' : ''}:${ARG_LABEL[s.kind]}`);
        const either = spec.oneOfRequired ? `, ${spec.oneOfRequired.join(' or ')} needed` : '';
        return `${name}(${args.join(', ')}) -> ${spec.returns}${either}`;
    });
}

const CARD_EXAMPLE = `[{"version":"1.0","createSurface":{"surfaceId":"order_1","catalogId":"${BASIC_CATALOG_ID}","components":[`
    + '{"id":"root","component":"Card","child":"col"},{"id":"col","component":"Column","children":["title","total"]},'
    + '{"id":"title","component":"Text","text":"## Order 1042"},'
    + '{"id":"total","component":"Text","text":{"@call":"formatCurrency","args":{"value":{"@path":"/total"},"currency":"EUR"}}}],'
    + '"dataModel":{"total":129.5}}}]';

const FORM_EXAMPLE = `[{"version":"1.0","createSurface":{"surfaceId":"signup","catalogId":"${BASIC_CATALOG_ID}","components":[`
    + '{"id":"root","component":"Column","children":["email","send"]},'
    + '{"id":"email","component":"TextField","label":"E-mail","value":{"@path":"/form/email"},'
    + '"@checks":[{"condition":{"@call":"email","args":{"value":{"@path":"/form/email"}}},"message":"Enter a valid e-mail address."}]},'
    + '{"id":"send_label","component":"Text","text":"Send"},'
    + '{"id":"send","component":"Button","child":"send_label","variant":"primary","action":{"event":{"name":"submit_signup",'
    + '"userMessage":"Sent the sign-up form","context":{"email":{"@path":"/form/email"}}}}}],"dataModel":{"form":{"email":""}}}}]';

/** @type {string | null} */
let promptCache = null;

/**
 * The basic catalogue's reference (A2UI JSON envelopes), for a tool description.
 * @returns {string}
 */
export function basicCatalogPrompt() {
    if (promptCache) return promptCache;
    promptCache = [
        'A2UI v1.0, basic catalogue. Send a JSON array of envelopes; each is {"version":"1.0", <one of>}:',
        `- createSurface {surfaceId, catalogId:"${BASIC_CATALOG_ID}", components?, dataModel?, sendDataModel?} (new id only; ids are never reused)`,
        '- updateComponents {surfaceId, components} adds or fully replaces components by id',
        '- updateDataModel {surfaceId, path?:"/a/b" (default "/"), value} (null value deletes)',
        '- deleteSurface {surfaceId}',
        'Components are a flat list {"id","component",...props}; ids are identifiers (letters, digits, _; no -); one must be "root". Children are referenced by id, never inline.',
        'Values: S/N/B/V = a literal, {"@path":"/abs/path"} or {"@call":"fn","args":{...}}. Inside a template, a path without a leading / is relative to the item.',
        'children: ["id1","id2"] or a template {"componentId":"item","path":"/items"} drawing "item" once per array element.',
        'Text interpolation: {"@call":"formatString","args":{"value":"Hi ${/user/name}, item #${@index(offset:1)}"}}; calls inside ${} use named args: ${formatDate(value:${/when}, format:\'d MMM\')}.',
        'Input components write what the person enters to the path bound to value. "@checks":[{"condition":{"@call":...},"message":"..."}] on (@checks) components; a Button with a failing check is disabled.',
        'action: {"event":{"name":"x","userMessage"?:S,"context"?:{"k":V}}} sends name + resolved context to you as the person\'s next message (bind inputs in context), or {"functionCall":{"@call":"openUrl","args":{"url":S}}} to open a link.',
        'Optional on any component: "@accessibility":{label?:S,description?:S,live?:off|polite|assertive,hidden?:B}; weight:number inside a Row/Column.',
        'Media URLs (Image/Video/AudioPlayer): https:// or Bee Flow paths under /api/. Images from search results are Bee Flow copies under /api/storage/file/...: use them exactly as given, never invent an image URL.',
        '',
        'Components (* required):',
        ...componentLines(),
        `Icon names: ${A2UI_ICON_NAMES.join(' ')}`,
        '',
        'Functions:',
        ...functionLines(),
        `formatDate tokens: yyyy yy MMMM MMM MM M EEEE E dd d HH H hh h mm ss a, 'quoted text'. Regex: no backreferences, lookbehind, named groups, \\p{}; max ${A2UI_LIMITS.regexLength} chars; no nested or overlapping unbounded quantifiers.`,
        `Limits: ${A2UI_LIMITS.messagesPerCall} messages, ${A2UI_LIMITS.componentsPerSurface} components per surface, depth ${A2UI_LIMITS.depth}, ${A2UI_LIMITS.stringLength} chars per string.`,
        '',
        'Read-only card:',
        CARD_EXAMPLE,
        'Form that sends its input to you:',
        FORM_EXAMPLE,
    ].join('\n');
    return promptCache;
}
