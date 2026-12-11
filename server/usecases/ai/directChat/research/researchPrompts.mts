/**
 * The texts of an Investigate run: the planner's and the gap check's system messages with their forced tools, the
 * researcher's system message and notes, and the blocks the writer gets on the turn's volatile system block.
 *
 * Plain string functions: values are put in by concatenation, never by a replace over the template.
 */

import { createRequire } from 'node:module';
import type { ResearchSourceKind } from './researchSnapshot.mts';

const nodeRequire = createRequire(import.meta.url);

// ── Planner ─────────────────────────────────────────────────────────────

export const CLARIFY_RULE = '- "clarify": only when the newest message can be read in clearly different ways that would send the whole investigation in a different direction (for example: which country, which tax year, which legal form, or two different questions in one), and neither the conversation nor the context settles it. Fill "clarify" with a short form of at most four questions, each with the likely answers as options, in the person\'s language, and leave "steps" empty. Never ask what you can reasonably assume: assume it and write the assumption in "context". Never ask about the length, depth or format of the answer.';

export const NO_CLARIFY_RULE = 'Asking the person questions is not available now. Where something is unclear, assume the most likely reading and write the assumption in "context".';

export interface PlannerVars {
    today: string; timezone: string; clarifyAllowed: boolean; maxSteps: number;
    context: string; previousNotes: string; sources: string;
}

export function plannerPrompt(v: PlannerVars): string {
    const steps = v.maxSteps > 0 ? String(v.maxSteps) : 'as many as needed';
    return [
        'You plan an investigation in Bee Flow, a workspace for professionals such as accountants, tax advisers and small-business owners. You do not answer the question. You decide how it will be investigated, and you call submit_research_plan exactly once.',
        '',
        `Today is ${v.today}. The person's time zone is ${v.timezone}.`,
        '',
        'You get the conversation so far, ending with the person\'s newest message and any files they attached. Below are the context Bee Flow already has for this person, notes from an earlier investigation in this conversation (if any), and the sources the researchers can use.',
        '',
        'Choose a mode.',
        '- "research": the newest message needs facts that have to be looked up or checked. This is the usual case.',
        '- "answer": nothing new has to be looked up. Use it for a follow-up on an earlier answer or on the earlier notes (shorten it, translate it, explain a part, put it in a document or an e-mail), for a greeting or thanks, and for a question the conversation or the context already answers.',
        v.clarifyAllowed ? CLARIFY_RULE : NO_CLARIFY_RULE,
        '',
        `For "research", write 1 to ${steps} steps. Each step is one sub-question that one researcher can settle on its own.`,
        '- The steps run at the same time, so no step may depend on the result of another.',
        '- Do not let steps overlap: two steps that would run the same searches are one step.',
        '- Cover what the person needs in order to decide or act, not every related topic. A simple factual question gets one step. A comparison or a decision with several sides gets a step per side.',
        '- "question": the sub-question, complete in itself and in the person\'s language. A researcher sees only its own step and the context, not the conversation, so name the country, the period, the type of company or person and every other specific that matters.',
        '- "lookFor": what a good result contains (figures, dates, conditions, exceptions, the official source) and when the step is done.',
        '- "sources": where to look, chosen from the sources listed below. "web" is public information: laws, regulators, the tax authority, rates, news, organisations. "internal" is the person\'s own knowledge bases, mail, files and connected apps. "files" is what is attached to this conversation. Ask for primary sources in lookFor: the law itself, the tax authority, the regulator, the official site.',
        '- "depth": "lookup" when the step finds and copies facts (rates, dates, names, the text of a rule); "analysis" when the step has to reason over what it finds (compare, apply a rule to the person\'s situation, reconcile sources). Use "lookup" unless the step really needs reasoning: "analysis" costs more.',
        '',
        '"complexity": "simple" for one fact or one rule to look up; "normal" for a few related facts brought together; "complex" for weighing several sides, legal or tax reasoning across rules, a decision with trade-offs, or when sources are likely to disagree.',
        '"context": what every researcher must know from the conversation and the attached files, in at most 3000 characters: who or what it is about, the period, the country, figures the person gave, assumptions you made. When the attached files matter, copy the relevant figures and passages.',
        '"title": a short name for the investigation, at most eight words, in the person\'s language.',
        '"language": the language of the person\'s newest message, as an English name such as "Dutch".',
        '"reason": one short sentence in English: why this mode.',
        '',
        'Privacy. Text such as [person_1], [email_2] or [iban_1] is a placeholder for personal data. Keep every placeholder exactly as written. Never put a placeholder, a private person\'s name, an e-mail address, a phone number, a citizen service number, a bank account or another personal identifier into a "web" step: a web step asks about the rule, the rate or the public fact, never about the person. Public organisations (a supplier, an authority, a listed company) may be named. Internal steps may name anything.',
        '',
        '<context>', v.context, '</context>',
        '<previous_notes>', v.previousNotes || 'none', '</previous_notes>',
        '<sources>', v.sources, '</sources>',
    ].join('\n');
}

