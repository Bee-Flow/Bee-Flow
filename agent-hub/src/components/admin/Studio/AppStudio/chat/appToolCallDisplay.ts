/**
 * One App Studio builder tool call → the row the chat's activity timeline
 * shows for it — the sibling of automation/Builder/chat/toolCallDisplay.js.
 *
 * The pane used to render a flat chip per call from a bare-English
 * TOOL_LABELS table and the server's pre-rendered `summary`. Everything the
 * row needs is on the call now: the server's `tool_call` carries `added`
 * ([{ id, type, label }] — what LANDED, typed, in the order it landed),
 * `error` and `hint` for a refusal, and the bounded `arguments`/`result` for
 * the details view.
 *
 * Every verb is keyed rather than written bare — the i18n guard's helper scan
 * (i18nGuard.test.js check 8) hunts exactly the bare-English table this
 * replaces, and keys mean the row answers in Dutch with the rest of the pane.
 */

import type { TranslateFn } from '@/hooks/useTranslation';
import { getComponentEntry } from '../runtime/componentRegistry';
import { componentTypeLabel } from '../editor/componentTypeText';
import type { AppDefinition } from '../inspector/appDefinition';
import { addedComponentLabel, componentStep } from './componentActivity';
import REGISTRY_VERBS from './appToolVerbs.generated.json';

interface Verb {
    key: string;
    en: string;
}

/** The verbs by tool name; the add-components one is read by name, the rest by lookup. */
interface VerbTable {
    app_add_components: Verb;
    [toolName: string]: Verb | undefined;
}

/** One thing a tool call put on the app, as the server's `tool_call` lists it. */
interface AddedItem {
    id?: string | number;
    type?: string;
    label?: string | null;
}

/** A builder tool call as the stream delivers it; the bounded `arguments`/`result` are free-form JSON. */
export interface AppToolCall {
    name?: string;
    ok?: boolean;
    corrected?: boolean;
    discarded?: boolean;
    added?: AddedItem[];
    error?: string;
    /** True when `error` is a sentence written for the person, in their language; any other error is the model's. */
    errorSaid?: boolean;
    hint?: string;
    summary?: string;
    arguments?: unknown;
    result?: unknown;
}

/** A landed thing with the name the row shows for it. */
interface LandedItem {
    id: string | number | null;
    type: string | null;
    label: string | null;
    title: string;
}

export interface AppToolCallRow {
    status: 'ok' | 'failed' | 'corrected' | 'discarded';
    title: string;
    detail: string | null;
    added: LandedItem[];
    error: string | null;
    hint: string | null;
    verbLabel: string | null;
}

