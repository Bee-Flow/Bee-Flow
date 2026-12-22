import { useEffect, useMemo, useState } from 'react';
import type { RefObject } from 'react';
import { checkOutcome } from '@/hooks/appBuilderStream/checkOutcome';
import type { TeamRunView } from '@/hooks/appBuilderStream/team';
import type { BuilderEngine, BuilderMessage, BuilderTodo, BuilderTurn } from '@/hooks/builderStream';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { ToolDraft } from '../editor/ghostCellDraft';
import type { BuildCueCall, BuildCueValue, BuildPhaseInfo } from '../editor/BuildCueContext';
import type { AppDefinition } from '../inspector/appDefinition';
import { describeAppToolCall } from './appToolCallDisplay';
import type { AppToolCall } from './appToolCallDisplay';
import { callsOf, progressLabel, provisionalIssue } from './activitySummary';
import { countComponents } from './builderPaneModel';
import type { EditorChrome } from './builderPaneModel';
import { plainLine } from './conversationCopy';
import type { DoneInfo, RevealCue } from './useBuilderTurn';

interface BuildCueInputs {
    running: boolean;
    messages: BuilderMessage[];
    turn: BuilderTurn | null;
    engine: BuilderEngine | null;
    toolDraft: ToolDraft | null;
    todos: BuilderTodo[];
    currentPhase: BuildPhaseInfo | null;
    reveal: RevealCue | null;
    awaitingInput: boolean;
    validationErrors: boolean;
    doneInfoRef: RefObject<DoneInfo | null>;
    definitionRef: RefObject<AppDefinition | null>;
    chromeRef: RefObject<EditorChrome | null>;
}

/** The camera needs the actual ids, the banner only needs words. Avoid copying
 * entire tool results, implementation names or long lists into this surface. */
function canvasCall(call: AppToolCall | undefined, t: TranslateFn, def: AppDefinition | null): BuildCueCall | null {
    if (!call) return null;
    if (provisionalIssue(call)) return { name: call.name, title: t('studio_visual.adjusting', 'Checking what needs adjusting…'), added: [], ok: false };
    const row = describeAppToolCall(call, t, def);
    const name = call.name;
    const added = row.added.map(({ id, type }) => ({ id, type }));
    if (name?.startsWith('app_code_') || !row.verbLabel) {
        return { name, title: progressLabel(name, t), added, ok: true };
    }
    const detail = row.added.length > 1 ? null : plainLine(row.detail) || null;
    return { name, title: plainLine(row.title), detail, added, ok: true };
}

function skippedReason(call: AppToolCall | undefined, t: TranslateFn) {
    if (!call || call.ok !== false || call.corrected || provisionalIssue(call)) return null;
    const reason = call.errorSaid ? plainLine(call.error) : '';
    return reason || t('studio_conversation.skipped', 'The assistant couldn’t apply part of your request.');
}

function cleanDraft(draft: ToolDraft | null): ToolDraft | null {
    if (!draft) return null;
    const items = draft.items.map(item => ({ ...item, label: plainLine(item?.label) || null }));
    return { ...draft, items };
}

function activePhase(name?: string): BuildCueValue['phase'] {
    if (name === 'app_finalize') return 'finishing';
    if (name === 'app_dry_run' || name === 'app_run_tests' || name === 'app_code_render') return 'checking';
    return 'building';
}

function unfinishedCheck(report: unknown) {
    const run = checkOutcome(report);
    return !!run && (run.verdict !== 'passed' || run.proposal === 'discarded' || run.changed
        || !run.summary.total || run.summary.passed !== run.summary.total);
}

function unfinishedTeam(team?: TeamRunView) {
    if (!team) return false;
    return !team.result?.finalized || !!team.result.left.length || team.result.failed > 0
        || team.checks.some(c => c.status === 'failed' || c.reason === 'error');
}

function beforeFirstOutput(turn: BuilderTurn | null, tail: BuilderMessage | undefined) {
    return !turn?.firstEventAt && !tail?.content && !tail?.thinkingParts?.length
        && !(Array.isArray(tail?.toolCalls) && tail.toolCalls.length);
}

// The stream validates raster images before adding them. Only images after
// this turn's assistant bubble can replace the empty canvas.
function screenshots(messages: BuilderMessage[], tail: BuilderMessage | undefined) {
    if (!tail?.isStreaming) return undefined;
    const shots: NonNullable<BuildCueValue['previews']> = {};
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i];
        if (message.role === 'user' || (message.role === 'assistant' && !message.kind && !message.continuation)) break;
        const { kind, fromUser, viewport, dataUrl } = message;
        if (kind !== 'image' || fromUser || typeof dataUrl !== 'string') continue;
        if (viewport === 'desktop' || viewport === 'tablet' || viewport === 'mobile') shots[viewport] ??= dataUrl;
    }
    return shots;
}

function useScreenPreviews(running: boolean, messages: BuilderMessage[], tail: BuilderMessage | undefined) {
    const shots = running ? screenshots(messages, tail) : undefined;
    const desktop = shots?.desktop, tablet = shots?.tablet, mobile = shots?.mobile;
    return useMemo(() => desktop || tablet || mobile ? { desktop, tablet, mobile } : undefined, [desktop, tablet, mobile]);
}