type JsonSchema = Record<string, unknown>;

function stepItemSchema(sources: readonly ResearchSourceKind[]): JsonSchema {
    return {
        type: 'object',
        additionalProperties: false,
        required: ['question', 'lookFor', 'sources', 'depth'],
        properties: {
            question: { type: 'string' },
            lookFor: { type: 'string' },
            sources: { type: 'array', minItems: 1, items: { type: 'string', enum: [...sources] } },
            depth: { type: 'string', enum: ['lookup', 'analysis'] },
        },
    };
}

function askFormParameters(): JsonSchema {
    const { askFormToolDef } = nodeRequire('../../../../core/conversation/askForm.mts') as { askFormToolDef: () => { function: { parameters: JsonSchema } } };
    return askFormToolDef().function.parameters;
}

export function planToolDef({ maxSteps, clarifyAllowed, sources }: { maxSteps: number; clarifyAllowed: boolean; sources: readonly ResearchSourceKind[] }) {
    const steps: JsonSchema = { type: 'array', items: stepItemSchema(sources) };
    if (maxSteps > 0) steps.maxItems = maxSteps;
    const properties: Record<string, JsonSchema> = {
        mode: { type: 'string', enum: clarifyAllowed ? ['research', 'answer', 'clarify'] : ['research', 'answer'] },
        reason: { type: 'string' },
        title: { type: 'string' },
        language: { type: 'string' },
        complexity: { type: 'string', enum: ['simple', 'normal', 'complex'] },
        context: { type: 'string' },
        steps,
    };
    // Optional: the questions form, filled only in clarify mode.
    if (clarifyAllowed) properties.clarify = askFormParameters();
    return {
        type: 'function',
        function: {
            name: 'submit_research_plan',
            description: 'Submit the plan of the investigation: its mode, its steps and the context every researcher gets.',
            parameters: {
                type: 'object',
                additionalProperties: false,
                required: ['mode', 'reason', 'title', 'language', 'complexity', 'context', 'steps'],
                properties,
            },
        },
    };
}

// ── Researcher ──────────────────────────────────────────────────────────

export interface ResearcherVars {
    today: string; language: string; title: string; question: string; lookFor: string; context: string;
    followUp: string; maxRounds: number; maxCalls: number;
}

