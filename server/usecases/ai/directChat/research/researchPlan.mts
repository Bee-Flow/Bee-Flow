/**
 * The plan of an Investigate run: one forced-tool call (submit_research_plan) on the planner's model, read back into
 * a plan the run can trust.
 *
 * The planner sees the conversation's tail (tokenised, the newest message with its files as they are), the turn's
 * volatile context block, the notes of the last investigation in this conversation, and the sources the researchers
 * have. It picks a mode: research (steps), answer (nothing to look up) or clarify (questions first, through the
 * existing questions card). Whatever comes back is clamped; nothing usable gives one fallback step with the newest
 * message as its question.
 */

import { createRequire } from 'node:module';
import type { ResearchLimits } from './researchLimits.mts';
import type { ResearchRun, ResearchTurn, TurnMessage } from './researchRun.mts';
import { clientStopped, runCall } from './researchRun.mts';
import type { ResearchComplexity, ResearchDepth, ResearchMode, ResearchSourceKind } from './researchSnapshot.mts';
import type { ResearchToolSet } from './researchTools.mts';
import { planToolDef, plannerPrompt } from './researchPrompts.mts';
import { resolveRoleModel, type RoleModel } from './researchModels.mts';
import { logResearchCall } from './researchUsage.mts';

const nodeRequire = createRequire(import.meta.url);
const log = nodeRequire('../../../../telemetry/log') as { warn: (...a: unknown[]) => void };

export interface PlanStep { id: string; round: 1 | 2; question: string; lookFor: string; sources: ResearchSourceKind[]; depth: ResearchDepth }
export interface ResearchPlan {
    mode: ResearchMode; reason: string; title: string; language: string; context: string;
    complexity: ResearchComplexity; steps: PlanStep[]; clarify: unknown;
}

export interface ForcedToolResult { structured: unknown; usage?: unknown; stopReason?: string | null }
export type ChatForcedTool = (modelId: string, messages: unknown[], tool: unknown, options: Record<string, unknown>) => Promise<ForcedToolResult>;

const QUESTION_MAX = 600;
const LOOK_FOR_MAX = 600;
const CONTEXT_MAX = 4000;
const VOLATILE_MAX = 8000;
const TAIL_MESSAGES = 12;
const TAIL_CHARS = 24_000;
const FALLBACK_QUESTION_MAX = 500;
const DEFAULT_LANGUAGE = 'the language of the person\'s newest message';
export const FALLBACK_LOOK_FOR = 'The facts that answer this question, with their sources.';

const clip = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Today as the turn's Now: line writes it (core/llm/clock.js), in the person's time zone. */
export function todayOf(turn: Pick<ResearchTurn, 'timezone'>): { today: string; timezone: string } {
    const clock = nodeRequire('../../../../core/llm/clock') as { formatLocalNow: (tz?: string | null) => string; DEFAULT_TZ: string };
    return { today: clock.formatLocalNow(turn.timezone ?? undefined), timezone: turn.timezone || clock.DEFAULT_TZ };
}

/** The text of a message's content: a string, or the text parts of a content-part list. */
export function textOf(content: unknown): string {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content.map((p) => (p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : '')).filter(Boolean).join('\n');
}

interface StoredRow { role?: unknown; swarm?: unknown }
interface StoredSnapshot { version?: unknown; mode?: unknown; steps?: Array<{ question?: unknown; findings?: unknown }> }

function historyRows(turn: Pick<ResearchTurn, 'resolvedHistory'>): StoredRow[] {
    return Array.isArray(turn.resolvedHistory) ? turn.resolvedHistory as StoredRow[] : [];
}

function lastAssistant(turn: Pick<ResearchTurn, 'resolvedHistory'>): StoredRow | null {
    const rows = historyRows(turn);
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i]?.role === 'assistant') return rows[i];
    return null;
}

/** Clarifying questions may be asked: the switch is on, the message carries no form answers, and the last answer did not ask already. */
export function clarifyAllowed(turn: Pick<ResearchTurn, 'formAnswers' | 'resolvedHistory'>, limits: Pick<ResearchLimits, 'clarify'>): boolean {
    if (!limits.clarify || turn.formAnswers) return false;
    const previous = lastAssistant(turn)?.swarm as StoredSnapshot | undefined;
    return !(previous && typeof previous === 'object' && previous.mode === 'clarify');
}

/** The questions and findings of the last investigation in this conversation (a v2 snapshot), capped. */
export function previousNotes(turn: Pick<ResearchTurn, 'resolvedHistory'>, maxChars: number): string {
    const rows = historyRows(turn);
    for (let i = rows.length - 1; i >= 0; i--) {
        const s = rows[i]?.role === 'assistant' ? rows[i].swarm as StoredSnapshot | undefined : undefined;
        if (!s || typeof s !== 'object' || s.version !== 2 || !Array.isArray(s.steps)) continue;
        const text = s.steps
            .filter((st) => typeof st?.findings === 'string' && st.findings.trim())
            .map((st) => `Question: ${clip(st.question, QUESTION_MAX)}\n${String(st.findings).trim()}`)
            .join('\n\n');
        if (!text) continue;
        return maxChars > 0 && text.length > maxChars ? `${text.slice(0, maxChars)}\n[shortened]` : text;
    }
    return '';
}

