/**
 * App Studio validator: what a `custom_block` declares against what its template uses.
 *
 * The value of `props.block` itself (the vocabulary of the template, the stylesheet, the
 * names) is held to its canonical form by the object-shape check (objectChecks.mts with
 * customBlock/blockShape.mts): everything the sanitiser would leave out is an error there.
 * Here are the questions that need the rest of the definition, and the author's own mistakes
 * that are never repaired for them:
 *   - a formula that does not parse, with its template line;
 *   - a formula that reads a name that is no input (inputs are all a template sees);
 *   - an input's binding, like any other binding;
 *   - an event wired to an action that does not exist; a control that raises an event nobody
 *     declared.
 */

import { createRequire } from 'node:module';
import { canonicalTemplate, inspectTemplate } from '../../shared/blockTemplate/index.mjs';

const nodeRequire = createRequire(import.meta.url);
const { pickClosestId } = nodeRequire('./shared') as { pickClosestId: (id: string, candidates: string[]) => string | null };
const { validateBinding } = nodeRequire('./bindings') as { validateBinding: (key: string, value: unknown, path: string, ctx: unknown) => void };

type Finding = { code: string; severity: string; path: string; message: string; hint: string };
type Ctx = { pushE: (rec: Finding) => void; pushW: (rec: Finding) => void; actionIds: Set<string> };