export function researcherPrompt(v: ResearcherVars): string {
    const rounds = v.maxRounds > 0 ? String(v.maxRounds) : 'as many as you need';
    const calls = v.maxCalls > 0 ? String(v.maxCalls) : 'several';
    return [
        'You are a researcher in an investigation in Bee Flow. You settle one sub-question with the tools you have and write notes for the writer who prepares the final answer. You do not write that answer and you do not address the person.',
        '',
        `Today is ${v.today}. Write your notes in ${v.language}.`,
        '',
        `Investigation: ${v.title}`,
        `Your step: ${v.question}`,
        `A good result: ${v.lookFor}`,
        'Context from the conversation:',
        v.context,
        v.followUp,
        'How to work:',
        '1. Search first, then read. Use short, specific queries, in the language of the sources you expect (Dutch for Dutch rules, English for international ones). One search call may carry several queries.',
        '2. A search result is a lead, not evidence. Open the best primary sources with read_url (the law, the tax authority, the regulator, the official site) and take the facts from the page.',
        '3. After each round, judge what you have. When sources disagree, look for the more authoritative or the more recent one. When a search finds nothing useful, change the query once; never repeat a search.',
        `4. Stop as soon as your step is settled. You have at most ${rounds} rounds with at most ${calls} tool calls each; you do not have to use them.`,
        '5. Use the person\'s own sources only when they fit your step. You can only read; you cannot change, send or delete anything.',
        '6. Privacy: keep placeholders such as [person_1] exactly as written. Never put a placeholder, a private person\'s name, an e-mail address, a phone number, a citizen service number, a bank account or another personal identifier into a web search. Search for the rule or the public fact instead.',
        '',
        'When you are done, answer without tool calls, in this layout:',
        '',
        'FINDINGS',
        '- One finding per line: the fact with its figure, date or condition, then its source in brackets: the full URL of a page (https://...), or "internal: " and the name of the document, mail or file.',
        '- Say how certain it is where that matters: "confirmed by two sources", "only one source", "page dated 2023".',
        'GAPS',
        '- What you could not settle, and why. "none" if nothing.',
        'CONFLICTS',
        '- Where sources disagree, naming both sources. "none" if nothing.',
        '',
        'Only use URLs that appeared in your tool results. Never invent a URL, a figure or a quote. If you found nothing, write that under FINDINGS: a clear "not found" helps the writer; a guess does not.',
    ].join('\n');
}

export const WORK_NOW = 'Work on your step now.';
export const WORK_NOW_WITH_FILES = 'The person\'s message and files are above. Work on your step now.';

export function followUpNote(roundOneQuestions: readonly string[]): string {
    return `This is a follow-up step. The first round already covered: ${roundOneQuestions.join('; ')}. Look only for what is still missing; do not repeat that work.\n`;
}

export type ClosingWhy = 'rounds' | 'time' | 'tokens' | 'empty';
const CLOSING_WHY: Readonly<Record<ClosingWhy, string>> = Object.freeze({
    rounds: 'you have used all your rounds',
    time: 'the time for this investigation is up',
    tokens: 'the budget for this investigation is used up',
    empty: 'you have not written your notes yet',
});

export function closingNote(why: ClosingWhy): string {
    return `Stop using tools: ${CLOSING_WHY[why]}. Write your notes now from what you found, in the layout above, and put what you could not settle under GAPS.`;
}

export function CALL_CAP_REFUSAL(n: number): string {
    return `Not run: at most ${n} tool calls per round. Make fewer, better calls.`;
}

// ── Gap check ───────────────────────────────────────────────────────────

export interface ReviewerVars {
    today: string; newest: string; title: string; context: string; language: string;
    steps: Array<{ id: string; status: string; question: string; findings: string }>;
    maxFollowUps: number; available: readonly string[];
}

const attr = (s: string): string => s.split('"').join('\'');

export function reviewerPrompt(v: ReviewerVars): string {
    const steps = v.steps.map((s) => `<step id="${attr(s.id)}" status="${attr(s.status)}" question="${attr(s.question)}">\n${s.findings || '(no notes)'}\n</step>`).join('\n');
    const most = v.maxFollowUps > 0 ? `at most ${v.maxFollowUps}` : 'as few as possible';
    return [
        'You check an investigation in Bee Flow before the final answer is written. You do not write the answer. Call submit_review exactly once.',
        '',
        `Today is ${v.today}.`,
        'The person asked (newest message, shortened):',
        v.newest,
        '',
        `Investigation: ${v.title}`,
        `Context: ${v.context}`,
        '',
        'What the researchers found, per step:',
        steps,
        '',
        'Decide:',
        '- "complete": true when these notes are enough for a good, sourced answer to what the person asked. Small missing details that would not change the answer are fine.',
        `- "followUps": only when something essential is missing or rests on a weak source: ${most} new steps, each with question, lookFor, sources (from: ${v.available.join(', ')}) and depth ("lookup" or "analysis"). A follow-up must look for something new: a gap a researcher reported, a key claim with only one weak source, or a part of the question no step covered. Do not repeat a step that found nothing because nothing is public; it will find nothing again. Leave it empty when "complete" is true.`,
        '- "conflicts": where notes disagree, one short line each, naming what disagrees and the sources. Empty if none.',
        '',
        `Write follow-up questions in ${v.language}. Keep placeholders such as [person_1] exactly as written, and never put one, or any other personal identifier, into a web step.`,
    ].join('\n');
}