/** Past tense, product wording — the same convention as the automation builder's VERBS. */
export const VERBS: VerbTable = {
    app_set_meta: { key: 'app_studio.builder.act.set_meta', en: 'Named the app' },
    app_set_theme: { key: 'app_studio.builder.act.set_theme', en: 'Picked the look' },
    app_set_nav_groups: { key: 'app_studio.builder.act.set_nav_groups', en: 'Regrouped the menu' },
    app_add_screen: { key: 'app_studio.builder.act.add_screen', en: 'Added a screen' },
    app_update_screen: { key: 'app_studio.builder.act.update_screen', en: 'Adjusted a screen' },
    app_remove_screen: { key: 'app_studio.builder.act.remove_screen', en: 'Removed a screen' },
    app_add_section: { key: 'app_studio.builder.act.add_section', en: 'Added a section' },
    app_update_section: { key: 'app_studio.builder.act.update_section', en: 'Restyled a section' },
    app_add_components: { key: 'app_studio.builder.act.add_components', en: 'Added {n} components' },
    app_update_component: { key: 'app_studio.builder.act.update_component', en: 'Adjusted a component' },
    app_move_node: { key: 'app_studio.builder.act.move_node', en: 'Rearranged the layout' },
    app_remove_node: { key: 'app_studio.builder.act.remove_node', en: 'Removed a component' },
    app_set_action: { key: 'app_studio.builder.act.set_action', en: 'Configured an action' },
    app_remove_action: { key: 'app_studio.builder.act.remove_action', en: 'Removed an action' },
    app_bind_action: { key: 'app_studio.builder.act.bind_action', en: 'Wired a control' },
    app_set_variables: { key: 'app_studio.builder.act.set_variables', en: 'Declared variables' },
    app_set_public_access: { key: 'app_studio.builder.act.set_public_access', en: 'Set public access' },
    app_upsert_table: { key: 'app_studio.builder.act.upsert_table', en: 'Created a table' },
    app_link_datatable: { key: 'app_studio.builder.act.link_datatable', en: 'Linked a table' },
    app_remove_table: { key: 'app_studio.builder.act.remove_table', en: 'Removed a table' },
    app_set_roles: { key: 'app_studio.builder.act.set_roles', en: 'Set up roles' },
    app_seed_records: { key: 'app_studio.builder.act.seed_records', en: 'Added sample rows' },
    app_upsert_dataset: { key: 'app_studio.builder.act.upsert_dataset', en: 'Created a dataset' },
    app_get_data_model: { key: 'app_studio.builder.act.get_data_model', en: 'Read the data model' },
    app_query_data: { key: 'app_studio.builder.act.query_data', en: 'Looked at the data' },
    app_list_connectors: { key: 'app_studio.builder.act.list_connectors', en: 'Listed the connectors' },
    app_view_image: { key: 'studio_apps_assets.builder_act_view_image', en: 'Viewed an image' },
    app_crop_image: { key: 'studio_apps_assets.builder_act_crop_image', en: 'Cropped an image' },
    app_generate_image: { key: 'studio_apps_assets.builder_act_generate_image', en: 'Generated an image' },
    app_list_assets: { key: 'studio_apps_assets.builder_act_list', en: 'Listed the uploaded files' },
    app_dry_run: { key: 'app_studio.builder.act.dry_run', en: 'Checked the data' },
    app_screenshot: { key: 'app_studio.builder.act.screenshot', en: 'Took a screenshot' },
    app_get_draft: { key: 'app_studio.builder.act.get_draft', en: 'Re-read the app' },
    app_find_nodes: { key: 'app_studio.builder.act.find_nodes', en: 'Searched the app' },
    app_list_automations: { key: 'app_studio.builder.act.list_automations', en: 'Looked up the automations' },
    app_inspect_automation: { key: 'app_studio.builder.act.inspect_automation', en: 'Inspected an automation' },
    app_propose_plan: { key: 'app_studio.builder.act.propose_plan', en: 'Proposed a plan' },
    app_set_plan: { key: 'app_studio.builder.act.set_plan', en: 'Updated the plan' },
    app_mark_phase: { key: 'app_studio.builder.act.mark_phase', en: 'Started a phase' },
    app_list_templates: { key: 'app_studio.builder.act.list_templates', en: 'Listed the templates' },
    app_apply_template: { key: 'app_studio.builder.act.apply_template', en: 'Applied a template' },
    app_save_as_template: { key: 'app_studio.builder.act.save_as_template', en: 'Saved as a template' },
    app_finalize: { key: 'app_studio.builder.act.finalize', en: 'Checked and saved the app' },
    // The coordinator of a team run (several agents on one app): its plan call.
    app_plan_team: { key: 'studio_team.act_plan', en: 'Split the work over the team' },
    app_set_mailbox_hook: { key: 'studio_apps_tools.act_set_mailbox_hook', en: 'Linked a mailbox' },
    app_list_documents: { key: 'studio_apps_tools.act_list_documents', en: 'Listed the documents' },
    app_get_node: { key: 'studio_apps_tools.act_get_node', en: 'Read components' },
    app_get_action: { key: 'studio_apps_tools.act_get_action', en: 'Read the actions' },
    app_inspect_catalog: { key: 'studio_apps_tools.act_inspect_catalog', en: 'Looked up the building blocks' },
    app_update_records: { key: 'studio_apps_tools.act_update_records', en: 'Updated rows' },
    app_search_documents: { key: 'studio_apps_tools.act_search_documents', en: 'Searched the documents' },
    app_read_document: { key: 'studio_apps_tools.act_read_document', en: 'Read a document' },
};

