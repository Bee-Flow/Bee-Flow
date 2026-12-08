// @typecheck strict
/**
 * A2UI v1.0 (https://a2ui.org, Agent-to-User Interface) in Bee Flow chat: the AI composes a small interface
 * (cards, lists, a form, buttons) out of a fixed catalogue of components, as data, never code. The chat draws it
 * with its own components; a button sends an action back to the AI as the person's next message.
 *
 * One implementation for the server and the browser (agent-hub/src/shared/a2ui is a generated copy, see
 * scripts/shared-mirror.manifest.json):
 *
 *   server   validateA2uiMessages   the AI's (or an MCP tool's) messages, checked against the catalogue and the
 *                                   surfaces already shown; the errors go back to the AI so it can correct itself
 *            foldA2uiHistory        the surfaces of a conversation, from the `a2ui` lists of its answers
 *            sanitizeA2uiAction     the action a person's message carries, cut to its allowed shape
 *            a2uiActionModelText    what the AI reads for that action
 *            a2uiFromMcpResult      A2UI messages inside an MCP tool result (application/a2ui+json)
 *   browser  applyA2uiMessages      the surfaces after a list of messages (the same reducer as the server)
 *            evaluateDynamic        a property's value: literal, {"@path"} binding or {"@call"} function
 *            evaluateChecks         the failing @checks of a component
 *            resolveActionEvent     a Button's action.event with its context resolved
 *            setPointer / getPointer / resolvePath   the data model (JSON Pointer, relative paths in templates)
 *            evaluateAs             a property's value read as its catalogue kind (boolean coerced, text, number)
 *            runActionFunction      a Button's action.functionCall (openUrl) as a user gesture
 *            isAllowedA2uiMediaUrl  whether an Image/Video/AudioPlayer URL may load (https:// or /api/ paths)
 *            countA2uiNodes         how many components a surface draws (a stored surface over the limit is not drawn)
 *            imageFrame             an Image's crop: object-position (its focus, else the address's #focus) and aspect
 *
 * Files: limits (constants), catalog (the basic catalogue as data and the AI's reference), validate +
 * validateComponents + validateProps + validateValues (the checks), upgrade (v0.9 -> v1.0), state (reducer),
 * pointer, evaluate + functions + expression (formatString's `${...}`) + regex + regexParse (the regex dialect and
 * its safety check), calculate (arithmetic on the shared expression engine, ../expr), action, mcp, imageFrame, util.
 *
 * Not supported, by design: callRendererFunction / callAgentFunction (the AI is the agent; a validation error
 * says so), inline catalogues, other catalogues than the basic one, the MCP catalogue (a surface never calls a
 * tool itself: every tool call goes through the chat, its approvals and its audit).
 */

export { A2UI_VERSION, BASIC_CATALOG_ID, BEEFLOW_CATALOG_ID, A2UI_MIME_TYPE, A2UI_V09_MIME_TYPE, A2UI_LIMITS } from './limits.mjs';
export { BASIC_COMPONENTS, BASIC_COMPONENT_NAMES, BASIC_FUNCTIONS, A2UI_ICON_NAMES } from './catalog.mjs';
export {
    BEEFLOW_COMPONENTS, BEEFLOW_COMPONENT_NAMES, BEEFLOW_EXTRA_COMPONENT_NAMES, BEEFLOW_ICON_NAMES, BEEFLOW_TONES, HTML_COMPONENT_NAMES, a2uiCatalogFor,
} from './catalogBeeflow.mjs';
export { a2uiCatalogPrompt, a2uiExpressPrompt } from './catalogPrompt.mjs';
export { compileA2uiExpress, formatA2uiExpressErrors } from './expressCompile.mjs';
export { validateA2uiMessages } from './validate.mjs';
export { upgradeV09Message } from './upgrade.mjs';
export { emptyA2uiState, applyA2uiMessages, foldA2uiHistory, liveSurface } from './state.mjs';
export { getPointer, setPointer, resolvePath, isJsonPointer } from './pointer.mjs';
export {
    evaluateDynamic, evaluateChecks, coerceBoolean, resolveActionEvent, evaluateAs, runActionFunction, toA2uiText, isValidationResult,
} from './evaluate.mjs';
export { checkA2uiRegex } from './regex.mjs';
export { calculateFormula, formulaProblem, isFormulaName, MAX_FORMULA_CHARS } from './calculate.mjs';
export { sanitizeA2uiAction, a2uiActionModelText } from './action.mjs';
export { a2uiFromMcpResult } from './mcp.mjs';
export { isAllowedA2uiMediaUrl, isA2uiIdentifier, isSurfaceId } from './util.mjs';
export { IMAGE_ASPECTS, IMAGE_FOCUS_WORDS, parseImageFocus, focusOfImageUrl, withImageFocus, imageFrame } from './imageFrame.mjs';
export { referencesOf as a2uiComponentReferences, countA2uiNodes } from './validateComponents.mjs';