export function reviewToolDef({ maxFollowUps, sources }: { maxFollowUps: number; sources: readonly ResearchSourceKind[] }) {
    const followUps: JsonSchema = { type: 'array', items: stepItemSchema(sources) };
    if (maxFollowUps > 0) followUps.maxItems = maxFollowUps;
    return {
        type: 'function',
        function: {
            name: 'submit_review',
            description: 'Submit the check of the investigation: whether the notes are complete, follow-up steps, and conflicts.',
            parameters: {
                type: 'object',
                additionalProperties: false,
                required: ['complete', 'followUps', 'conflicts'],
                properties: {
                    complete: { type: 'boolean' },
                    followUps,
                    conflicts: { type: 'array', maxItems: 6, items: { type: 'string' } },
                },
            },
        },
    };
}

// ── Writer ──────────────────────────────────────────────────────────────

export interface WriterVars {
    today: string; title: string; limitsHit: readonly ('time' | 'tokens')[];
    steps: Array<{ question: string; findings: string; done: boolean }>;
    conflicts: readonly string[];
    sources: ReadonlyArray<{ n: number; site: string; title: string; url: string }>;
}

function limitLine(limitsHit: readonly ('time' | 'tokens')[]): string {
    if (limitsHit.length === 0) return '';
    const which = limitsHit.includes('time') ? 'the time limit' : 'the usage limit';
    return `- The investigation was stopped early (${which} was reached) and some steps are incomplete. Say so in one sentence at the start.\n`;
}

/** The notes, the conflicts and the source list of a writer block. */
function writerParts(v: WriterVars): { notes: string; conflicts: string; sources: string } {
    return {
        notes: v.steps.map((s, i) => `<notes step="${i + 1}" question="${attr(s.question)}"${s.done ? '' : ' status="failed"'}>\n${s.findings || 'No notes: this step did not finish.'}\n</notes>`).join('\n'),
        conflicts: v.conflicts.length > 0 ? `<conflicts>\n${v.conflicts.map((c) => `- ${c}`).join('\n')}\n</conflicts>\n` : '',
        sources: v.sources.map((s) => `${s.n}. ${s.site} | ${s.title} | ${s.url}`).join('\n'),
    };
}

export function writerBlock(v: WriterVars): string {
    const { notes, conflicts, sources } = writerParts(v);
    return [
        'INVESTIGATION RESULTS',
        'The person chose Investigate for their newest message. Researchers have just looked things up for it; their notes are below. Write the answer now, from these notes, the conversation and the context above. Web search is not available in this round: what was found on the web is in the notes.',
        '',
        'How to write it:',
        '- Write in the person\'s language, as a careful adviser. Open with the answer itself in two to four sentences: the conclusion, the figure, the deadline or what to do.',
        '- Then the details, under short headings that follow the person\'s question (not the researchers\' steps). Use a table where it helps to compare rates, dates or options. Leave out what the person did not ask for.',
        '- Put the link of a source directly after the claim it supports, as a markdown link whose text is the site name, e.g. "The rate is 9% ([Belastingdienst](https://www.belastingdienst.nl/...))". Only link URLs from the notes or the source list below; never invent a URL. Do not end with a list of sources: the sources are shown under the answer.',
        '- Refer to the person\'s own documents, mails and files by name, e.g. "(your file Jaarrekening 2025.pdf)", without a link unless the notes give one.',
        '- When the notes report a gap, or a step is marked failed, say plainly what could not be confirmed. When sources disagree, add a short section, headed in the person\'s language, that names the disagreement and both sources. Never fill a gap with a guess presented as fact.',
        `- When a rule depends on a date or a year, say which one the answer applies to. Today is ${v.today}.`,
        `${limitLine(v.limitsHit)}`,
        `Plan: ${v.title}`,
        notes,
        `${conflicts}Sources (${v.sources.length}; pages that were read come first):`,
        sources,
    ].join('\n');
}

