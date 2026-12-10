/**
 * The words of the Investigate card and its sheet: one literal t() call per text, picked through a map (never a
 * composed key), and the singular or plural key by the count. The same keys and English as the web's card.
 */

import type { TranslateFn } from '@/core/i18n';
import { tierLabel } from '@/features/chat/model/tiers';
import {
    splitElapsed,
    type ResearchActivity,
    type ResearchHeadline,
    type ResearchPhaseId,
    type ResearchStep,
    type ResearchView,
} from '@/shared/stream';

type Words = (t: TranslateFn) => string;
type StepStatus = ResearchStep['status'];
type SourceKind = ResearchStep['sources'][number];

const HEADLINE: Record<ResearchHeadline, Words> = {
    planning: (t) => t('chat_research.state_planning', 'Making a plan…'),
    researching: (t) => t('chat_research.state_researching', 'Looking things up…'),
    reviewing: (t) => t('chat_research.state_reviewing', 'Checking for gaps…'),
    writing: (t) => t('chat_research.state_writing', 'Writing the answer…'),
    done: (t) => t('chat_research.state_done', 'Investigated'),
    failed: (t) => t('chat_research.state_failed', 'The investigation failed'),
    stopped: (t) => t('chat_research.state_stopped', 'Stopped'),
    answer: (t) => t('chat_research.answer_mode', 'No new research needed: answered from the conversation'),
    clarify: (t) => t('chat_research.clarify_mode', 'A few questions first'),
    no_sources: (t) => t('chat_research.no_sources', 'Nothing was looked up: web search is off and no sources are available'),
};

export const headlineText = (t: TranslateFn, headline: ResearchHeadline): string => HEADLINE[headline](t);

const PHASE: Record<ResearchPhaseId, Words> = {
    plan: (t) => t('chat_research.phase_plan', 'Plan'),
    research: (t) => t('chat_research.phase_research', 'Research'),
    review: (t) => t('chat_research.phase_review', 'Check'),
    write: (t) => t('chat_research.phase_write', 'Answer'),
};

export const phaseText = (t: TranslateFn, id: ResearchPhaseId): string => PHASE[id](t);

const STEP_STATUS: Record<StepStatus, Words> = {
    pending: (t) => t('chat_research.step_pending', 'Waiting'),
    running: (t) => t('chat_research.step_running', 'Working…'),
    done: (t) => t('chat_research.step_done', 'Done'),
    failed: (t) => t('chat_research.step_failed', 'Failed'),
    stopped: (t) => t('chat_research.step_stopped', 'Stopped'),
};

export const stepStatusText = (t: TranslateFn, status: StepStatus): string => STEP_STATUS[status](t);

const SOURCE_KIND: Record<SourceKind, Words> = {
    web: (t) => t('chat_research.step_sources_web', 'Web'),
    internal: (t) => t('chat_research.step_sources_internal', 'Your sources'),
    files: (t) => t('chat_research.step_sources_files', 'Attached files'),
};

export const sourceKindText = (t: TranslateFn, kind: SourceKind): string => SOURCE_KIND[kind](t);

/** "Searched: vat rates 2026", by the kind of call; the tool's name when the server sent no label. */
export function activityText(t: TranslateFn, activity: ResearchActivity): string {
    const label = activity.label || activity.toolName;
    switch (activity.kind) {
        case 'search': return t('chat_research.activity_searched', 'Searched: {label}', { label });
        case 'read': return t('chat_research.activity_read', 'Read: {label}', { label });
        case 'internal': return t('chat_research.activity_internal', 'Looked in: {label}', { label });
        case 'file': return t('chat_research.activity_file', 'Read file: {label}', { label });
        default: return t('chat_research.activity_tool', 'Used: {label}', { label });
    }
}

/** What went wrong with a step, or null when nothing did. */
export function stepErrorText(t: TranslateFn, step: ResearchStep): string | null {
    if (step.error === 'model_error') return t('chat_research.step_error_model', 'The model call failed');
    if (step.error === 'empty') return t('chat_research.step_error_empty', 'No notes came back');
    if (step.error === 'stopped' || step.status === 'stopped') return t('chat_research.step_stopped', 'Stopped');
    return null;
}

