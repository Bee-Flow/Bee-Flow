import { useLayoutEffect, useRef, useState } from 'react';
import { toast } from '../../shared/Toast';
import { computeRunFocus } from './flow/runFocus';
import { getScopedGraph } from './flow/flowletScope';
import useFormOverlayAutoOpen from './flow/useFormOverlayAutoOpen';
import { runWithCallerNotice } from './callerNotice';
import { acknowledgeCallerNotice, fetchCallerNotice } from '@/api/queries/automation/callerNotice';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { runStartRefusal } from '@/api/queries/automation/runAccess';
import { runOutcomeToast, toastStepLabel } from './runs/runOutcomeToast';
import { runPhase } from './runs/runPhase';
import { formSessionFor, isBareForm, isPrimary, stepStart, triggerById, triggerInput, type ExecuteRequest } from './runs/stepStart';
import type { BuilderTab } from './useBuilderTabUrl';
import type { Dispatch, SetStateAction } from 'react';
import type useAutomationApi from '@/hooks/useAutomationApi';
import type { RunStartBody, RunStartReply } from '@/hooks/useAutomationApi';
import type useAutomationBuilderStream from '@/hooks/useAutomationBuilderStream';
import type { ExecuteStepResult, SideEffectStep } from '@/hooks/automationBuilder/useRunControls';
import type useConfirm from '../../shared/useConfirm';
import type { FlowDefinition, FlowStep } from './flow/types';
import type { FormRunMode, FormRunStart, FormRunStartResult, FormTestSession } from './formRunContract';

type Stream = ReturnType<typeof useAutomationBuilderStream>;
type Confirm = ReturnType<typeof useConfirm>['confirm'];

export interface UseBuilderRunsOptions {
    api: Pick<ReturnType<typeof useAutomationApi>, 'run' | 'dryRun' | 'formTest'>;
    /** The run on the canvas, its rows and the step executing now. */
    state: Pick<Stream['state'], 'dryRun' | 'steps' | 'executingStepId'>;
    effectiveDef: FlowDefinition | null;
    canvasVisible?: boolean;
    scopeKey?: string | null;
    executeStep: Stream['executeStep'];
    /** Follow a run by the id the server gave it; resolves when it first pauses or ends. */
    followRun: Stream['followRun'];
    /** Follow a journey (or its continuation) by any of its run ids. */
    continueRun: Stream['continueRun'];
    setRunResult: Stream['setRunResult'];
    flushDraft?: () => Promise<{ id?: string | null; draftRevision?: string; definition?: FlowDefinition | null } | null | undefined>;
    ensureAutomationCreated: (defForCreate?: FlowDefinition | null) => Promise<string | undefined>;
    noteManagedRefusal: (e: unknown) => boolean;
    /** The shell's own busy flag (a start request, a save, an activate). */
    busy: boolean;
    setBusy: (busy: boolean) => void;
    setError: Dispatch<SetStateAction<string | null>>;
    confirm: Confirm;
    setTab: (tab: BuilderTab) => void;
}

/** Execute options as the canvas and the step editor hand them over (runs/stepStart.ts). */
export type { ExecuteRequest } from './runs/stepStart';

type ToastRun = Parameters<typeof runOutcomeToast>[1];

/** A trigger id from a handler argument: the hotkey hands over nothing, the split button a click event. */
function triggerIdArg(arg: unknown): string | null {
    return typeof arg === 'string' && arg ? arg : null;
}

/** The steps a 409 side_effects_need_confirm names, by the labels on the canvas. */
function sideEffectNames(def: FlowDefinition | null | undefined, steps: SideEffectStep[]): string {
    const graph = [def?.trigger, ...(def?.triggers || []), ...(def?.steps || [])].filter(Boolean) as FlowStep[];
    return steps.map((s) => {
        const onCanvas = graph.find(g => g.id === s.stepId);
        return String(onCanvas?.label || s.label || s.tool || s.stepId);
    }).join(', ');
}

function confirmLive(confirm: Confirm, t: TranslateFn) {
    return confirm({
        title: t('automation_testing.run_live.confirm_title', 'Run this automation for real?'),
        description: t('automation_testing.run_live.confirm_description', 'Every step performs its action: sending messages, writing data, and anything else in the flow. Approvals in it go to you only.'),
        confirmLabel: t('automation_testing.run_live.confirm', 'Run it'),
        destructive: true,
    });
}