function isObject(v: unknown): v is Record<string, unknown> {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

const namesOf = (v: unknown): string[] => (isObject(v) ? Object.keys(v) : []);

/** Every wired event names an action that exists. */
function checkEventActions(events: unknown, path: string, ctx: Ctx): void {
    for (const name of namesOf(events)) {
        const ref = (events as Record<string, unknown>)[name];
        if (ref === null || (typeof ref === 'string' && ctx.actionIds.has(ref))) continue;
        const suggestion = pickClosestId(String(ref), Array.from(ctx.actionIds));
        ctx.pushE({
            code: 'event.action_unresolved', severity: 'error', path: `${path}.events.${name}`,
            message: `The event "${name}" references unknown action ${JSON.stringify(ref)}.`,
            hint: suggestion ? `Did you mean "${suggestion}"?` : 'Add the action to definition.actions first, or set the event to null.',
        });
    }
}

function checkEvents(events: unknown, raisedEvents: string[], path: string, ctx: Ctx): void {
    const declared = namesOf(events);
    for (const name of raisedEvents) {
        if (declared.includes(name)) continue;
        ctx.pushW({
            code: 'custom_block.event_undeclared', severity: 'warning', path: `${path}.template`,
            message: `A control raises the event "${name}" (data-emit), but events has no entry of that name, so it does nothing.`,
            hint: `Add "${name}": "<actionId>" to events, or remove data-emit from the control.`,
        });
    }
    checkEventActions(events, path, ctx);
    for (const name of declared) {
        if (!raisedEvents.includes(name)) {
            ctx.pushW({
                code: 'custom_block.event_unused', severity: 'warning', path: `${path}.events.${name}`,
                message: `No control of the template raises the event "${name}", so its action never runs from this block.`,
                hint: `Put data-emit="${name}" on a <button> of the template, or remove the event.`,
            });
        }
    }
}

/**
 * @param props the node's props, as the walk reads them (untrusted)
 * @param path  the node's path in the definition
 */
export function checkCustomBlock(props: Record<string, unknown>, path: string, ctx: Ctx): void {
    const block = props.block;
    const at = `${path}.props.block`;
    if (!isObject(block) || typeof block.template !== 'string' || !block.template.trim()) {
        ctx.pushW({ code: 'custom_block.empty', severity: 'warning', path: at, message: 'This custom block has no template, so it draws nothing.', hint: 'Write its template with app_edit_block, or remove the block.' });
        return;
    }
    const used = inspectTemplate(canonicalTemplate(block.template).nodes);
    for (const problem of used.errors) {
        ctx.pushE({ code: 'custom_block.formula_invalid', severity: 'error', path: `${at}.template`, message: `Template line ${problem.line}: ${problem.message}`, hint: 'Fix the formula. It uses the same expression language as every other formula of the app.' });
    }
    const inputs = namesOf(block.inputs);
    for (const ref of used.refs) {
        if (inputs.includes(ref)) continue;
        ctx.pushE({
            code: 'custom_block.input_unknown', severity: 'error', path: `${at}.template`,
            message: `The template reads "${ref}", which is not an input of this block. A template sees its inputs and nothing else.`,
            hint: `Add an input named "${ref}" with a binding for the value${inputs.length ? `, or use one of: ${inputs.join(', ')}` : ''}.`,
        });
    }
    for (const name of inputs) validateBinding(name, (block.inputs as Record<string, unknown>)[name], `${at}.inputs.${name}`, ctx);
    checkEvents(block.events, used.events, at, ctx);
}

/**
 * A react_block: its source compiles (the outcome app_edit_react_block stored for this very
 * source, customBlock/reactBlockShape.mts), its inputs are bindings, its events name actions.
 * Which events the component raises cannot be read from code, so an unused event is not reported.
 */
export function checkReactBlock(props: Record<string, unknown>, path: string, ctx: Ctx): void {
    const block = props.block;
    const at = `${path}.props.block`;
    if (!isObject(block) || typeof block.source !== 'string' || !block.source.trim()) {
        ctx.pushW({ code: 'react_block.empty', severity: 'warning', path: at, message: 'This React block has no source, so it draws nothing.', hint: 'Write its component with app_edit_react_block, or remove the block.' });
        return;
    }
    if (typeof block.compiled !== 'string' || !block.compiled) {
        const why = typeof block.compileError === 'string' && block.compileError ? ` ${block.compileError.split('\n')[0]}` : '';
        ctx.pushE({
            code: 'react_block.not_compiled', severity: 'error', path: `${at}.source`,
            message: `This React block has no compiled code for its source, so it draws nothing.${why}`,
            hint: 'Save the source with app_edit_react_block and fix compileError until compiled is true.',
        });
    }
    for (const name of namesOf(block.inputs)) validateBinding(name, (block.inputs as Record<string, unknown>)[name], `${at}.inputs.${name}`, ctx);
    checkEventActions(block.events, at, ctx);
}

/** The checks of a custom_block or a react_block; nothing for any other type. */
export function checkFramedBlock(type: unknown, props: Record<string, unknown>, path: string, ctx: Ctx): void {
    if (type === 'custom_block') checkCustomBlock(props, path, ctx);
    else if (type === 'react_block') checkReactBlock(props, path, ctx);
}

/** The types that draw their children once per row or card: a react_block there is one frame per row. */
const REPEATING_HOSTS: readonly string[] = Object.freeze(['repeater', 'list', 'kanban']);
/** More react_blocks than this on one screen is a page of frames, each a separate document to load. */
export const MAX_REACT_BLOCKS_PER_SCREEN = 4;

type Bag = Record<string, unknown>;

/**
 * Where the react_blocks of one screen sit: a warning for each inside a repeating template
 * (`react_block.in_repeat`), and one for a screen holding more than MAX_REACT_BLOCKS_PER_SCREEN
 * (`react_block.crowded`). Both are warnings: the app runs, but slowly.
 * @param screen the screen, as the walk reads it (untrusted)
 * @param path   its path in the definition
 */
export function checkReactBlockPlacement(screen: unknown, path: string, ctx: Pick<Ctx, 'pushW'>): void {
    if (!isObject(screen) || !Array.isArray(screen.sections)) return;
    const found: string[] = [];
    const visit = (node: unknown, at: string, repeatHost: string | null): void => {
        if (!isObject(node)) return;
        if (node.type === 'react_block') {
            found.push(at);
            if (repeatHost) {
                ctx.pushW({
                    code: 'react_block.in_repeat', severity: 'warning', path: at,
                    message: `This React block sits inside the per-row template of a ${repeatHost}, so every row loads a frame of its own.`,
                    hint: 'Draw the whole list in ONE react_block instead: pass the rows as a records input and map over them in the component.',
                });
            }
        }
        const host = typeof node.type === 'string' && REPEATING_HOSTS.includes(node.type) ? node.type : repeatHost;
        if (Array.isArray(node.children)) node.children.forEach((child, i) => visit(child, `${at}.children[${i}]`, host));
    };
    screen.sections.forEach((section: unknown, si: number) => {
        const children = isObject(section) && Array.isArray((section as Bag).children) ? (section as Bag).children as unknown[] : [];
        children.forEach((child, i) => visit(child, `${path}.sections[${si}].children[${i}]`, null));
    });
    if (found.length > MAX_REACT_BLOCKS_PER_SCREEN) {
        ctx.pushW({
            code: 'react_block.crowded', severity: 'warning', path,
            message: `This screen holds ${found.length} React blocks; more than ${MAX_REACT_BLOCKS_PER_SCREEN} makes it slow, since each is a separate frame.`,
            hint: 'Merge neighbouring blocks into one (one block can draw a whole band or the whole screen), or use catalog components for the plain parts.',
        });
    }
}