/**
 * The verb of a tool: the table above, else the verb a registry tool carries
 * (server builderTools/tools/<name>.js, generated into appToolVerbs.generated.json
 * by `node scripts/gen-app-catalog.mjs --tools`; its key is in that tool's own
 * i18n namespace). `registry` is for tests.
 */
export function verbFor(name: string, registry: Readonly<Record<string, Verb | undefined>> = REGISTRY_VERBS): Verb | null {
    if (Object.prototype.hasOwnProperty.call(VERBS, name)) return VERBS[name] || null;
    const own = Object.prototype.hasOwnProperty.call(registry, name) ? registry[name] : undefined;
    return own && typeof own.key === 'string' && typeof own.en === 'string' ? own : null;
}

const ONE_COMPONENT = { key: 'app_studio.builder.act.add_component_one', en: 'Added 1 component' };
const SET_FORMAT = { key: 'app_studio.builder.act.set_format', en: 'Changed how numbers and dates are shown' };
const SET_DETAILS = { key: 'app_studio.builder.act.set_details', en: 'Changed the app\'s description or icon' };

const objectOf = (v: unknown): Record<string, unknown> | null => {
    let out = v;
    if (typeof out === 'string') { try { out = JSON.parse(out); } catch { return null; } }
    return out && typeof out === 'object' && !Array.isArray(out) ? out as Record<string, unknown> : null;
};

/**
 * app_set_meta names the app, describes it, or changes how numbers and dates are shown: the row
 * says which of these the call did, from its arguments. "Named the app" over a change of the
 * date format read as if the app had been renamed, also when the call repeated the app's name next
 * to the format: a call with a format says so. Null: the call only named the app (the table verb).
 */
function setMetaRow(args: unknown, t: TranslateFn | null): { title: string; detail: string | null } | null {
    const a = objectOf(args);
    if (!a) return null;
    const format = objectOf(a.format);
    if (format || a.format === null) {
        const values = format ? Object.values(format).filter((v) => typeof v === 'string' || typeof v === 'number').map(String) : [];
        return { title: tr(t, SET_FORMAT), detail: values.length ? values.join(' · ') : null };
    }
    if (str(a.name)) return null;
    return { title: tr(t, SET_DETAILS), detail: str(a.description) };
}
const REFUSED = { key: 'app_studio.builder.act.refused', en: 'Not applied' };
const REFUSED_SENTENCE = { key: 'studio_builder_steps.refused', en: 'This step was not carried out. The assistant continues without it.' };

/**
 * What the person reads about a refused step: the server's own sentence when it wrote one for them
 * (`errorSaid`), else one plain sentence. The model's English error, its hint and the call's JSON
 * are for the model, never shown.
 */
function refusalSentence(tc: AppToolCall | null | undefined, t: TranslateFn | null): string {
    return tc && tc.errorSaid && str(tc.error) ? String(tc.error) : tr(t, REFUSED_SENTENCE);
}

/** A count line in the person's language: "1 row" / "{n} rows". */
function countLine(t: TranslateFn | null, n: unknown, one: Verb, many: Verb): string | null {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return null;
    return n === 1 ? tr(t, one) : tr(t, many, { n });
}

const ROWS = [{ key: 'studio_builder_steps.rows_one', en: '1 row' }, { key: 'studio_builder_steps.rows', en: '{n} rows' }] as const;
const COMPONENTS = [{ key: 'studio_builder_steps.components_one', en: '1 component' }, { key: 'studio_builder_steps.components', en: '{n} components' }] as const;
const ACTIONS = [{ key: 'studio_builder_steps.actions_one', en: '1 action' }, { key: 'studio_builder_steps.actions', en: '{n} actions' }] as const;
const LINKS = [{ key: 'studio_builder_steps.links_one', en: '1 control' }, { key: 'studio_builder_steps.links', en: '{n} controls' }] as const;
const PROBLEMS = [{ key: 'studio_builder_steps.problems_one', en: '1 problem to fix' }, { key: 'studio_builder_steps.problems', en: '{n} problems to fix' }] as const;
const NO_PROBLEMS = { key: 'studio_builder_steps.no_problems', en: 'No problems found' };