/**
 * The overlay's page one: the answers go through the form's own submission
 * path (POST /:id/form-test), so uploads are claimed, picks read and the
 * trigger carries the form's headers, as a visitor's run would (studio F8).
 */
async function sendFormTest(api: UseBuilderRunsOptions['api'], mode: FormRunMode, aid: string, body: RunStartBody, ask: { confirm: Confirm; t: TranslateFn; untilStepId?: string | null }): Promise<RunStartReply | null | 'declined'> {
    const form = {
        ...(body.expectedRevision ? { expectedRevision: body.expectedRevision } : {}),
        values: (body.triggerPayload || {}) as Record<string, unknown>,
        ...(body.triggerStepId ? { triggerStepId: body.triggerStepId } : {}),
        mode,
        // "Test step" on a step after a bare form: the run ends after that step.
        ...(ask.untilStepId ? { untilStepId: ask.untilStepId } : {}),
        respond: 'created' as const,
    };
    if (mode === 'dry') return api.formTest<RunStartReply>(aid, form);
    const started = await runWithCallerNotice<RunStartReply>(
        { run: (id, b) => api.formTest<RunStartReply>(id, b as typeof form), getCallerNotice: fetchCallerNotice, ackCallerNotice: acknowledgeCallerNotice },
        aid, form, ask.confirm, ask.t,
    );
    return started.declined ? 'declined' : started.result;
}

type StartInput = RunStartBody | ((saved: FlowDefinition | null) => RunStartBody | null);

async function reviewedBody(input: StartInput, flush: UseBuilderRunsOptions['flushDraft'], current: FlowDefinition | null) {
    const saved = await flush?.();
    const body = typeof input === 'function' ? input(saved?.definition ?? current) : input;
    if (body && saved?.draftRevision) return { ...body, expectedRevision: saved.draftRevision };
    return body;
}

function startFailure(t: TranslateFn, input: StartInput, error: unknown) {
    const fallback = (error as Error).message;
    if (typeof input === 'function' || !input.valuesFromRunId) return fallback;
    switch ((error as { code?: string }).code) {
        case 'preview_trigger_changed':
            return t('automation_history.changed_start', 'The original start is missing or has changed. Choose a run with the same start as this draft.');
        case 'caller_run_not_capturable':
            return t('automation_history.private', 'This run used personal connections. Choose a run with shared connections.');
        case 'test_data_not_on_prd':
            return t('automation_history.production', 'Testing with past data is unavailable in production.');
        case 'preview_needs_live_run':
        case 'run_not_finished':
        case 'run_not_found':
            return t('automation_history.unavailable', 'These values are unavailable. Choose a finished run that used real data.');
        default:
            return fallback;
    }
}

function resolveTrigger(def: FlowDefinition | null, id: string | null, t: TranslateFn) {
    const tr = triggerById(def, id);
    if (id && !tr) throw new Error(t('automation_testing.start.trigger_removed', 'That start was removed. Choose a start again.'));
    return tr;
}

type Confirmation = Extract<ExecuteStepResult, { kind: 'needs_confirm' }>;

function confirmExecution(confirm: Confirm, t: TranslateFn, def: FlowDefinition | null, plan: Confirmation) {
    const live = t('automation_edits.execute_live', 'These steps may send messages or write data for real: {steps}.', { steps: sideEffectNames(def, plan.steps) });
    const simulated = plan.simulated.length
        ? t('automation_edits.simulated', 'Simulated steps include {steps}.', { steps: sideEffectNames(def, plan.simulated.map(stepId => ({ stepId }))) })
        : '';
    return confirm({
        title: t('automation_edits.execute_title', 'Run these actions for real?'),
        description: [live, simulated].filter(Boolean).join(' '),
        confirmLabel: t('automation_testing.execute_confirm.confirm', 'Run them'),
        destructive: true,
    });
}

function savedStepOptions(saved: Awaited<ReturnType<NonNullable<UseBuilderRunsOptions['flushDraft']>>>) {
    return {
        ...(saved?.id ? { automationId: saved.id } : {}),
        ...(saved?.draftRevision ? { expectedRevision: saved.draftRevision } : {}),
    };
}

