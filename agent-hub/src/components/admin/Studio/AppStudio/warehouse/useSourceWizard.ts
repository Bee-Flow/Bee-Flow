// The state and the server calls of "Add a source" (SourceWizard.tsx). Next on the first step
// inspects the source, Next on the mapping runs a trial, and the last step saves the source as a
// draft: it loads nothing until the owner confirms it in the Sources tab. A refused call is shown
// as the sentence `describe` makes of it (what went wrong, in plain words), never a code, with the
// server's own text for Details.

import { useState } from 'react';
import type { Inspection, TrialResult, WarehouseApi } from '@/api/studioWarehouse';
import { advanceDatabase } from './databaseQueue';
import type { Refusal } from './sourcesModel';
import { defaultVersionField, fileFormatOf, fileLabel, initialWizard, replaceFile, inspectionOfSample, sampleEvent, sourceArgs, stepProblems, trialProblems, withInspection } from './sourceWizardModel';
import type { SourceKind, WizardState, WizardStep } from './sourceWizardModel';

export type WizardInspection = Omit<Inspection, 'sourceId'>;
export type WizardTrial = Omit<TrialResult, 'sourceId'>;

export function useSourceWizard(api: WarehouseApi, appId: string, onSaved: (sourceId: string) => void, describe: (e: unknown) => Refusal, { kind, minimum }: { kind?: SourceKind; minimum: number }) {
    // A start that already named the kind ("Upload a file") opens on it; that choice is not typed input.
    const [start] = useState<WizardState>(() => ({ ...initialWizard(), ...(kind ? { kind } : {}) }));
    const [state, setState] = useState<WizardState>(start);
    const [step, setStep] = useState<WizardStep>(1);
    const [inspection, setInspection] = useState<WizardInspection | null>(null);
    const [savedDrafts, setSavedDrafts] = useState({ count: 0, last: '' });
    const [trial, setTrial] = useState<WizardTrial | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<Refusal | null>(null);

    async function call<R>(work: () => Promise<R>, say: (e: unknown) => Refusal = describe): Promise<R | null> {
        setBusy(true);
        setError(null);
        try {
            return await work();
        } catch (e) {
            setError(say(e));
            return null;
        } finally {
            setBusy(false);
        }
    }

    const problems = [...stepProblems(state, step, minimum), ...(step === 4 ? trialProblems(trial) : [])];
    // Typed input that closing would lose: anything past the first step, or a first step not left empty.
    const dirty = step > 1 || JSON.stringify(state) !== JSON.stringify(start);

    function savedSource(id: string) {
        const following = advanceDatabase(state);
        if (!following) { onSaved(id); return; }
        setSavedDrafts((value) => ({ last: id, count: value.count + 1 }));
        setTrial(null);
        setInspection(null);
        setState(following);
        setStep(1);
    }

    async function next(): Promise<void> {
        if (problems.length) return;
        if (step === 1 && state.kind === 'push') {
            // A pushed source has nothing to read yet: its columns follow from the example the owner pasted.
            const sample = inspectionOfSample(state.push.sample);
            const insp: WizardInspection = { read: 1, more: false, columns: sample.columns, keyCandidates: sample.keyCandidates, cursorCandidates: [], classification: [], rows: [sampleEvent(state.push.sample) ?? {}] };
            setInspection(insp);
            setState((s) => {
                const filled = withInspection({ ...s, strategy: 'push' }, insp.columns, insp.keyCandidates);
                return { ...filled, push: { ...filled.push, versionField: defaultVersionField(filled.fields, filled.key) } };
            });
            setStep(2);
        } else if (step === 1) {
            const insp = await call(() => api.plan(appId, 'inspect', sourceArgs(state, false)));
            if (!insp) return;
            setInspection(insp);
            setState((s) => withInspection(s, insp.columns, insp.keyCandidates, insp.scanUnavailable?.columns ?? []));
            setStep(2);
        } else if (step === 2) {
            setStep(3);
        } else if (step === 3 && state.kind === 'push') {
            // Nothing to try: the rows come when the other system sends them.
            setTrial(null);
            setStep(4);
        } else if (step === 3) {
            const tr = await call(() => api.plan(appId, 'trial', sourceArgs(state, true)));
            if (!tr) return;
            setTrial(tr);
            setStep(4);
        } else {
            const saved = await call(() => api.plan(appId, 'save', sourceArgs(state, true)));
            if (saved) savedSource(saved.source.id);
        }
    }

    const back = () => { setError(null); setStep((s) => (s > 1 ? (s - 1) as WizardStep : s)); };

    /** Store the file; its format follows its name (a .xls is read as .xls, not as .xlsx). An empty file is not sent. */
    async function upload(file: File, texts: { unsupported: string; empty: string }, failed: (e: unknown) => string): Promise<void> {
        setState(replaceFile);
        const format = fileFormatOf(file.name);
        if (!format) { setError({ text: texts.unsupported, details: null }); return; }
        if (file.size === 0) { setError({ text: texts.empty, details: null }); return; }
        const stored = await call(() => api.uploadFile(appId, file), (e) => ({ text: failed(e), details: null }));
        if (!stored) return;
        setState((s) => ({ ...s, name: s.name || fileLabel(file.name), file: { ...s.file, attachmentId: stored.id, fileName: file.name, format } }));
    }

    const update = (fn: (s: WizardState) => WizardState) => { setError(null); setState(fn); };
    return { state, setState: update, step, inspection, trial, busy, error, next, back, upload, problems, dirty, savedDrafts };
}
