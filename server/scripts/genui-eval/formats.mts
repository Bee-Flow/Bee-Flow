/**
 * The ways a model can ask for an interface, each as a tool set plus an executor:
 *
 *   widgets  the layer-1 domain widgets (core/conversation/a2uiWidgets.mts) next to show_ui
 *   express  show_ui with the compact `express` input
 *   json     show_ui with A2UI `messages`
 *   visual   show_visual (HTML visuals)
 *   chat     what a direct chat on the web gets: the default system prompt with the shared card rules
 *            (core/conversation/surfaceGuidance.mts), ask_user, show_ui, the widgets and a few tools that show
 *            nothing. The first four measure whether a model can draw; this one whether it decides right.
 *
 * show_ui comes from core/conversation/a2uiTool.mts. The widgets and visual modules are loaded dynamically: a format
 * whose module is missing, or that exports nothing recognisable, is skipped with a reason instead of failing the run.
 * A module is recognised by what it exports: a function (or array) whose name ends in ToolDefs / ToolDef / Tools
 * gives the definitions, a function named execute* runs a call as (toolName, args, { a2ui }). Override the module
 * path with --widgets-module / --visual-module.
 */
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createA2uiTurn, executeShowUi, showUiToolDef, type A2uiTurn } from '../../core/conversation/a2uiTool.mts';
import { widgetToolDefs, executeA2uiWidget } from '../../core/conversation/a2uiWidgets.mts';
import { askFormToolDef, executeAskForm, ASK_FORM_TOOL_NAME } from '../../core/conversation/askForm.mts';
import { surfaceGuidanceFor } from '../../core/conversation/surfaceGuidance.mts';
import type { ToolDef } from './providers.mts';

const nodeRequire = createRequire(import.meta.url);

export type FormatId = 'widgets' | 'express' | 'json' | 'visual' | 'chat';
export const ALL_FORMATS: FormatId[] = ['widgets', 'express', 'json', 'visual', 'chat'];

export interface ExecContext { a2ui: A2uiTurn }
export interface ExecResult { ok: boolean, errors: string[] }
export interface FormatSetup {
    id: FormatId;
    system: string;
    tools: ToolDef[];
    /** Names of the tools that show an interface (every tool of the format, but for `otherTools`). */
    uiTools: Set<string>;
    /** Tools that show nothing (a search, a file), with the fixed text each answers. Only the chat format has them. */
    otherTools?: Map<string, string>;
    newContext(): ExecContext;
    execute(name: string, args: unknown, ctx: ExecContext): Promise<ExecResult>;
}
export type FormatLoad = { ok: true, setup: FormatSetup } | { ok: false, reason: string };

const SERVER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE_SYSTEM = [
    'You are the assistant of a chat app. Answer in the language of the user.',
    'You can show the user an interface with the tools you are given. Use one when the answer is data the person will scan or act on;',
    'when plain text is the right answer (explanations, advice, translations, code, one-line facts), answer in text and call no tool.',
    'When a tool reports errors, fix them and call it again.',
].join(' ');

type Executor = (name: string, args: unknown, ctx: ExecContext) => unknown;

/** Normalise an executor result (the show_ui result shape) into ok + error strings. */
export function readResult(raw: unknown): ExecResult {
    const r = (raw ?? {}) as { _action?: unknown, error?: unknown, errors?: unknown };
    if ((r._action === 'a2ui' || r._action === 'ask_form') && !r.error) return { ok: true, errors: [] };
    const list = Array.isArray(r.errors)
        ? (r.errors as Array<{ code?: string, path?: string, message?: string }>).map((e) => `${e.code ?? 'ERROR'} ${e.path ?? ''}: ${e.message ?? ''}`.trim())
        : [];
    return { ok: false, errors: list.length ? list : [typeof r.error === 'string' ? r.error : 'The call did not show an interface.'] };
}

/** The text a model reads back for a failed call (what the chat hands back). */
export function errorText(result: ExecResult): string {
    return `The interface was not shown: it did not pass validation. Fix the listed problems and call the tool again.\n${result.errors.slice(0, 20).join('\n')}`;
}