/**
 * One envelope the agent sends (agent_to_renderer.json): `version` and exactly one of the four surface messages.
 * @typedef {{
 *   version: '1.0',
 *   createSurface?: { surfaceId: string, catalogId: string, sendDataModel?: boolean, components?: A2uiComponent[], dataModel?: Record<string, unknown> },
 *   updateComponents?: { surfaceId: string, components: A2uiComponent[] },
 *   updateDataModel?: { surfaceId: string, path?: string, value?: unknown },
 *   deleteSurface?: { surfaceId: string },
 * }} A2uiMessage
 */

/**
 * A component of the flat adjacency list: `id`, `component` (the catalogue name) and its properties.
 * @typedef {{ id: string, component: string, [prop: string]: unknown }} A2uiComponent
 */

/**
 * One surface as the renderer holds it.
 * @typedef {{
 *   surfaceId: string,
 *   catalogId: string,
 *   sendDataModel: boolean,
 *   components: Record<string, A2uiComponent>,
 *   dataModel: Record<string, unknown>,
 *   deleted: boolean,
 * }} A2uiSurface
 */

/**
 * Every surface of a conversation, in the order they were created (a deleted one stays, marked `deleted`, so its
 * id cannot be created again: surface ids are unique for the renderer's lifetime).
 * @typedef {{ surfaces: Record<string, A2uiSurface>, order: string[] }} A2uiState
 */

/**
 * A validation error in the protocol's standard format (a2ui_protocol.md, "Standard validation error format").
 * @typedef {{ code: 'VALIDATION_FAILED' | 'UNALLOWED_PARENT' | 'UNALLOWED_CHILD' | 'INTEGRITY_ERROR' | 'UNSUPPORTED', surfaceId: string, path: string, message: string }} A2uiError
 */

/**
 * The renderer_to_agent `action` a person's message carries, plus the surface's data model when the surface
 * asked for it (`sendDataModel`).
 * @typedef {{
 *   name: string,
 *   surfaceId: string,
 *   sourceComponentId: string,
 *   timestamp: string,
 *   userMessage?: string,
 *   context: Record<string, unknown>,
 *   dataModel?: Record<string, unknown>,
 * }} A2uiAction
 */

/**
 * Where an expression is evaluated: the surface's data model, the scope of the template item it sits in (an
 * absolute JSON Pointer, '' at the root), the item's index inside a template, and whether a user gesture started
 * the evaluation (openUrl needs one).
 * @typedef {{ dataModel: Record<string, unknown>, scope: string, index?: number, locale?: string, userActivated?: boolean, openUrl?: (url: string) => void }} A2uiEvalContext
 */

/**
 * A check's outcome (ValidationResult).
 * @typedef {{ valid: boolean, code?: string, message?: string, severity?: 'error' | 'warning' | 'info' }} A2uiValidationResult
 */
