// @typecheck strict
'use strict';

/**
 * The pw_* tool list the browse agent's inner model gets (services/browserAgentTools.js
 * runs each call against the page, services/browserAgentDriver.js runs the loop).
 *
 *   TOOLS          provider-neutral ({ name, description, input_schema })
 *   UNIFIED_TOOLS  the same in the function format
 *   PRESSABLE_KEYS the keys pw_press accepts
 *   MAX_WAIT_MS    the longest pw_wait
 */
const MAX_WAIT_MS = 8000;
const PRESSABLE_KEYS = Object.freeze(['Enter', 'Escape', 'Tab', 'PageDown', 'PageUp', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Space', 'Backspace']);

const REF_PROPERTY = { ref: { type: 'string', description: 'Element ref from the latest pw_snapshot, e.g. "e12". Preferred way to point at an element.' } };
const FALLBACK_TARGET = {
    role: { type: 'string', description: 'ARIA role (button, link, textbox, …), with name: only when you have no ref.' },
    name: { type: 'string', description: 'Accessible name of the element, with role.' },
    selector: { type: 'string', description: 'CSS selector: only when neither a ref nor role+name can point at the element.' },
};

/** @typedef {{ name: string, description: string, input_schema: { type: 'object', properties: Record<string, object>, required?: string[] } }} BrowserTool */

/** @type {BrowserTool[]} */
const TOOLS = [
    {
        name: 'pw_navigate',
        description: 'Open an absolute http(s) URL. Answers the title, the first part of the page text and whether a cookie banner was closed. A PDF is read for you and its text answered (kind "pdf"). Private/internal addresses are blocked.',
        input_schema: { type: 'object', properties: { url: { type: 'string', description: 'Absolute URL to open.' } }, required: ['url'] },
    },
    {
        name: 'pw_snapshot',
        description: 'The page as an accessibility tree, one line per element with a ref ([ref=e12]) you pass to pw_click, pw_type, pw_select or pw_get_text. Use it to see what you can click or fill in.',
        input_schema: { type: 'object', properties: {} },
    },
    {
        name: 'pw_get_text',
        description: 'Read the visible text of the page or of one element. Long text comes in windows: pass offset (nextOffset of the previous answer) for the next one, or find to get the passages around a phrase (a paragraph number, a product name).',
        input_schema: {
            type: 'object',
            properties: {
                ...REF_PROPERTY,
                selector: FALLBACK_TARGET.selector,
                offset: { type: 'integer', description: 'Start at this character (default 0).' },
                find: { type: 'string', description: 'Case-insensitive phrase: answer the passages around every hit instead of a window.' },
            },
        },
    },
    {
        name: 'pw_click',
        description: 'Click an element (a link, button, tab, "show more"). Point at it by ref from pw_snapshot.',
        input_schema: { type: 'object', properties: { ...REF_PROPERTY, ...FALLBACK_TARGET } },
    },
    {
        name: 'pw_type',
        description: 'Type text into a field (a search box, a form field). Never type real credentials or personal data. submit:true presses Enter afterwards.',
        input_schema: {
            type: 'object',
            properties: { ...REF_PROPERTY, ...FALLBACK_TARGET, text: { type: 'string', description: 'Text to type.' }, submit: { type: 'boolean', description: 'Press Enter after typing.' } },
            required: ['text'],
        },
    },
    {
        name: 'pw_select',
        description: 'Choose an option in a dropdown (<select>), by its visible label.',
        input_schema: {
            type: 'object',
            properties: { ...REF_PROPERTY, selector: FALLBACK_TARGET.selector, option: { type: 'string', description: 'The visible label (or value) of the option.' } },
            required: ['option'],
        },
    },
    {
        name: 'pw_press',
        description: `Press one key on the page: ${PRESSABLE_KEYS.join(', ')}.`,
        input_schema: { type: 'object', properties: { key: { type: 'string', enum: [...PRESSABLE_KEYS] } }, required: ['key'] },
    },
    {
        name: 'pw_scroll',
        description: 'Scroll the page (to load or reveal more), or bring one element into view.',
        input_schema: {
            type: 'object',
            properties: {
                direction: { type: 'string', enum: ['down', 'up', 'bottom', 'top'], description: 'Default "down" (one screen).' },
                ...REF_PROPERTY,
                selector: FALLBACK_TARGET.selector,
            },
        },
    },
    {
        name: 'pw_back',
        description: 'Go back to the previous page.',
        input_schema: { type: 'object', properties: {} },
    },
    {
        name: 'pw_wait',
        description: `Wait until a text appears on the page (content that loads late), or a number of milliseconds (at most ${MAX_WAIT_MS}).`,
        input_schema: { type: 'object', properties: { text: { type: 'string' }, ms: { type: 'integer' } } },
    },
    {
        name: 'pw_screenshot',
        description: 'Take a screenshot of what the browser shows now. When you can see images you get it to look at (layout, charts, things the text does not say). keep:true also gives it to the person in the chat: do that when the task asks for a screenshot or picture, or when the look of the page is the answer.',
        input_schema: {
            type: 'object',
            properties: {
                keep: { type: 'boolean', description: 'Show this screenshot to the person in the chat as well.' },
                full_page: { type: 'boolean', description: 'The whole scrolling page instead of the visible screen (only with keep).' },
                caption: { type: 'string', description: 'A few words on what the screenshot shows.' },
            },
        },
    },
    {
        name: 'pw_extract',
        description: 'Save information you found that helps answer the task, in the page\'s own words. Everything saved is what the assistant gets back (the page address is added for you).',
        input_schema: { type: 'object', properties: { text: { type: 'string', description: 'The relevant content.' } }, required: ['text'] },
    },
    {
        name: 'pw_done',
        description: 'Finish: a short summary of what you found, or why you could not.',
        input_schema: { type: 'object', properties: { summary: { type: 'string' } } },
    },
];

/** @param {BrowserTool[]} tools */
function toUnifiedTools(tools) {
    return tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));
}
const UNIFIED_TOOLS = toUnifiedTools(TOOLS);

module.exports = { TOOLS, UNIFIED_TOOLS, PRESSABLE_KEYS, MAX_WAIT_MS };
