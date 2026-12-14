// @typecheck strict
/**
 * The Data workspace and both assistant clients make the same atomic edit. Place only
 * configuration in the definition. Results belong to one invocation by one viewer.
 * @typedef {Record<string, unknown>} Obj
 * @typedef {{id:string, name?:string, kind?:unknown, sections?:Array<{id?:string,children?:unknown[]}>}} Page
 * @typedef {{screens?:Page[], [key:string]:unknown}} Definition
 * @typedef {{title:string, button:string, budgetLabel?:string, predictionLabels?:string[]}} Labels
 */
import { publicScreenIds } from './codeOps.mjs';
import { addSection, collectIds, insertNode, setAction, uniqueId } from './definitionOps.mjs';

/** @param {Definition} def */
export function analysisPages(def) {
    const excluded = publicScreenIds(def);
    return (def.screens ?? []).filter((page) => (!page.kind || page.kind === 'page') && !excluded.has(page.id));
}

/**
 * Reuse the initial empty section of a blank page. Never convert a full code screen
 * into a page or enable this signed-in action on a public screen.
 * @param {Definition} def
 * @param {string} screenId
 */
function destination(def, screenId) {
    const screen = analysisPages(def).find((s) => s.id === screenId);
    if (!screen) return null;
    const sections = screen.sections ?? [];
    if (sections.length === 1 && sections[0].id && !sections[0].children?.length) return { def, sectionId: sections[0].id };
    return addSection(def, screenId);
}

/**
 * Only reference inputs created by this form. Keys are string literals, never expressions.
 * @param {Obj} step @param {string[]} names
 */
export function bindAnalysisInputs(step, names) {
    if (!names.length) return step;
    if (step.kind === 'predict' && Array.isArray(step.features)) {
        const entries = step.features.map((key, i) => JSON.stringify(key) + ':form.' + names[i]);
        return { ...step, scenario: { kind: 'formula', expr: '{' + entries.join(',') + '}' } };
    }
    return { ...step, capacity: { kind: 'formula', expr: 'form.' + names[0] } };
}

/** @param {Labels} labels @param {Set<string>} ids */
function formFields(labels, ids) {
    const budget = labels.budgetLabel;
    return (budget ? [budget] : labels.predictionLabels ?? []).map((label) => {
        const id = uniqueId('component', ids);
        const name = (budget ? 'budget_' : 'estimate_') + id;
        const range = budget ? { min: 0, max: 1e9, step: 0.01 } : { step: 0.000001 };
        return {
            id, type: 'input_number', visible: true, style: { span: 6 },
            props: { name, label: label.slice(0, 120), ...range, required: true },
        };
    });
}

/** @param {Definition} def @param {string} screenId @param {Obj} step @param {Labels} labels */
export function placeAnalysis(def, screenId, step, labels) {
    const section = destination(def, screenId);
    if (!section?.sectionId) return null;
    const ids = collectIds(section.def);
    const fields = formFields(labels, ids);
    const inputs = fields.map(({ id, props }) => ({ id, name: props.name, label: props.label }));
    const calculation = bindAnalysisInputs(step, inputs.map((input) => input.name));
    const { def: configured, actionId } = setAction(section.def, null, {
        kind: 'sequence', steps: [calculation],
    });
    if (!actionId) return null;
    const target = { screenId, parentId: section.sectionId };
    const button = fields.length ? {
        id: uniqueId('component', ids), type: 'form', visible: true, onSubmit: actionId,
        props: { submitLabel: labels.button.slice(0, 80) }, style: { span: 12 }, children: fields,
    } : {
        id: uniqueId('component', ids), type: 'button', visible: true, onClick: actionId,
        props: { label: labels.button.slice(0, 80) }, style: { span: 4 },
    };
    const result = {
        id: uniqueId('component', ids), type: 'analysis_result', visible: true, style: { span: 12 },
        props: { label: labels.title.slice(0, 120), value: { kind: 'actionResult', actionId } },
    };
    const first = insertNode(configured, { ...target, node: button });
    if (!first.nodeId) return null;
    const last = insertNode(first.def, { ...target, node: result });
    if (!last.nodeId) return null;
    return {
        definition: last.def, screenId, sectionId: section.sectionId, actionId, buttonId: first.nodeId, nodeId: last.nodeId,
        inputs,
    };
}