export function elapsedText(t: TranslateFn, ms: number): string {
    const { m, s } = splitElapsed(ms);
    return m > 0
        ? t('chat_research.elapsed_minutes', '{m} min {s} s', { m, s })
        : t('chat_research.elapsed_seconds', '{s} s', { s });
}

/** "12 sources found · 5 read". */
export function countersText(t: TranslateFn, found: number, read: number): string {
    const foundText = found === 1
        ? t('chat_research.sources_found', '1 source found', { count: found })
        : t('chat_research.sources_found_plural', '{count} sources found', { count: found });
    const readText = read === 1
        ? t('chat_research.sources_read', '1 read', { count: read })
        : t('chat_research.sources_read_plural', '{count} read', { count: read });
    return `${foundText} · ${readText}`;
}

export function summaryDoneText(t: TranslateFn, count: number, elapsed: string): string {
    return count === 1
        ? t('chat_research.summary_done', 'Investigated 1 question in {elapsed}', { count, elapsed })
        : t('chat_research.summary_done_plural', 'Investigated {count} questions in {elapsed}', { count, elapsed });
}

export function stepsProgressText(t: TranslateFn, done: number, total: number): string {
    return t('chat_research.steps_progress', '{done} of {total} questions done', { done, total });
}

/** The check's outcome: no gaps, or how many follow-up questions it added. */
export function reviewText(t: TranslateFn, added: number): string {
    if (added <= 0) return t('chat_research.review_complete', 'Check: no gaps found');
    return added === 1
        ? t('chat_research.review_added', 'Check: 1 follow-up question added', { count: added })
        : t('chat_research.review_added_plural', 'Check: {count} follow-up questions added', { count: added });
}

export function limitTexts(t: TranslateFn, view: ResearchView): string[] {
    return view.limitsHit.map((limit) => (limit === 'time'
        ? t('chat_research.limit_time', 'Stopped early: the time limit was reached')
        : t('chat_research.limit_tokens', 'Stopped early: the usage limit was reached')));
}

/** The answer's links against the sources read: how many are not among them, or that every one is. */
export function citationText(t: TranslateFn, view: ResearchView): { text: string; unmatched: boolean } | null {
    const citations = view.citations;
    if (!citations) return null;
    const count = Math.max(citations.unmatched.length, citations.links - citations.matched);
    if (count > 0) {
        const text = count === 1
            ? t('chat_research.citations_unmatched', '1 link in the answer is not among the sources read', { count })
            : t('chat_research.citations_unmatched_plural', '{count} links in the answer are not among the sources read', { count });
        return { text, unmatched: true };
    }
    if (citations.links > 0) {
        return { text: t('chat_research.citations_all_matched', 'Every link in the answer comes from the sources read'), unmatched: false };
    }
    return null;
}

/** "Fast · model-id": the tier through the app's own tier label, never a colour of its own. */
export function modelUsedText(t: TranslateFn, tier: string | null, modelId: string | null): string | null {
    if (!modelId) return null;
    if (!tier) return modelId;
    return t('chat_research.model_used', '{tier} · {model}', { tier: tierLabel(tier), model: modelId });
}

export function writtenWithText(t: TranslateFn, view: ResearchView): string | null {
    const writer = view.models.writer;
    if (!writer) return null;
    return t('chat_research.written_with', 'Answer written with {tier}', { tier: tierLabel(writer.tier) });
}

export function runStatsText(t: TranslateFn, view: ResearchView): string {
    const tokens = view.usage.inputTokens + view.usage.outputTokens;
    return t('chat_research.run_stats', '{calls} model calls · {tokens} tokens', {
        calls: view.usage.calls.toLocaleString(),
        tokens: tokens.toLocaleString(),
    });
}

/** The sheet's heading: "Investigation: <title>", or the tier's name for a run without a title. */
export function sheetTitle(t: TranslateFn, view: Pick<ResearchView, 'title'>): string {
    return view.title
        ? t('chat_research.activity_title', 'Investigation: {title}', { title: view.title })
        : t('chat_research.name', 'Investigate');
}