function toolsFromModule(mod: Record<string, unknown>): ToolDef[] {
    for (const [name, value] of Object.entries(mod)) {
        if (!/(ToolDefs?|Tools)$/.test(name) || name.startsWith('execute')) continue;
        let produced: unknown = value;
        if (typeof value === 'function') {
            // Only a function that takes no arguments can be a list of definitions (offerSurfaceTools(tools, input) is not).
            if (value.length > 0) continue;
            try { produced = (value as () => unknown)(); } catch { continue; }
        }
        if (produced instanceof Promise) { produced.catch(() => {}); continue; }
        const single = produced && typeof produced === 'object' && typeof (produced as ToolDef).function?.name === 'string';
        const list = single ? [produced] : Array.isArray(produced) ? produced : produced && typeof produced === 'object' ? Object.values(produced) : [];
        const defs = list.filter((d): d is ToolDef => !!d && typeof d === 'object' && typeof (d as ToolDef).function?.name === 'string');
        if (defs.length) return defs;
    }
    return [];
}

function executorFromModule(mod: Record<string, unknown>): Executor | null {
    for (const [name, value] of Object.entries(mod)) {
        if (/^execute/.test(name) && typeof value === 'function') return value as Executor;
    }
    return null;
}

async function loadOptional(candidates: string[], override: string | undefined): Promise<{ mod: Record<string, unknown>, file: string } | { reason: string }> {
    const files = (override ? [path.resolve(override)] : candidates.map((c) => path.join(SERVER_ROOT, c)));
    const file = files.find((f) => existsSync(f));
    if (!file) return { reason: `module not found (looked for ${files.map((f) => path.relative(SERVER_ROOT, f)).join(', ')})` };
    try {
        return { mod: (await import(pathToFileURL(file).href)) as Record<string, unknown>, file };
    } catch (err) {
        return { reason: `${path.relative(SERVER_ROOT, file)} did not load: ${(err as Error).message}` };
    }
}

function uiToolDef(kind: 'express' | 'json'): ToolDef {
    const def = showUiToolDef() as unknown as ToolDef;
    const params = JSON.parse(JSON.stringify(def.function.parameters ?? {})) as { properties?: Record<string, unknown>, required?: string[] };
    const drop = kind === 'express' ? 'messages' : 'express';
    const keep = kind === 'express' ? 'express' : 'messages';
    if (!params.properties || !(keep in params.properties)) throw new Error(`show_ui has no \`${keep}\` input yet`);
    delete params.properties[drop];
    params.required = [keep];
    return { type: 'function', function: { ...def.function, parameters: params } };
}

const showUiExecutor: Executor = (name, args, ctx) => executeShowUi(name, args, { a2ui: ctx.a2ui });

function build(id: FormatId, tools: ToolDef[], executors: Map<string, Executor>, system: string): FormatSetup {
    return {
        id, system, tools, uiTools: new Set(tools.map((t) => t.function.name)),
        newContext: () => ({ a2ui: createA2uiTurn(true, () => []) }),
        async execute(name, args, ctx) {
            const run = executors.get(name);
            if (!run) return { ok: false, errors: [`Unknown tool "${name}".`] };
            if (args && typeof args === 'object' && '__invalidJson' in args) return { ok: false, errors: ['The tool arguments were not valid JSON.'] };
            try { return readResult(await run(name, args, ctx)); } catch (err) { return { ok: false, errors: [`The tool threw: ${(err as Error).message}`] }; }
        },
    };
}

const fn = (name: string, description: string, properties: Record<string, unknown>): ToolDef => ({
    type: 'function', function: { name, description, parameters: { type: 'object', properties, required: Object.keys(properties) } },
});

/** Tools of a real chat that show nothing, so a card has to win against them, with what each answers here. */
const OTHER_TOOLS: Array<{ def: ToolDef, answer: string }> = [
    { def: fn('web_search', 'Search the web for current information.', { query: { type: 'string' } }),
        answer: 'No results: the web is not available in this conversation. Answer from what the user gave you and say what you could not check.' },
    { def: fn('read_url', 'Read the text of a web page.', { url: { type: 'string' } }),
        answer: 'The page could not be read: the web is not available in this conversation.' },
    { def: fn('create_spreadsheet', 'Create an Excel workbook (.xlsx) the user can download.', {
        title: { type: 'string' },
        sheets: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number'] } } } } } },
    }), answer: 'The workbook is created and shown to the user as a file card under your answer.' },
    { def: fn('create_word_document', 'Create a Word document (.docx) the user can download.', { title: { type: 'string' }, content: { type: 'string', description: 'Markdown' } }),
        answer: 'The document is created and shown to the user as a file card under your answer.' },
];

