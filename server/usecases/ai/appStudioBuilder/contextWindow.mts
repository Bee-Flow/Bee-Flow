/**
 * Fit one request without mutating the conversation, stored versions, or the
 * tool menu used by the permission gate. No model call is needed to compact.
 */
import { createRequire } from 'node:module';
import { modelMenu, nameOfTool } from './toolGuide.mts';
import type { ContextPlan } from './contextPlan.mts';

const nodeRequire = createRequire(import.meta.url);
const { estimateTokens } = nodeRequire('../../../core/llm/tokenBudget') as typeof import('../../../core/llm/tokenBudget.js');

type Message = { role?: string; content?: unknown };
type Request<T> = {
    plan: ContextPlan;
    messages: Message[];
    tools: T[];
    anchor: number;
    requested: number;
    opened?: string;
    repairing?: boolean;
};
type Item = { messages: Message[]; size: number };
const toolSizes = new WeakMap<object, number>();
const GUIDE = 'app_inspect_catalog';
const PRIORITY = [GUIDE, 'app_ask_questions', 'app_plan_team', 'app_propose_plan', 'app_finalize',
    'app_get_draft', 'app_find_nodes', 'app_get_node', 'app_update_component', 'app_add_screen',
    'app_add_components', 'app_code_component', 'app_get_data_model', 'app_list_tests', 'app_run_tests'];

/** Use a conservative fallback for dense JSON and scripts without spaces.
 * A data URL is an image, not millions of base64 language tokens. */
export function estimateInput(value: unknown): number {
    let images = 0;
    const text = JSON.stringify(value, (key, v: unknown) => {
        if (key === 'url' && typeof v === 'string' && v.startsWith('data:image/')) {
            images++;
            return 'image';
        }
        return v;
    }) ?? '';
    const bytes = Buffer.byteLength(text);
    return 4 + images * 2_048 + Math.max(estimateTokens(text), Math.ceil(text.length / 3.5 + (bytes - text.length) * 0.6));
}

function toolTokens(value: unknown) {
    if (!value || typeof value !== 'object') return estimateInput(value);
    const cached = toolSizes.get(value);
    if (cached !== undefined) return cached;
    const size = estimateInput(value);
    toolSizes.set(value, size);
    return size;
}

function tokens(tools: readonly unknown[]) {
    return tools.reduce<number>((total, tool) => total + toolTokens(tool), 0);
}

/** Only an especially tight window needs to page the tools. The index is
 * stable for this role. Reading an exact schema pins that tool on the next
 * request. The server continues to check the original role's menu. */
function page<T>(all: T[], available: number, opened?: string, repairing?: boolean) {
    const byName = new Map(all.map(tool => [nameOfTool(tool), tool]));
    if (!byName.has(GUIDE)) return { tools: all, index: '' };
    const index = '\n\nTools available on demand via app_inspect_catalog {components:["tool:app_tool_name"]}. '
        + 'Look up one exact name to make it callable on the next request. ' + [...byName.keys()].join(', ');
    // Keep the repair instructions executable on a paged menu. Selection
    // remains a subset of the tools the current role may call.
    const repair = repairing ? [GUIDE, 'app_code_read', 'app_code_edit', 'app_code_component', 'app_code_types'] : [];
    const priority = new Set([...repair, ...PRIORITY, ...byName.keys()]);
    // Keep an identical opening menu across ordinary follow-ups. Reserve
    // space for the tool requested by the model and append it at the end,
    // leaving the common prefix in the same order.
    const extra = opened && opened !== GUIDE ? byName.get(opened) : undefined;
    const tools: T[] = [];
    let left = available - estimateInput(index) - (extra ? toolTokens(extra) : 0);
    for (const name of priority) {
        const tool = byName.get(name);
        if (!tool || tool === extra) continue;
        const cost = toolTokens(tool);
        if (cost > left && name !== GUIDE) continue;
        left -= cost;
        tools.push(tool);
    }
    if (extra) tools.push(extra);
    return { tools, index };
}