async function executeReviewed(
    execute: (planToken?: string) => Promise<ExecuteStepResult>,
    def: FlowDefinition | null,
    confirm: Confirm,
    t: TranslateFn,
) {
    const first = await execute();
    if (first?.kind !== 'needs_confirm') return first;
    if (!first.planToken || !first.steps.length) {
        throw new Error(t('automation_edits.no_plan', 'The execution plan is unavailable. Nothing was started.'));
    }
    if (!await confirmExecution(confirm, t, def, first)) return first;
    const second = await execute(first.planToken);
    if (second?.kind === 'needs_confirm') {
        throw new Error(t('automation_edits.plan_changed', 'The execution plan changed. Review it again before running.'));
    }
    return second;
}

/**
 * Running the automation from the editor: ▶ Execute on one step, Dry run, the
 * confirmed Run live, and the form test overlay a form trigger opens instead.
 *
 * Every start asks the server to answer as soon as the run exists (respond
 * 'created'), and the canvas follows the run by that id (useFollowedRun); the
 * toast comes when the run pauses or ends, worded from its phase. A start
 * answers with what happened (declined, skipped, started with its id), never
 * with "done".
 *
 * One run at a time: while a start is in flight, a step executes, the followed
 * run is running or the form overlay is open, Dry run, Run live, the hotkey and
 * the header menu do nothing (`runBlocked`).
 */