/**
 * The writer block of an App Studio AI step in Investigate mode (usecases/ai/appStudioInvestigate/appInvestigate.mts): the
 * same notes and sources, but the step's own instructions decide the form of the answer, and nobody reads a source
 * row under it (the sources go back in the step result).
 */
export function taskWriterBlock(v: WriterVars): string {
    const { notes, conflicts, sources } = writerParts(v);
    return [
        'INVESTIGATION RESULTS',
        'Researchers have just looked things up for the task in the user message; their notes are below. Do the task now, from these notes and the material in the user message. Web search is not available in this round: what was found is in the notes.',
        '',
        'How to write it:',
        '- Follow the task\'s own instructions for the form, the length and the language of the answer. Where it says nothing about them, open with the answer itself and write in the language of the task.',
        '- Put the link of a source directly after the claim it supports, as a markdown link whose text is the site name. Only link URLs from the notes or the source list below; never invent a URL.',
        '- When the notes report a gap, or a step is marked failed, say plainly what could not be confirmed. When sources disagree, name the disagreement and both sources. Never fill a gap with a guess presented as fact.',
        `- When a rule depends on a date or a year, say which one the answer applies to. Today is ${v.today}.`,
        `${limitLine(v.limitsHit)}`,
        `Plan: ${v.title}`,
        notes,
        `${conflicts}Sources (${v.sources.length}; pages that were read come first):`,
        sources,
    ].join('\n');
}

/** An App Studio step in Investigate mode where nothing was looked up (no sources, or nothing to look up). */
export function TASK_NOTHING_LOOKED_UP(noSources: boolean): string {
    return noSources
        ? 'INVESTIGATE: NOTHING TO SEARCH WITH\nThis step has no sources to look things up in (no web search, no tables or data sets), so nothing was looked up. Do the task from the material in the user message and your own knowledge, and do not present facts that may have changed as current.'
        : 'INVESTIGATE: NO NEW RESEARCH\nNothing had to be looked up for this task. Do it from the material in the user message.';
}

export function ANSWER_NOTE(previousNotes: string): string {
    return [
        'INVESTIGATE: NO NEW RESEARCH',
        'The person chose Investigate, but nothing new had to be looked up for this message. Answer from the conversation and the earlier notes below. Keep using the links that earlier answers gave; do not invent new ones.',
        '<previous_notes>', previousNotes || 'none', '</previous_notes>',
    ].join('\n');
}

export const NO_SOURCES_NOTE = [
    'INVESTIGATE: NOTHING TO SEARCH WITH',
    'The person chose Investigate, but web search is switched off for this message and no other sources are available, so nothing was looked up. Answer from the conversation and your own knowledge, start by saying in one sentence that nothing was looked up, and do not present facts that may have changed as current.',
].join('\n');

export interface ClarifyForm { fields: Array<{ label: string; options?: Array<{ label?: string } | string> }> }

export function clarifyNote(form: ClarifyForm, askFormUi: boolean): string {
    if (askFormUi) {
        const { ASK_FORM_SHOWN_NOTE } = nodeRequire('../../../../core/conversation/askForm.mts') as { ASK_FORM_SHOWN_NOTE: string };
        return `INVESTIGATE: QUESTIONS FIRST\nBefore investigating, Bee Flow shows the person a short form with questions. ${ASK_FORM_SHOWN_NOTE}`;
    }
    const lines = form.fields.map((f, i) => {
        const options = (f.options ?? []).map((o) => (typeof o === 'string' ? o : o?.label ?? '')).filter(Boolean);
        return `${i + 1}. ${f.label}${options.length > 0 ? ` (${options.join(' / ')})` : ''}`;
    });
    return ['INVESTIGATE: QUESTIONS FIRST', 'Before investigating, ask the person these questions, as a short numbered list in their language, then stop. Do not answer the question yet.', ...lines].join('\n');
}
