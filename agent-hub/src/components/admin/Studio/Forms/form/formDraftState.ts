import { deepEqual } from '@/utils/deepEqual';
import type { FormDetail, FormDraft } from './useFormDetail';

export interface FormState {
    detail: FormDetail | null;
    draft: FormDraft | null;
    latest: FormDetail | null;
}

export function questionsOf(detail: FormDetail | null) {
    return detail?.definition?.trigger?.form ?? null;
}

export function cleanForm(detail: FormDetail | null): FormState {
    const questions = questionsOf(detail);
    return { detail, draft: questions && structuredClone(questions), latest: null };
}

export function hasEdits(state: FormState) {
    return !!state.draft && !deepEqual(state.draft, questionsOf(state.detail));
}

// A refresh for a new link or a publication must not silently associate
// a dirty form with a newer workflow revision. A list of questions is one
// value, since both their order and inter-question references matter.
export function refreshForm(state: FormState, latest: FormDetail | null, keepDraft: boolean): FormState {
    if (!latest || !keepDraft || latest.automationId !== state.detail?.automationId || !hasEdits(state)) {
        return cleanForm(latest);
    }
    if (!questionsOf(latest)) return cleanForm(latest);
    if (state.detail.draftRevision !== latest.draftRevision || !deepEqual(questionsOf(state.detail), questionsOf(latest))) {
        return { ...state, latest };
    }
    return { ...state, detail: latest };
}

export function compareQuestions(state: FormState) {
    const base = questionsOf(state.detail);
    const latest = questionsOf(state.latest);
    if (!base || !latest || !state.draft) return null;
    const local = state.draft;
    const conflicts: string[] = [];
    const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(latest)]);
    const merged: FormDraft = Object.fromEntries(Array.from(keys).flatMap(key => {
        const editedHere = !deepEqual(base[key], local[key]);
        if (editedHere && !deepEqual(base[key], latest[key]) && !deepEqual(local[key], latest[key])) {
            conflicts.push(key);
        }
        const source = editedHere ? local : latest;
        return Object.hasOwn(source, key) ? [[key, source[key]]] : [];
    }));
    return { conflicts, merged, latest, local };
}

export function resolveQuestions(state: FormState, keepMyChanges: boolean): FormState {
    const comparison = compareQuestions(state);
    if (!state.latest || !comparison) return state;
    return keepMyChanges
        ? { detail: state.latest, draft: comparison.merged, latest: null }
        : cleanForm(state.latest);
}
