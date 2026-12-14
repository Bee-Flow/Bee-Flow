/**
 * The sentence on its way to an assignment (./CoworkHomeComposer.tsx): what it says, what Bee read in it, what the owner
 * changed by hand, and creating the assignment from that. Reading is Cowork's composer (./useCoworkComposer.ts with
 * `confirm`): nothing is created before its owner said so.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import useModelTierSelection from '@/hooks/useModelTierSelection';
import type { CoworkItem, CoworkPayload, CoworkTriggerPayload } from '@/api/cowork.types';
import { canTestDraft, confirmView, isClockPayload, missingDestination, needsScheduleAnswer, startPayload, type ConfirmChoices } from './coworkConfirmModel';
import { startProblem } from './useStartGuard';
import { takeHandedBrief } from './coworkHandedBrief';
import type { ComposerSeed } from './coworkSheetPanels';
import useCoworkApps from './useCoworkApps';
import useCoworkComposer, { type CoworkDraft, type UseCoworkComposerReturn } from './useCoworkComposer';
import { useCanReviewMessages } from './useDeliveryReview';
import { useMayHaveSteps } from './useMayHaveSteps';

/** How long after the last keystroke an edited sentence is read again. */
const REREAD_MS = 700;
const RETRY_MS = 200;

/**
 * Reading an edited sentence again, a moment after the last keystroke. `edit` is called with every change while the
 * card is open; `waiting` says a read is due or on the go. A read that is still running is waited for, so the last
 * text is always the one that is read.
 */
function useReread(cowork: UseCoworkComposerReturn, modelTier: string | undefined) {
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const now = useRef({ submitting: cowork.submitting, submit: cowork.submit, modelTier });
    useEffect(() => { now.current = { submitting: cowork.submitting, submit: cowork.submit, modelTier }; });
    const [waiting, setWaiting] = useState(false);
    const stop = useCallback(() => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        setWaiting(false);
    }, []);
    useEffect(() => stop, [stop]);
    const edit = useCallback((text: string) => {
        if (timer.current) clearTimeout(timer.current);
        setWaiting(true);
        const read = () => {
            if (now.current.submitting) { timer.current = setTimeout(read, RETRY_MS); return; }
            timer.current = null;
            setWaiting(false);
            void now.current.submit(text, { modelTier: now.current.modelTier });
        };
        timer.current = setTimeout(read, REREAD_MS);
    }, []);
    return { edit, stop, waiting };
}

function canRead(text: string, atLimit: boolean, cowork: UseCoworkComposerReturn) {
    return !!text.trim() && !atLimit && !cowork.draft && !cowork.submitting;
}

/** Start the held test once all required choices are known. */
function useQuickTest(advanced: boolean, choices: ConfirmChoices, setStarting: (value: boolean) => void) {
    const mayTest = useMayHaveSteps();
    const canAsk = useCanReviewMessages(mayTest);
    const quick = mayTest && !advanced;
    const { availableApps } = useCoworkApps();
    const prepareTest = (draft: CoworkDraft, sentence: string): CoworkPayload | null => {
        if (!draft.spec || draft.spec.clarification || !canTestDraft(draft.payload)) return null;
        const view = confirmView(draft, choices, sentence, availableApps.filter(app => !app.isStep));
        if (view.sendsToOthers && !canAsk) return null;
        if (missingDestination(draft, view, choices) || (!choices.schedule && needsScheduleAnswer(draft))) return null;
        const payload = startPayload(view, true);
        if (!isClockPayload(payload) || startProblem(payload)) return null;
        setStarting(true);
        return payload;
    };
    return { quick, prepareTest };
}

