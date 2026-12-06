// @typecheck strict
/**
 * A2UI: the protocol constants and the limits every call is held to.
 *
 * The limits keep one AI answer (or one MCP tool result) small enough to store with the message and to draw in a
 * chat bubble: a call that goes over one is rejected whole, with an error that names the limit, so the AI can send
 * a smaller interface.
 */

/** The protocol version every envelope carries. */
export const A2UI_VERSION = '1.0';

/** The basic catalogue, the only one Bee Flow draws. */
export const BASIC_CATALOG_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json';

/** The MIME type of A2UI messages inside an MCP resource. */
export const A2UI_MIME_TYPE = 'application/a2ui+json';

/** The MIME type v0.9 used; read, never written. */
export const A2UI_V09_MIME_TYPE = 'application/json+a2ui';

/**
 * messagesPerCall       envelopes in one call
 * componentsPerSurface  components one surface holds after the call
 * surfacesPerConversation  surfaces that are not deleted, over the whole conversation
 * depth                 levels from `root` to the deepest component
 * stringLength          characters in any one string of a message
 * dataModelBytes        UTF-8 bytes of one surface's data model as JSON
 * actionBytes           UTF-8 bytes of an action a person's message carries, data model included
 * idLength              characters of a surface id, a component id or an action name
 * options               ChoicePicker options, Tabs tabs, and/or values
 * templateItems         items a template draws (the renderer stops after these)
 * regexLength           code points of a regex pattern
 * jsonDepth             nesting of objects and arrays inside one value
 * callBytes             characters of a call given as JSON text
 * @type {Readonly<{ messagesPerCall: number, componentsPerSurface: number, surfacesPerConversation: number, depth: number, stringLength: number, dataModelBytes: number, actionBytes: number, idLength: number, options: number, templateItems: number, regexLength: number, jsonDepth: number, callBytes: number }>}
 */
export const A2UI_LIMITS = Object.freeze({
    messagesPerCall: 40,
    componentsPerSurface: 300,
    surfacesPerConversation: 30,
    depth: 24,
    stringLength: 4000,
    dataModelBytes: 100000,
    actionBytes: 20000,
    idLength: 64,
    options: 100,
    templateItems: 500,
    regexLength: 256,
    jsonDepth: 32,
    callBytes: 400000,
});

/** A regex value longer than this many code points never matches (the protocol's own cap). */
export const REGEX_VALUE_CODE_POINTS = 4096;