function isNewestUser(messages: TurnMessage[], i: number): boolean {
    for (let j = messages.length - 1; j >= 0; j--) if (messages[j].role === 'user') return j === i;
    return false;
}

/** The conversation's tail for the planner: user and assistant text, the newest user message as it is. */
export function conversationTail(messages: TurnMessage[]): TurnMessage[] {
    const out: TurnMessage[] = [];
    let chars = 0;
    for (let i = messages.length - 1; i >= 0 && out.length < TAIL_MESSAGES; i--) {
        const m = messages[i];
        if (m.role !== 'user' && m.role !== 'assistant') continue;
        if (isNewestUser(messages, i)) {
            out.unshift({ role: 'user', content: m.content });
            chars += textOf(m.content).length;
            continue;
        }
        const text = textOf(m.content);
        if (!text.trim()) continue;
        if (chars + text.length > TAIL_CHARS) break;
        chars += text.length;
        out.unshift({ role: m.role, content: text });
    }
    return out;
}

/** The newest user message's text, for a fallback step. */
export function newestQuestion(turn: Pick<ResearchTurn, 'messages' | 'message'>): string {
    for (let i = turn.messages.length - 1; i >= 0; i--) {
        if (turn.messages[i].role === 'user') return textOf(turn.messages[i].content).trim().slice(0, FALLBACK_QUESTION_MAX);
    }
    return String(turn.message || '').slice(0, FALLBACK_QUESTION_MAX);
}

function volatileText(turn: Pick<ResearchTurn, 'volatileMessage'>): string {
    const c = turn.volatileMessage?.content;
    return (typeof c === 'string' ? c : textOf(c)).slice(0, VOLATILE_MAX);
}

type ApplyTokenMap = (a: { conversationId: unknown; messages: unknown[] }) => TurnMessage[];
/** Outbound messages with the conversation's known values as placeholders (core/dlp/applyTokenMapToOutbound.js). */
export function tokenised(turn: Pick<ResearchTurn, 'convId'>, messages: TurnMessage[]): TurnMessage[] {
    const { applyTokenMapToMessages } = nodeRequire('../../../../core/dlp/applyTokenMapToOutbound') as { applyTokenMapToMessages: ApplyTokenMap };
    return applyTokenMapToMessages({ conversationId: turn.convId, messages });
}

export function plannerMessages(turn: ResearchTurn, run: ResearchRun, tools: ResearchToolSet, allowClarify: boolean): TurnMessage[] {
    const { today, timezone } = todayOf(turn);
    const system = plannerPrompt({
        today, timezone, clarifyAllowed: allowClarify, maxSteps: run.limits.maxSteps,
        context: volatileText(turn), previousNotes: previousNotes(turn, run.limits.previousNotesChars), sources: tools.summary,
    });
    return tokenised(turn, [{ role: 'system', content: system }, ...conversationTail(turn.messages)]);
}

function readSources(raw: unknown, available: readonly ResearchSourceKind[]): ResearchSourceKind[] {
    const list = Array.isArray(raw) ? raw.filter((s): s is ResearchSourceKind => available.includes(s as ResearchSourceKind)) : [];
    const unique = [...new Set(list)];
    return unique.length > 0 ? unique : [...available];
}

/** One step as the planner or the gap check wrote it, or null without a question. */
export function readStep(raw: unknown, id: string, round: 1 | 2, available: readonly ResearchSourceKind[]): PlanStep | null {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const question = clip(r.question, QUESTION_MAX);
    if (!question) return null;
    return {
        id, round, question,
        lookFor: clip(r.lookFor, LOOK_FOR_MAX) || FALLBACK_LOOK_FOR,
        sources: readSources(r.sources, available),
        depth: r.depth === 'analysis' ? 'analysis' : 'lookup',
    };
}

function readSteps(raw: unknown, limits: Pick<ResearchLimits, 'maxSteps'>, available: readonly ResearchSourceKind[]): PlanStep[] {
    const steps: PlanStep[] = [];
    for (const item of Array.isArray(raw) ? raw : []) {
        if (limits.maxSteps > 0 && steps.length >= limits.maxSteps) break;
        const step = readStep(item, `s${steps.length + 1}`, 1, available);
        if (step) steps.push(step);
    }
    return steps;
}

function fallbackStep(question: string, available: readonly ResearchSourceKind[]): PlanStep {
    return { id: 's1', round: 1, question: question || 'The person\'s newest message', lookFor: FALLBACK_LOOK_FOR, sources: [...available], depth: 'lookup' };
}

export function fallbackPlan(question: string, tools: Pick<ResearchToolSet, 'available'>): ResearchPlan {
    if (tools.available.length === 0) return noSourcesPlan();
    return {
        mode: 'research', reason: 'planner_fallback', title: question.slice(0, 80), language: DEFAULT_LANGUAGE, context: '',
        complexity: 'normal', steps: [fallbackStep(question, tools.available)], clarify: null,
    };
}