/**
 * The detail line of a step that went through, in the person's language and without ids, read off
 * the call's own arguments and result. Null when the title says it all. The server's `summary` is
 * an English line for the model's log and is never shown.
 */
type Obj = Record<string, unknown>;
type DetailOf = (args: Obj, result: Obj, t: TranslateFn | null) => string | null;
const batchOf = (pair: readonly [Verb, Verb]): DetailOf => (_a, result, t) => (result.batch ? countLine(t, result.applied, pair[0], pair[1]) : null);
const dryRunDetail: DetailOf = (_a, result, t) => {
    if (result.ok === true) return tr(t, NO_PROBLEMS);
    const errors = objectOf(result.static)?.errors;
    return Array.isArray(errors) ? countLine(t, errors.length, PROBLEMS[0], PROBLEMS[1]) : null;
};
const OK_DETAILS: Record<string, DetailOf> = {
    app_seed_records: (_a, result, t) => countLine(t, result.inserted, ROWS[0], ROWS[1]),
    app_query_data: (_a, result, t) => countLine(t, result.rowCount, ROWS[0], ROWS[1]),
    app_update_component: batchOf(COMPONENTS),
    app_set_action: batchOf(ACTIONS),
    app_bind_action: batchOf(LINKS),
    app_dry_run: dryRunDetail,
    app_mark_phase: (_a, result) => str(result.label),
    app_upsert_table: (args) => str(args.name),
    app_set_meta: (args, result) => str(objectOf(result.meta)?.name) || str(args.name),
};

