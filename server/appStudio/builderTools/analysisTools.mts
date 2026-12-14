/** Assistant and Studio MCP share the same recipes. A preview returns only summary numbers,
 * never row labels, actual examples or scenario values. A draft edit never queries the data. */
import { createRequire } from 'node:module';
import { bindAnalysisInputs, placeAnalysis } from '../../shared/appDefinition/analysisOps.mjs';
import { collectIds } from '../../shared/appDefinition/definitionOps.mjs';
import { analyze } from '../analytics/engine.mts';
import { readRows } from '../analytics/read.mts';
import { resolveViewerAttributes } from '../viewerAttributes.mts';
import { AnalysisError, isRow, refuse, type Row } from '../analytics/values.mts';
import { isBuilderTurn, readerOf } from './builderTurnRights.mts';
import { analysisRequest, inputLabels, stepFor, type Recipe } from './analysisRequest.mts';

const nodeRequire = createRequire(import.meta.url);
const { canonicalJson } = nodeRequire('../../utils/stableJson') as typeof import('../../utils/stableJson.js');
type Draft = Row & { def: Row; userId: string; appId?: string | null; actorId?: string; dataModel?: unknown };
type App = { id: string; userId: string; organizationId?: string | null };
type Answer = ReturnType<typeof analyze>;

function summary(result: Answer): Row {
    const base = { inputCount: result.inputCount, resultCount: result.rows.length };
    switch (result.kind) {
        case 'forecast':
            return { ...base, method: result.method, periods: result.periods, filled: result.filled, mae: result.mae, baselineMae: result.baselineMae };
        case 'predict':
            return { ...base, trainingCount: result.trainingCount, outsideRange: result.rows.filter((r) => r.outsideRange).length, mae: result.mae, baselineMae: result.baselineMae };
        case 'detect_anomalies':
            return { ...base, checked: result.checked, flagged: result.count, small: result.small, empty: result.empty };
        case 'optimize':
            if (result.mode === 'assignment') return { ...base, totalCost: result.totalCost, unassigned: result.unassigned.length };
            if (result.mode === 'route') return { ...base, totalKm: result.totalKm, distance: result.distance };
            return { ...base, spent: result.spent, remaining: result.remaining, totalValue: result.totalValue };
    }
}

async function preview(draft: Draft, { table, options, filter }: Recipe) {
    const { getStudioApp } = nodeRequire('../../stores/studioAppStore') as { getStudioApp(id: string): Promise<App | null> };
    const { resolveViewerRole } = nodeRequire('../rlsGateway') as { resolveViewerRole(app: App, id: string, model: unknown, opts: Row): Promise<string | null> };
    const app = draft.appId && await getStudioApp(draft.appId);
    if (!app || app.userId !== draft.userId) refuse('analysis_access', 'Open a saved app first.');
    if (isBuilderTurn(draft) && (typeof draft.actorId !== 'string' || !draft.actorId)) {
        refuse('analysis_access', 'Open the app with your own account to preview an analysis.');
    }
    const viewerId = readerOf(draft);
    const model = draft.dataModel;
    const viewer = await resolveViewerAttributes(viewerId);
    if (!viewer) refuse('analysis_access', 'Check the signed-in user before running the preview.');
    const role = await resolveViewerRole(app, viewerId, model, { userGroups: viewer.groups });
    const rows = await readRows({ app, model, viewerId, viewer, role, assistant: true }, table.id, options, { filters: filter });
    const output = analyze(rows, options, { validateModel: true });
    const hints = ['Summary only. Pass your complete settings to app_add_analysis. Never copy the preview into the app.'];
    if (output.kind === 'predict' && !output.rows.length) {
        hints.push('Validation succeeded. Every training row already has an outcome. Use dynamicInput:true in app_add_analysis so the app user can enter new inputs.');
    }
    const { scenario: _scenario, start: _start, capacity: _capacity, ...mapping } = options as Row;
    return { tableId: table.id, mapping, summary: summary(output), _hints: hints };
}

async function event(draft: Draft, recipe: Recipe) {
    const { applySetActionTool } = nodeRequire('./definitionTools/actions') as { applySetActionTool(d: Draft, args: Row): Promise<Row> };
    const action = {
        kind: 'sequence', resultShape: { type: 'json' },
        steps: [
            { ...stepFor(recipe), resultVar: 'analysis' },
            { kind: 'return', value: { kind: 'formula', expr: 'vars.analysis' } },
        ],
    };
    const actions = isRow(draft.def.actions) ? draft.def.actions : {};
    const signature = canonicalJson(action);
    const existing = Object.keys(actions).find((key) => canonicalJson(actions[key]) === signature);
    const result = existing ? { actionId: existing } as Row : await applySetActionTool(draft, { action });
    if (result.error) return result;
    const payload = recipe.dynamic ? recipe.options.kind === 'predict' ? '{inputs:{<feature>:number,...}}' : '{budget:number}' : '{}';
    return { actionId: result.actionId, created: !existing, returns: true, payload, _hints: ['Link this actionId to a returns:true event. Render reply.result only if reply.ok.'] };
}

type Placement = NonNullable<ReturnType<typeof placeAnalysis>>;

/** Repeated tool requests are common after reconnects. Reuse an intact panel on the same
 * page only when the title, button, optional input and the entire action still match. */