export default function useBuilderRuns({
    api, state, effectiveDef, scopeKey = null, canvasVisible = false, executeStep, followRun, continueRun, setRunResult,
    ensureAutomationCreated, flushDraft, noteManagedRefusal, busy, setBusy, setError, confirm, setTab,
}: UseBuilderRunsOptions) {
    const { t } = useTranslation();
    // The form test overlay: a FormTestSession while open, null otherwise.
    const [formTest, setFormTest] = useState<FormTestSession | null>(null);
    // A start between the click and the server's answer. A ref, so a second
    // press in the same tick (Cmd+Enter twice) already sees it.
    const startingRef = useRef(false);
    // A run started from THIS builder session: one that parks on a form page
    // opens the overlay by itself (dry runs pause for real too, D1).
    const startedHereRef = useRef(false);
    const runInFlight = !!state.dryRun && runPhase(state.dryRun).phase === 'running';
    const startBlocked = busy || !!state.executingStepId || runInFlight;
    const runBlocked = startBlocked || !!formTest;

    const toastSettled = useRunNotice(canvasVisible && !formTest, effectiveDef, t);

    /** The start request itself: a dry run pauses for real; a live run is a test run of the working copy. */
    const sendStart = async (mode: FormRunMode, aid: string, body: RunStartBody, webhookId?: string): Promise<RunStartReply | null | 'declined'> => {
        if (mode === 'dry') {
            const request = { ...body, ...(!body.valuesFromRunId && { pauses: 'real' as const }), respond: 'created' } as const;
            return webhookId ? api.dryRun<RunStartReply>(aid, request, webhookId) : api.dryRun<RunStartReply>(aid, request);
        }
        // `test: true` runs the working copy (what is on the canvas). The first
        // run on the caller's own connections waits for a one-time notice
        // (callerNotice.ts); declining starts nothing.
        const started = await runWithCallerNotice<RunStartReply>(
            { run: (id, b) => api.run<RunStartReply>(id, b as RunStartBody), getCallerNotice: fetchCallerNotice, ackCallerNotice: acknowledgeCallerNotice },
            aid, { ...body, test: true, respond: 'created' }, confirm, t,
        );
        return started.declined ? 'declined' : started.result;
    };

    /** The server answered: follow the run by its id, or show a run that is already over. */
    const startedFrom = (r: RunStartReply | null, mode: FormRunMode): FormRunStartResult => {
        if (r?.skipped) {
            const message = r.message || t('automation_testing.start.nothing_to_run', 'Nothing to run against yet.');
            toast.info(message);
            return { kind: 'skipped', message };
        }
        const runId = r?.runId || r?.run?.id;
        if (!runId) throw new Error(t('automation_testing.start.no_run', 'The run did not start.'));
        startedHereRef.current = true;
        if (r?.run && runPhase(r.run).phase !== 'running') {
            setRunResult(r.run, r.steps);
            toastSettled(r.run, r.steps);
        } else {
            void followRun(runId, { kind: 'full', testMode: mode }).then((settled) => { if (settled) toastSettled(settled.run, settled.steps); });
        }
        return { kind: 'started', runId };
    };

    /**
     * Start a whole-flow run (`viaForm`: through the form's own submission
     * path, bounded to end after `untilStepId` when it names one). Throws a
     * refusal (the overlay shows it); the header callers swallow it after setError.
     */
    const startRun = async (mode: FormRunMode, input: StartInput, viaForm: false | { untilStepId?: string | null } = false, webhookId?: string): Promise<FormRunStartResult> => {
        if (startingRef.current) return { kind: 'declined' };
        startingRef.current = true;
        setBusy(true); setError(null);
        try {
            const body = await reviewedBody(input, flushDraft, effectiveDef);
            if (!body) return { kind: 'declined' };
            const aid = await ensureAutomationCreated();
            if (!aid) {
                const message = t('automation_testing.start.needs_steps', 'Add a trigger and at least one step before running.');
                setError(message);
                return { kind: 'skipped', message };
            }
            const reply = viaForm ? await sendFormTest(api, mode, aid, body, { confirm, t, untilStepId: viaForm.untilStepId }) : await sendStart(mode, aid, body, webhookId);
            return reply === 'declined' ? { kind: 'declined' } : startedFrom(reply, mode);
        } catch (e: unknown) {
            if (noteManagedRefusal(e)) throw e;
            const message = (mode === 'live' && runStartRefusal(t, e)) || startFailure(t, input, e);
            if (!canvasVisible && typeof input !== 'function' && input.valuesFromRunId) toast.error(message);
            else setError(message);
            throw e;
        } finally {
            startingRef.current = false;
            setBusy(false);
        }
    };

    const blocked = () => runBlocked || startingRef.current;
    const openSession = (session: FormTestSession) => { setTab('build'); setFormTest(session); };

    const needsQuestion = () => toast.info(t('automation_testing.start.form_needs_question', 'Add at least one question to this form first.'));
    // The form, sample and revision must come from the same saved draft.
    // The form may have changed during the last 600ms of typing.
    const fromHeader = async (mode: FormRunMode, fromTrigger: unknown) => {
        if (blocked()) return;
        if (mode === 'live' && !await confirmLive(confirm, t)) return;
        await startRun(mode, def => {
            const tr = resolveTrigger(def, triggerIdArg(fromTrigger), t);
            const session = formSessionFor(tr);
            if (isBareForm(tr) || (mode === 'live' && session)) {
                if (session) openSession(mode === 'live' ? { ...session, mode, liveConfirmed: true } : { ...session, mode });
                else needsQuestion();
                return null;
            }
            return triggerInput(def, tr);
        }).catch(() => {});
    };
    const onWebhookTest = async (addressId: string, triggerPayload: object): Promise<FormRunStartResult> => {
        if (blocked() || !addressId) return { kind: 'declined' };
        return startRun('dry', { triggerPayload }, false, addressId);
    };

    /**
     * The overlay's Submit on page one (formRunContract.ts). The answers ARE the
     * trigger payload, as a real submission hands them over. 'live' asks the Run
     * live confirm once per overlay session (RUN-04).
     */
    const onFormTestRun: FormRunStart = async (answers, { mode }) => {
        if (startBlocked || startingRef.current) {
            return { kind: 'declined', message: t('automation_testing.start.another_run', 'Another run is still going. Wait for it, or stop it first.') };
        }
        const session = formTest;
        if (mode === 'live' && !session?.liveConfirmed) {
            if (!await confirmLive(confirm, t)) return { kind: 'declined' };
            setFormTest(f => (f ? { ...f, liveConfirmed: true } : f));
        }
        return startRun(mode, def => {
            const tr = resolveTrigger(def, session?.triggerStepId || null, t);
            return { triggerPayload: answers, ...(tr && !isPrimary(def, tr) ? { triggerStepId: tr.id } : {}) };
        }, { untilStepId: session?.untilStepId });
    };

    /**
     * ▶ Execute (and Retry from here) with the trigger's data, or the form page
     * to fill in first (stepStart). Executing a trigger runs with THAT trigger's
     * sample and id. Live sends and writes need a confirmed plan, including
     * those in the selected step and any step before or after it.
     */
    const runStep = async (stepId: string, opts: ExecuteRequest = {}): Promise<ExecuteStepResult> => {
        if (blocked()) return null;
        startingRef.current = true;
        try {
            const saved = await flushDraft?.();
            if (flushDraft && !saved) throw new Error(t('automation_testing.start.needs_steps', 'Add a trigger and at least one step before running.'));
            const definition = getScopedGraph(saved?.definition ?? effectiveDef, scopeKey);
            const start = scopeKey
                ? { input: { ...opts, layerKey: scopeKey } }
                : stepStart(definition, state, stepId, opts);
            if ('form' in start) {
                if (start.form) openSession(start.form);
                else needsQuestion();
                return null;
            }
            const merged = { ...start.input, ...savedStepOptions(saved) };
            const execute = async (planToken?: string) => {
                const result = await executeStep(stepId, planToken ? { ...merged, planToken, confirmSideEffects: true } : merged);
                if (result?.kind !== 'changed') return result;
                noteManagedRefusal(result.error);
                return null;
            };
            return await executeReviewed(execute, definition, confirm, t);
        } catch (error) {
            if (!noteManagedRefusal(error)) setError((error as Error).message);
            return null;
        } finally {
            startingRef.current = false;
        }
    };
    const handleExecuteStep = (stepId: string, opts?: ExecuteRequest) => runStep(stepId, opts);
    const handleRetryFromStep = (stepId: string, opts: Omit<ExecuteRequest, 'mode'> = {}) => runStep(stepId, { ...opts, mode: 'from' });

    // The overlay opens by itself on a page a run started here parks on, and stays closed when closed (RUN-11).
    const { closeFormTest, openFormOverlay } = useFormOverlayAutoOpen({ steps: state.steps, runId: state.dryRun?.id, startedHereRef, formTest, setFormTest });

    /** The overlay and the approval bar hand the canvas a run to follow, a continuation included. */
    const onFollowRun = (runId: string) => { if (runId) void continueRun(runId); };

    /**
     * "Restart with the current version" (tests-and-docs F9): a dry run of the
     * working copy that replays the answers and decisions of `runId`, so a fix
     * made while a test waited needs no retyping (POST /:id/dry-run answersFromRunId).
     */
    const restart = async (runId: string, withValues: boolean) => {
        if (!runId || blocked()) return;
        const body = withValues ? { valuesFromRunId: runId } : { answersFromRunId: runId };
        const result = await startRun('dry', body).catch(() => null);
        if (withValues && result?.kind === 'started') setTab('build');
    };

    return {
        formTest, handleExecuteStep, handleRetryFromStep, onFormTestRun, onFollowRun,
        onDryRun: (fromTrigger: unknown = null) => fromHeader('dry', fromTrigger),
        onRunLive: (fromTrigger: unknown = null) => fromHeader('live', fromTrigger),
        onRestartWithAnswers: (id: string) => restart(id, false),
        onPreviewRun: (id: string) => restart(id, true),
        onWebhookTest, closeFormTest, openFormOverlay, runBlocked,
    };
}

function useRunNotice(visible: boolean, effectiveDef: FlowDefinition | null, t: TranslateFn) {
    // The canvas already announces a completed simulation. A start can
    // settle after switching tabs or opening a drawer, so read visibility then.
    const visibleCanvas = useRef<FlowDefinition | null>(null);
    useLayoutEffect(() => {
        visibleCanvas.current = visible ? effectiveDef : null;
        return () => { visibleCanvas.current = null; };
    }, [visible, effectiveDef]);

    // The run row as the server answered it; the toast reads its status, profile and outcome.
    return (run: unknown, steps: unknown) => {
        const row = run as ToastRun;
        const { isDry, phase } = runPhase(row);
        const definition = visibleCanvas.current;
        if (phase === 'done' && definition && Array.isArray(steps)) {
            const focus = computeRunFocus({
                definition, runSteps: steps, dryFinished: isDry, incomplete: row?.outcome?.code === 'partial', phase,
            });
            if (focus?.state === 'dry_done' || focus?.state === 'partial') return;
        }
        runOutcomeToast(t, row, { stepLabel: toastStepLabel(effectiveDef, row, steps) });
    };
}