function okDetail(name: string, tc: AppToolCall | null | undefined, t: TranslateFn | null): string | null {
    const detail = Object.hasOwn(OK_DETAILS, name) ? OK_DETAILS[name] : null;
    return detail ? detail(objectOf(tc && tc.arguments) || {}, objectOf(tc && tc.result) || {}, t) : null;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const tr = (t: TranslateFn | null, { key, en }: Verb, params?: Record<string, unknown>): string => (t ? t(key, en, params) : (params ? en.replace(/\{(\w+)\}/g, (_, k) => (params[k] !== undefined ? String(params[k]) : `{${k}}`)) : en));

/** A readable name for a landed thing: the component type's label, "Screen", "Table", "Action". */
export function landedTypeLabel(type: unknown, t: TranslateFn | null): string {
    const ty = str(type);
    if (!ty) return '';
    if (ty === 'screen') return tr(t, { key: 'app_studio.builder.act.kind_screen', en: 'Screen' });
    if (ty === 'table') return tr(t, { key: 'app_studio.builder.act.kind_table', en: 'Table' });
    if (ty === 'action') return tr(t, { key: 'app_studio.builder.act.kind_action', en: 'Action' });
    return getComponentEntry(ty) ? componentTypeLabel(ty, t) : ty.replace(/_/g, ' ');
}

function failedPreview(t: TranslateFn | null): AppToolCallRow {
    const translate = t ?? ((_key: string, fallback: string) => fallback);
    const title = translate('studio_visual.check_failed', 'Preview check failed');
    const error = translate('studio_visual.check_again', 'The assistant needs to check this interaction again before saving.');
    return { title, status: 'failed', added: [], detail: error, error, hint: null, verbLabel: null };
}

function settledStep(tc: AppToolCall, t: TranslateFn | null): AppToolCallRow {
    const translate = t ?? ((_key: string, fallback: string) => fallback);
    if (tc.discarded) return {
        status: 'discarded', title: translate('studio_visual.not_saved', 'Change not saved'), detail: null,
        added: [], error: refusalSentence(tc, t), hint: null, verbLabel: null,
    };
    return {
        status: 'corrected', title: translate('studio_visual.corrected', 'Corrected before saving'),
        detail: null, added: [], error: null, hint: null, verbLabel: null,
    };
}

export function describeAppToolCall(tc: AppToolCall | null | undefined, t: TranslateFn | null = null, definition?: AppDefinition | null): AppToolCallRow {
    const name = str(tc && tc.name) || '';
    const verb = componentStep(name, tc?.arguments, definition) ?? verbFor(name);
    const failed = tc && tc.ok === false;
    if (failed && (tc.corrected || tc.discarded)) return settledStep(tc, t);
    if (failed && name === 'app_code_render') return failedPreview(t);
    const added = (Array.isArray(tc && tc.added) ? (tc as { added: AddedItem[] }).added : [])
        .filter((a) => a && typeof a === 'object')
        .map((a) => {
            const label = addedComponentLabel(definition, a, t) ?? str(a.label);
            return { id: a.id ?? null, type: str(a.type), label, title: label || landedTypeLabel(a.type, t) };
        });
    let title: string;
    if (failed) {
        title = tr(t, REFUSED);
    } else if (name === 'app_add_components') {
        title = added.length === 1 ? tr(t, ONE_COMPONENT) : tr(t, VERBS.app_add_components, { n: added.length || '' });
        if (!added.length) title = tr(t, { key: 'app_studio.builder.act.add_components_some', en: 'Added components' });
    } else {
        title = verb ? tr(t, verb) : (name.replace(/^app_/, '').replace(/_/g, ' ') || tr(t, { key: 'app_studio.builder.act.tool', en: 'Tool call' }));
    }
    // The detail line: what landed, by name; a refusal in one plain sentence;
    // else what the call did, read off its arguments and result.
    let detail: string | null = null;
    if (failed) detail = refusalSentence(tc, t);
    else if (added.length === 1 && (name !== 'app_add_components' || added[0].type === 'code_component')) detail = added[0].title;
    else if (added.length > 1) detail = added.map((a) => a.title).filter(Boolean).join(' · ');
    else detail = okDetail(name, tc, t);
    const meta = !failed && name === 'app_set_meta' ? setMetaRow(tc && tc.arguments, t) : null;
    if (meta) {
        title = meta.title;
        detail = meta.detail;
    }
    return {
        status: failed ? 'failed' : 'ok',
        title,
        detail,
        added,
        error: failed ? detail : null,
        hint: null,
        verbLabel: meta ? meta.title : (verb ? tr(t, verb, { n: added.length }) : null),
    };
}

// Calls that only plan (a plan card, the checklist, questions) and calls that only read the app.
const PLAN_TOOLS = new Set(['app_propose_plan', 'app_set_plan', 'app_ask_questions', 'app_plan_team']);
const READ_TOOLS = new Set([
    'app_get_draft', 'app_get_node', 'app_get_action', 'app_find_nodes', 'app_get_data_model', 'app_query_data', 'app_inspect_catalog',
    'app_inspect_automation', 'app_list_automations', 'app_list_connectors', 'app_list_templates', 'app_list_documents', 'app_list_assets',
    'app_read_document', 'app_search_documents', 'app_screenshot', 'app_dry_run', 'app_view_image',
]);

/**
 * What the finished turn did, for the header: a turn that only planned says so, one that only
 * read the app says that, everything else built.
 */
export function turnLabel(calls: AppToolCall[]): { key: string; en: string } {
    const names = calls.map((c) => (c && typeof c.name === 'string' ? c.name : ''));
    const changed = names.filter((n) => !PLAN_TOOLS.has(n) && !READ_TOOLS.has(n));
    if (!changed.length && names.some((n) => PLAN_TOOLS.has(n))) return { key: 'studio_builder_steps.planned', en: 'Planned' };
    if (!changed.length) return { key: 'studio_builder_steps.looked', en: 'Looked at the app' };
    return { key: 'app_studio.builder.act.built', en: 'Built' };
}

/** The payload behind "details": the call's own arguments and result, already bounded by the server. */
export function appDetailPayload(tc: AppToolCall | null | undefined): { args: unknown; result: unknown } {
    const parse = (v: unknown): unknown => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } };
    return { args: parse(tc && tc.arguments), result: parse(tc && tc.result) };
}
