/**
 * What the plan cards and the questions card decide, pure: ports of the web's
 * Builder/chat/markdownText.ts (stripListMarker), questionAnswers.ts
 * (answersToText) and the state logic PlanInlineCard.tsx and PlanReview.tsx
 * keep inline. Pinned by planModel.lockstep.test.ts.
 */

import type { BuilderPlan, BuilderQuestion, QuestionAnswer } from './types';

type Translate = (key: string, fallback: string, params?: Record<string, string | number>) => string;

// A "1." or "- " the model put in front of a plan line would show twice beside
// the view's own numbering. Only a marker followed by a space goes.
const LIST_MARKER = /^\s*(?:(?:\d{1,3}[.)]|[-*•])\s+)+/;

export function stripListMarker(line: unknown): string {
    const text = String(line ?? '');
    return text.replace(LIST_MARKER, '').trim() || text.trim();
}

// A prompt or an answer is one line in the text the model receives.
const oneLine = (text: string): string => String(text ?? '').replace(/\s*\n\s*/g, ' ').trim();

/** The answers as the model receives them, and as the saved conversation keeps them. */
export function answersToText(answers: readonly QuestionAnswer[]): string {
    return answers.map(({ prompt, answer }) => `Q: ${oneLine(prompt)}\nA: ${oneLine(answer)}`).join('\n\n');
}

/** Per question: the picked option (default 0, the recommendation) and the typed text, which counts only while its row is on. */
export interface QuestionPicks {
    picked: Readonly<Record<string, number>>;
    otherOn: Readonly<Record<string, boolean>>;
    otherText: Readonly<Record<string, string>>;
}

/** The answer one question sends: the typed text when its row is on and holds something, else the picked option. */
export function typedAnswer(id: string, picks: QuestionPicks): string {
    return picks.otherOn[id] ? (picks.otherText[id] || '').trim() : '';
}

/** What "Send answers" sends: every question answered, a skipped one with the recommendation. */
export function collectAnswers(questions: readonly BuilderQuestion[], picks: QuestionPicks): QuestionAnswer[] {
    return questions.map((x) => {
        const typed = typedAnswer(x.id, picks);
        const chosen = picks.picked[x.id] ?? 0;
        return { prompt: x.prompt, answer: typed || (x.options[chosen] ?? ''), suggested: !typed && chosen === 0 };
    });
}

export type PlanSectionKey = 'steps' | 'assumptions' | 'prerequisites' | 'tests';

export interface PlanSection {
    key: PlanSectionKey;
    title: string;
    icon: 'ListChecks' | 'CircleQuestionMark' | 'ShieldCheck' | 'FlaskConical';
    lines: string[];
}

/** The plan's sections that have lines, in the web's order, each line without its list marker. */
export function planSections(plan: BuilderPlan, t: Translate): PlanSection[] {
    const all: [PlanSectionKey, string, PlanSection['icon']][] = [
        ['steps', t('automations.assistant.steps', 'The steps'), 'ListChecks'],
        ['assumptions', t('automations.assistant.assumptions', 'What I assume'), 'CircleQuestionMark'],
        ['prerequisites', t('automations.assistant.prerequisites', 'What is needed'), 'ShieldCheck'],
        ['tests', t('automations.assistant.tests', 'How I will test it'), 'FlaskConical'],
    ];
    return all
        .filter(([key]) => plan[key].length > 0)
        .map(([key, title, icon]) => ({ key, title, icon, lines: plan[key].map(stripListMarker) }));
}

/** The plan in the chat: done, building now, waiting for a button, or nothing to show. */
export type InlinePlanState =
    | { kind: 'built' }
    | { kind: 'building' }
    | { kind: 'action'; resume: boolean }
    | null;

export function inlinePlanState(plan: BuilderPlan | null | undefined, running: boolean): InlinePlanState {
    if (!plan?.id) return null;
    if (plan.status === 'built') return { kind: 'built' };
    // `building` with no turn running is a build that stopped half way: it gets a button.
    if (plan.status === 'building' && running) return { kind: 'building' };
    if (running || !['review', 'paused', 'building'].includes(plan.status ?? '')) return null;
    return { kind: 'action', resume: plan.status !== 'review' };
}

export interface PlanReviewState {
    /** A build that stopped before the plan was finished. */
    stopped: boolean;
    paused: boolean;
    canBuild: boolean;
    built: boolean;
}

export function planReviewState(plan: BuilderPlan, running: boolean): PlanReviewState {
    const stopped = plan.status === 'building' && !running;
    return {
        stopped,
        paused: plan.status === 'paused',
        canBuild: plan.status === 'review' || plan.status === 'paused' || stopped,
        built: plan.status === 'built',
    };
}

/** The sentence over the plan review's buttons. */
export function planWaitingText(t: Translate, status: string | null | undefined, stopped: boolean): string {
    if (stopped) return t('automations.assistant.plan_build_stopped', 'The build stopped before the plan was finished. Ask the assistant to fix what went wrong, or continue the plan.');
    if (status === 'paused') return t('automations.assistant.plan_paused', 'Building is paused. Continue to allow the next step.');
    return t('automations.assistant.plan_waiting', 'The flow stays unchanged until you approve this plan.');
}