function useBriefSeed(seed: ComposerSeed | null | undefined, setText: (value: string) => void, close: () => void) {
    const box = useRef<HTMLTextAreaElement>(null);
    // A new seed fills the box (state from a newer input, set while rendering); the focus follows it after.
    const [seeded, setSeeded] = useState(seed);
    if (seed !== seeded) {
        setSeeded(seed);
        // A request another page passes along is no sentence for the box, and leaves an open draft alone.
        if (seed && !seed.takeAction) { setText(seed.text); close(); }
    }
    useEffect(() => { if (seeded && !seeded.takeAction) box.current?.focus({ preventScroll: true }); }, [seeded]);

    return box;
}

interface TaskBriefProps {
    guided?: boolean;
    atLimit: boolean;
    seed?: ComposerSeed | null;
    onCreated: (item: CoworkItem, sentence: string) => void;
    openTask?: (id: string) => void;
}

export type TaskBrief = ReturnType<typeof useTaskBrief>;

export default function useTaskBrief({ guided, atLimit, seed = null, onCreated, openTask }: TaskBriefProps) {
    const [handed] = useState(takeHandedBrief);
    const [text, setText] = useState(handed.brief);
    const [choices, setChoices] = useState<ConfirmChoices>({});
    const [advanced, setAdvanced] = useState(false);
    const [starting, setStarting] = useState(false);
    const { selectedTier, setSelectedTier, modelTiers } = useModelTierSelection({ storageKey: 'coworkPreferredTier', legacyStorageKey: 'coworkTier', defaultTier: 'thinking', taskType: 'automation' });
    const onExisting = useCallback((id: string) => {
        setText('');
        setAdvanced(false);
        setChoices({});
        openTask?.(id);
    }, [openTask]);
    const cowork = useCoworkComposer({ confirm: true, mustRead: guided, weeklyOn: handed.weekday, onExisting: openTask ? onExisting : undefined });
    const { stop, ...reread } = useReread(cowork, selectedTier);
    const { reset } = cowork;
    const close = useCallback(() => { stop(); setChoices({}); setAdvanced(false); reset(); }, [stop, reset]);

    const box = useBriefSeed(seed, setText, close);
    const ready = canRead(text, atLimit, cowork);
    // What the sentence on its way in says, for what is created from it.
    const reading = useRef(text);
    const { quick, prepareTest } = useQuickTest(!guided && advanced, choices, setStarting);
    const pending = useRef(false);
    const perform = async (request: () => Promise<CoworkItem | null>) => {
        if (pending.current) return;
        pending.current = true;
        try {
            const item = await request();
            if (item) { setText(''); setAdvanced(false); setChoices({}); onCreated(item, reading.current); }
        } finally {
            pending.current = false;
            setStarting(false);
        }
    };
    const submitBrief = (sentence: string) => {
        reading.current = sentence;
        // In the orb view nothing is made before its readback.
        return perform(() => cowork.submit(sentence, {
            modelTier: selectedTier,
            prepareTest: quick && !guided ? draft => prepareTest(draft, sentence) : undefined,
        }));
    };
    const go = (sentence = text) => { if (canRead(sentence, atLimit, cowork)) { setText(sentence); void submitBrief(sentence); } };
    const clarify = (detail: string) => {
        const sentence = text.trimEnd() + '\n' + detail;
        stop();
        setText(sentence);
        void submitBrief(sentence);
    };
    const edit = (next: string) => {
        setText(next);
        if (next.trim()) { if (cowork.draft) reread.edit(next); }
        else close();
    };
    const start = (payload: CoworkPayload | CoworkTriggerPayload) => perform(() => {
        stop();
        setStarting(true);
        return cowork.start(payload.agentId ? payload : { ...payload, modelTier: selectedTier });
    });

    /** Stop what is open (a reading, a question, the readback) and hand its sentence back. */
    const abandon = () => { pending.current = false; const sentence = text; setText(''); close(); return sentence; };

    return { abandon, advanced, setAdvanced, text, box, choices, setChoices, selectedTier, setSelectedTier, modelTiers, cowork, reread, starting,
        quick, ready, go, edit, clarify, start, close, setText };
}