function existingPanel(def: Row, recipe: Recipe, placed: Placement) {
    const pages = Array.isArray(def.screens) ? def.screens.filter(isRow) : [];
    const page = pages.find((s) => s.id === placed.screenId);
    const sections = Array.isArray(page?.sections) ? page.sections.filter(isRow) : [];
    const actions = isRow(def.actions) ? def.actions : {};
    for (const section of sections) {
        const nodes = Array.isArray(section.children) ? section.children.filter(isRow) : [];
        for (const node of nodes) {
            if (node.type !== 'analysis_result' || !isRow(node.props) || node.props.label !== recipe.input.title) continue;
            const value = node.props.value;
            if (!isRow(value) || value.kind !== 'actionResult' || typeof value.actionId !== 'string') continue;
            const match = matchingControl(nodes, recipe, value.actionId, actions[value.actionId]);
            if (match) return {
                ...match, created: false, kind: recipe.options.kind, screenId: placed.screenId, sectionId: section.id,
                actionId: value.actionId, nodeId: node.id,
            };
        }
    }
    return null;
}

function matchingInputs(button: Row, labels: string[]) {
    if (!labels.length) return button.type === 'button' ? [] : null;
    if (button.type !== 'form' || !Array.isArray(button.children) || button.children.length !== labels.length) return null;
    const inputs = [];
    for (const [i, field] of button.children.entries()) {
        if (!isRow(field) || field.type !== 'input_number' || !isRow(field.props)) return null;
        if (field.props.label !== labels[i] || typeof field.props.name !== 'string') return null;
        inputs.push({ id: field.id, name: field.props.name, label: labels[i] });
    }
    return inputs;
}

function matchingControl(nodes: Row[], recipe: Recipe, id: string, action: unknown) {
    const button = nodes.find((n) => recipe.dynamic ? n.onSubmit === id : n.onClick === id);
    if (!button || !isRow(button.props)) return null;
    const label = (recipe.input.buttonLabel ?? recipe.input.title)?.slice(0, 80);
    if ((recipe.dynamic ? button.props.submitLabel : button.props.label) !== label) return null;
    const inputs = matchingInputs(button, inputLabels(recipe));
    if (!inputs) return null;
    const step = bindAnalysisInputs(stepFor(recipe), inputs.map((i) => i.name));
    if (canonicalJson(action) !== canonicalJson({ kind: 'sequence', steps: [step] })) return null;
    return { buttonId: button.id, inputs };
}

function completePanel(def: Row, refs: Omit<Placement, 'definition'>) {
    const ids = collectIds(def);
    return [refs.sectionId, refs.nodeId, refs.buttonId, refs.actionId, ...refs.inputs.map((i) => i.id)].every((id) => ids.has(id));
}

function addPanel(draft: Draft, recipe: Recipe) {
    const { input, options, dynamic } = recipe;
    const screenId = input.screenId ?? draft.def.homeScreenId;
    if (typeof screenId !== 'string' || !input.title) refuse('analysis_screen', 'Choose a signed-in page, or output "event" for custom code.');
    const budget = dynamic && options.kind === 'optimize';
    const predictionLabels = dynamic && options.kind === 'predict' ? inputLabels(recipe) : undefined;
    if (budget && !input.budgetLabel) refuse('analysis_dynamic', 'Supply budgetLabel for a budget the visitor enters. Use their language.');
    if (input.budgetLabel && !budget) refuse('analysis_dynamic', 'Use budgetLabel only for a variable budget. Omit capacity.');
    const placed = placeAnalysis(draft.def, screenId, stepFor(recipe), {
        title: input.title, button: input.buttonLabel ?? input.title, budgetLabel: input.budgetLabel, predictionLabels,
    });
    if (!placed) refuse('analysis_screen', 'Use a signed-in page, add a page with app_add_screen, or use output "event" for a custom screen.');
    const previous = existingPanel(draft.def, recipe, placed);
    if (previous) return previous;
    return commitPanel(draft, options.kind, placed);
}

function commitPanel(draft: Draft, kind: string, placed: Placement) {
    const { definition, ...refs } = placed;
    const { adoptCanonical } = nodeRequire('./shared') as { adoptCanonical(d: Draft, def: Row, result: Row): Row };
    const { validateAppDefinition } = nodeRequire('../validate') as { validateAppDefinition(def: Row, opts: Row): { errors: Row[] } };
    const staged = { ...draft };
    const applied = adoptCanonical(staged, definition, { ...refs, kind, created: true });
    if (applied.error) return applied;
    const check = (def: Row) => validateAppDefinition(def, { dataModel: draft.dataModel, datasets: draft.datasetIds }).errors;
    const before = new Set(check(draft.def).map((e) => JSON.stringify([e.path, e.code])));
    const fresh = check(staged.def).filter((e) => !before.has(JSON.stringify([e.path, e.code])));
    if (fresh.length || !completePanel(staged.def, refs)) {
        return { error: 'The panel would be invalid. Nothing changed.', errors: fresh.slice(0, 4), _fixHint: 'Check the page, column mapping and app limits.' };
    }
    draft.def = staged.def;
    return applied;
}

export async function applyAnalysis(draft: Draft, args: unknown, editing: boolean): Promise<Row> {
    try {
        const recipe = analysisRequest(draft.dataModel, args, editing);
        if (!editing) return await preview(draft, recipe);
        if (recipe.input.output !== 'event') return addPanel(draft, recipe);
        if (recipe.input.screenId || recipe.input.buttonLabel || recipe.input.budgetLabel) {
            refuse('analysis_event', 'An event creates an action only. Omit screenId and button labels, then wire its actionId.');
        }
        return await event(draft, recipe);
    } catch (e) {
        if (e instanceof AnalysisError) {
            return { error: e.message, code: e.code, _fixHint: 'Inspect the model and topic:ai_actions. Resolve columns from the schema. Ask only for a missing business choice. Never invent examples to pass a preview.' };
        }
        return { error: 'Analysis unavailable. Check your access and the table settings.', code: 'analysis_unavailable' };
    }
}