function noSourcesPlan(): ResearchPlan {
    return { mode: 'answer', reason: 'no_sources', title: '', language: DEFAULT_LANGUAGE, context: '', complexity: 'simple', steps: [], clarify: null };
}

function readClarify(raw: unknown, allowClarify: boolean): unknown {
    if (!allowClarify) return null;
    const { normalizeAskForm } = nodeRequire('../../../../core/conversation/askForm.mts') as { normalizeAskForm: (a: unknown) => { form: unknown } | { error: string } };
    const read = normalizeAskForm(raw);
    return 'form' in read ? read.form : null;
}

/** The planner's answer as a plan the run can trust. */
function readMode(r: Record<string, unknown>, allowClarify: boolean): { mode: ResearchMode; clarify: ResearchPlan['clarify'] } {
    const mode: ResearchMode = r.mode === 'answer' || r.mode === 'clarify' ? r.mode : 'research';
    if (mode !== 'clarify') return { mode, clarify: null };
    const clarify = readClarify(r.clarify, allowClarify);
    return clarify ? { mode, clarify } : { mode: 'research', clarify: null };
}

function readComplexity(v: unknown): ResearchComplexity {
    return v === 'simple' || v === 'complex' ? v : 'normal';
}

export function readPlan(structured: unknown, limits: Pick<ResearchLimits, 'maxSteps'>, tools: Pick<ResearchToolSet, 'available'>, fallbackQuestion: string, { clarifyAllowed: allowClarify = true }: { clarifyAllowed?: boolean } = {}): ResearchPlan {
    if (tools.available.length === 0) return noSourcesPlan();
    if (!structured || typeof structured !== 'object' || Array.isArray(structured)) return fallbackPlan(fallbackQuestion, tools);
    const r = structured as Record<string, unknown>;
    const { mode, clarify } = readMode(r, allowClarify);
    let steps = mode === 'research' ? readSteps(r.steps, limits, tools.available) : [];
    if (mode === 'research' && steps.length === 0) steps = [fallbackStep(fallbackQuestion, tools.available)];
    return {
        mode, reason: clip(r.reason, 300), title: clip(r.title, 200), language: clip(r.language, 60) || DEFAULT_LANGUAGE,
        context: clip(r.context, CONTEXT_MAX), complexity: readComplexity(r.complexity), steps, clarify,
    };
}

function defaultChatForcedTool(): ChatForcedTool {
    const llmClient = nodeRequire('../../../../core/llm/llmClient') as { chatForcedTool: ChatForcedTool };
    return (modelId, messages, tool, options) => llmClient.chatForcedTool(modelId, messages, tool, options);
}

/** The options of a forced-tool call on a role model: its tier's reasoning, a capped output. */
export function forcedOptions(run: ResearchRun, model: RoleModel, maxTokens: number): Record<string, unknown> {
    const cap = model.options?.maxTokens && model.options.maxTokens > 0 ? Math.min(maxTokens, model.options.maxTokens) : maxTokens;
    return { signal: run.signal, maxTokens: cap, temperature: 0.2, reasoningEffort: model.options?.reasoningEffort };
}

export async function planResearch(turn: ResearchTurn, run: ResearchRun, tools: ResearchToolSet, deps: { chatForcedTool?: ChatForcedTool } = {}): Promise<ResearchPlan> {
    const fallbackQuestion = newestQuestion(turn);
    if (tools.available.length === 0) return noSourcesPlan();
    const allowClarify = clarifyAllowed(turn, run.limits);
    const model = await resolveRoleModel(turn, run, run.limits.tiers.planner);
    run.snapshot.models.planner = { tier: model.tier, modelId: model.modelId };
    const startedAt = Date.now();
    try {
        const forced = deps.chatForcedTool ?? defaultChatForcedTool();
        const messages = plannerMessages(turn, run, tools, allowClarify);
        const tool = planToolDef({ maxSteps: run.limits.maxSteps, clarifyAllowed: allowClarify, sources: tools.available });
        const options = forcedOptions(run, model, 6000);
        const result = await runCall(run, model.modelId, (signal) => forced(model.modelId, messages, tool, { ...options, signal }));
        await logResearchCall(turn, run, { role: 'planner', stepId: null, modelId: model.modelId, tier: model.tier, usage: result?.usage, stopReason: result?.stopReason ?? null, startedAt });
        return readPlan(result?.structured, run.limits, tools, fallbackQuestion, { clarifyAllowed: allowClarify });
    } catch (e) {
        // Only the person's stop ends the turn quietly. A hard stop (or an adapter's own abort) falls back to one
        // step, which does not start after the stop: the run then fails with its error, not a bubble that just ends.
        if (clientStopped(turn)) throw e;
        if (!run.signal.aborted) log.warn('[Research] the planner failed; one step with the question itself:', (e as Error).message);
        return fallbackPlan(fallbackQuestion, tools);
    }
}