function selectMenu<T>(request: Request<T>, available: number) {
    const { plan, tools, opened } = request;
    const detail = plan.compact ? 'minimal' : 'summary';
    const minimal = modelMenu(tools, detail);
    if (tokens(minimal) <= available) return { tools: minimal, index: '' };
    if (!plan.compact) {
        for (const level of ['short', 'minimal'] as const) {
            const candidate = modelMenu(tools, level);
            if (tokens(candidate) <= available) return { tools: candidate, index: '' };
        }
    }
    // Leave room for recent work instead of filling the last token with
    // rarely needed schemas. Buckets keep small variations in the current
    // question from reshuffling the menu and invalidating provider caches.
    const cap = Math.min(available, Math.floor(plan.inputLimit * 0.62));
    const pageSize = cap > 1024 ? Math.floor(cap / 512) * 512 : cap;
    return page(modelMenu(tools, 'minimal'), pageSize, opened, request.repairing);
}

/** Group previous conversation turns by user and in-progress rounds by
 * assistant. Tool results stay with the assistant message that owns them,
 * including parallel calls and signed provider parts. */
function groups(messages: Message[], start: 'user' | 'assistant'): Item[] {
    const result: Item[] = [];
    for (const m of messages) {
        if (!result.length || m.role === start) result.push({ messages: [], size: 0 });
        const last = result[result.length - 1];
        last.messages.push(m);
        last.size += estimateInput(m);
    }
    return result;
}

function sum(items: Item[]) {
    return items.reduce((total, item) => total + item.size, 0);
}

function keepRecent(history: Item[], rounds: Item[], left: number) {
    // Drop the oldest complete turns before any work on this request. A
    // review never loses the most recent result, even if it is large.
    let used = sum(history) + sum(rounds);
    let from = 0, round = 0;
    while (used > left && from < history.length) used -= history[from++].size;
    while (used > left && round < rounds.length - 1) used -= rounds[round++].size;
    return {
        history: history.slice(from).flatMap(g => g.messages),
        live: rounds.slice(round).flatMap(g => g.messages),
        removedHistory: from, removedRounds: round, used,
    };
}

function splitAt(messages: Message[], anchor: number) {
    const sys = messages[0]?.role === 'system' ? messages[0] : null;
    const head = sys ? 1 : 0;
    const start = Math.max(head, Math.min(anchor, messages.length - 1));
    return {
        sys,
        history: groups(messages.slice(head, start), 'user'),
        current: messages.slice(start, start + 1),
        rounds: groups(messages.slice(start + 1), 'assistant'),
    };
}

export function fitRequest<T>(request: Request<T>) {
    const { plan, requested } = request;
    // Keep headroom for provider formatting and output. A provider output
    // cap can be larger than its remaining space on a local model.
    const overhead = Math.ceil(plan.window * 0.06);
    const reserve = Math.min(requested, Math.floor(plan.window / 5));
    const budget = Math.min(plan.inputLimit, plan.window - overhead - reserve);
    const { sys, history, current, rounds } = splitAt(request.messages, request.anchor);
    const fixed = (sys ? estimateInput(sys) : 0) + estimateInput(current);
    const available = budget - fixed - (rounds.at(-1)?.size ?? 0);
    const { tools, index } = selectMenu(request, available);
    const prefix = index && sys ? { ...sys, content: String(sys.content) + index } : sys;
    const base = fixed + tokens(tools) + (index ? estimateInput(index) : 0);
    const take = keepRecent(history, rounds, budget - base);
    const estimated = base + take.used;
    const messages = [...(prefix ? [prefix] : []), ...take.history, ...current, ...take.live];
    const maxTokens = Math.max(0, Math.min(requested, plan.window - overhead - estimated));
    const info = {
        estimatedInput: estimated, inputLimit: budget, window: plan.window, maxOutput: maxTokens,
        offered: tools.length, available: request.tools.length,
        removedHistory: take.removedHistory, removedRounds: take.removedRounds,
    };
    return { ok: estimated <= budget && maxTokens > 0, messages, tools, maxTokens, info };
}