/** The system text a direct chat on the web gets for these tools: the default prompt, the style layers, the card rules. */
export function chatSystemPrompt(tools: ToolDef[]): string {
    const { defaultSystemPrompt } = nodeRequire('../../usecases/ai/directChat/systemPrompt.js') as { defaultSystemPrompt: (o: { webpageBuilder: boolean }) => string };
    const style = nodeRequire('../../core/llm/promptStyle.js') as { buildWritingStyleAddendum: () => string, buildResponseLanguageRule: () => string };
    return defaultSystemPrompt({ webpageBuilder: false }) + style.buildWritingStyleAddendum() + style.buildResponseLanguageRule() + surfaceGuidanceFor(tools);
}

function chatFormat(): FormatSetup {
    const widgets = widgetToolDefs() as unknown as ToolDef[];
    const ui: ToolDef[] = [askFormToolDef() as unknown as ToolDef, showUiToolDef() as unknown as ToolDef, ...widgets];
    const executors = new Map<string, Executor>([
        [ASK_FORM_TOOL_NAME, (name, args) => executeAskForm(name, args)],
        ['show_ui', showUiExecutor],
        ...widgets.map((d): [string, Executor] => [d.function.name, (name, args, ctx) => executeA2uiWidget(name, args, { a2ui: ctx.a2ui })]),
    ]);
    const tools = [...ui, ...OTHER_TOOLS.map((t) => t.def)];
    const setup = build('chat', tools, executors, chatSystemPrompt(tools));
    return { ...setup, uiTools: new Set(ui.map((t) => t.function.name)), otherTools: new Map(OTHER_TOOLS.map((t) => [t.def.function.name, t.answer])) };
}

export async function loadFormat(id: FormatId, options: { widgetsModule?: string, visualModule?: string } = {}): Promise<FormatLoad> {
    try {
        if (id === 'chat') return { ok: true, setup: chatFormat() };
        if (id === 'json' || id === 'express') {
            const tool = uiToolDef(id);
            const hint = id === 'express'
                ? 'To show an interface call show_ui with `express` (the compact Express text), never with `messages`.'
                : 'To show an interface call show_ui with `messages` (A2UI v1.0 envelopes).';
            return { ok: true, setup: build(id, [tool], new Map([['show_ui', showUiExecutor]]), `${BASE_SYSTEM} ${hint}`) };
        }
        if (id === 'widgets') {
            const loaded = await loadOptional(['core/conversation/a2uiWidgets.mts'], options.widgetsModule);
            if ('reason' in loaded) return { ok: false, reason: loaded.reason };
            const defs = toolsFromModule(loaded.mod);
            const exec = executorFromModule(loaded.mod);
            if (!defs.length || !exec) return { ok: false, reason: `${path.basename(loaded.file)} exports no tool definitions (…ToolDefs) or no execute* function` };
            const executors = new Map<string, Executor>(defs.map((d) => [d.function.name, exec]));
            const tools = [...defs];
            try { tools.push(uiToolDef('json')); executors.set('show_ui', showUiExecutor); } catch { /* show_ui stays out */ }
            return { ok: true, setup: build(id, tools, executors, `${BASE_SYSTEM} Prefer the specific show_* tools; use show_ui only when none fits.`) };
        }
        const loaded = await loadOptional(['core/conversation/a2uiVisual.mts', 'core/conversation/a2uiVisuals.mts', 'core/conversation/a2uiHtml.mts', 'core/conversation/showVisual.mts'], options.visualModule);
        if ('reason' in loaded) return { ok: false, reason: loaded.reason };
        const defs = toolsFromModule(loaded.mod).filter((d) => d.function.name === 'show_visual');
        const exec = executorFromModule(loaded.mod);
        if (!defs.length || !exec) return { ok: false, reason: `${path.basename(loaded.file)} exports no show_visual definition or no execute* function` };
        return { ok: true, setup: build(id, defs, new Map([['show_visual', exec]]), `${BASE_SYSTEM} Use show_visual for a visual explanation, a chart or a dashboard drawn as HTML and CSS.`) };
    } catch (err) {
        return { ok: false, reason: (err as Error).message };
    }
}