function phaseLabel(phase: BuildPhaseInfo | null) {
    return phase ? { ...phase, label: plainLine(phase.label) || null } : null;
}

function screenCount(def: AppDefinition | null) {
    return def?.screens?.length ?? 0;
}

/** Publish a small, human-readable snapshot at milestones. Streaming answer
 * characters alone never move the camera or restart the canvas timer. */
export function useBuildCue({
    running, messages, turn, engine, toolDraft, todos, currentPhase, reveal, awaitingInput,
    validationErrors, doneInfoRef, definitionRef, chromeRef,
}: BuildCueInputs) {
    const { t } = useTranslation();
    // The first leg's actual send time stays put across automatic continuations.
    const sentAt = turn?.sentAt ?? null;
    const [start, setStart] = useState({ running, at: sentAt });
    if (start.running !== running) setStart({ running, at: running ? sentAt : start.at });
    const tail = messages.findLast(m => m.role === 'assistant' && !m.kind);
    const previews = useScreenPreviews(running, messages, tail);
    const lastToolCalls = tail?.toolCalls;
    const check = tail?.testOutcome;
    const team = tail?.teamRun as TeamRunView | undefined;
    const waitingForFirstToken = running && beforeFirstOutput(turn, tail);
    const cleanTodos = useMemo(() => turn?.hasChecklistUpdate ? todos.map((item, index) => ({
        text: taskLabel(item.text, index, t), done: item.done,
    })) : [], [todos, t, turn?.hasChecklistUpdate]);
    const pending = useMemo(() => cleanDraft(toolDraft), [toolDraft]);
    useEffect(() => {
        const publish = chromeRef.current?.publishBuildCue;
        if (!publish) return;
        const done = doneInfoRef.current;
        if (!running && !done) {
            publish(null);
            return;
        }
        const calls = callsOf(lastToolCalls);
        const lastOk = calls.findLast(c => c.ok !== false);
        const def = definitionRef.current;
        const needsAttention = validationErrors || unfinishedCheck(check) || unfinishedTeam(team)
            || calls.some(call => call.ok === false && !call.corrected);
        publish({
            running,
            previews,
            startedAt: start.at,
            phase: activePhase(pending?.name ?? lastOk?.name),
            lastCall: canvasCall(lastOk, t, def),
            skipped: skippedReason(calls.at(-1), t),
            todos: cleanTodos,
            phaseInfo: phaseLabel(currentPhase),
            engine, turn, toolDraft: pending, reveal,
            finalized: !!done?.finalized,
            stopped: !!done?.stopped,
            outcome: done ? { at: done.at, saved: done.saved, failed: done.failed, needsAttention, awaitingInput } : undefined,
            componentCount: countComponents(def),
            screenCount: screenCount(def),
        });
    }, [running, previews, doneInfoRef, lastToolCalls, definitionRef, start.at, cleanTodos, currentPhase, engine, turn,
        pending, reveal, t, validationErrors, check, team, awaitingInput, chromeRef]);
    return { waitingForFirstToken, activeTask: cleanTodos.find(item => !item.done)?.text };
}

const technicalWords = new Set([
    'react', 'tsx', 'jsx', 'typescript', 'hook', 'hooks', 'render', 'rendering', 'assertion', 'assertions', 'viewport',
]);
const checkWords = new Set(['test', 'verify', 'check', 'preview', 'journey', 'controleer', 'testen']);
const setupWords = new Set(['component', 'build', 'wire', 'implement', 'refactor']);

function namedPart(word: string) {
    if (word.length < 3 || word[0] < 'A' || word[0] > 'Z') return false;
    for (let i = 1; i < word.length; i++) {
        const c = word[i];
        if (c < 'a' || c > 'z') return i > 1 && c >= 'A' && c <= 'Z';
    }
    return false;
}

function isTechnical(word: string, index: number, words: string[]) {
    return technicalWords.has(word) || (words[index - 1] === 'css' && (word === 'module' || word === 'modules'));
}

/** Only short checklist labels belong on the canvas. Match complete words
 * so ordinary instructions such as “Preview the customer list” stay intact. */
export function taskLabel(value: unknown, index: number, t: TranslateFn) {
    const raw = typeof value === 'string' && value.length <= 512 ? value.trim() : '';
    const action = raw.endsWith('.') || raw.endsWith('!') ? raw.slice(0, -1) : raw;
    if (['finalize', 'finalise', 'app_finalize'].includes(action.toLowerCase())) {
        return t('studio_conversation.check_draft', 'Review the draft');
    }
    const line = plainLine(raw);
    if (!line) return t('studio_conversation.canvas_step', 'Step {n}', { n: index + 1 });
    const tokens = line.split(/\W+/);
    const words = tokens.map(word => word.toLowerCase());
    const technical = words.some(isTechnical);
    const named = tokens.some(namedPart);
    if ((technical || named) && words.some(word => checkWords.has(word))) {
        return t('studio_conversation.try_part', 'Try the controls in Preview');
    }
    if (technical || (named && words.some(word => setupWords.has(word)))) {
        return t('studio_conversation.prepare_part', 'Set up the interactive part');
    }
    return line;
}
