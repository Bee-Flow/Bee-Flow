/**
 * The state of the query editor: the steps as they are being built, the step whose rows are shown,
 * the step being added or changed, and what the server says of them (the first rows, how many rows
 * each step leaves, the profile of the columns). The steps are a draft kept in the tab (recipeDraft.ts)
 * until the person publishes them; the published table is not touched before that.
 */
import { useEffect, useState } from 'react';
import type { ImpactItem, ModelTablesApi, ModelTablesView, ModelTableView, RecipeColumn, RecipeStep } from '@/api/studioWarehouseModels';
import { stepsOf } from '../models/modelTablesModel';
import { useModelChange, useQuarantine, useRecipePreview, useStepMeasure, useStepProfile } from '../models/modelTableQueries';
import { readDraft, writeDraft } from './recipeDraft';
import { draftOf, newDraft, stepOf, type RawTableInfo, type StepChoice, type StepDraft } from './stepModel';

/** A step being added (`index` null) or changed. */
export interface Settings { index: number | null; draft: StepDraft }

/** A value as text with its object keys in order: the server stores steps with their keys in its own order. */
function stableText(v: unknown): string {
    return JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]])) : x));
}

/** Steps of the draft that are not the published step at their place, plus the published ones it no longer has. */
function changedStepCount(saved: RecipeStep[], steps: RecipeStep[]): number {
    const differ = steps.filter((s, i) => stableText(s) !== stableText(saved[i])).length;
    return differ + Math.max(0, saved.length - steps.length);
}

const swap = (steps: RecipeStep[], i: number, by: -1 | 1): RecipeStep[] => {
    const next = [...steps];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    return next;
};

/** The tables a step may read besides the steps before it: the raw tables and the other model tables of the app. */
function inputTablesOf(view: ModelTablesView, self: string): RawTableInfo[] {
    return [...view.rawTables, ...view.tables.filter((m) => m.id !== self).map((m) => ({ id: m.id, name: m.name, fields: m.fields }))];
}

/**
 * Steps published elsewhere (a tidy column from the Links tab, the assistant) come into the editor when it holds no
 * draft of its own: the shown steps still equal the published ones from before. A draft is never overwritten.
 */
function useFollowPublished(saved: RecipeStep[], steps: RecipeStep[], take: (next: RecipeStep[]) => void): void {
    const [base, setBase] = useState(() => stableText(saved));
    const now = stableText(saved);
    if (base === now) return;
    setBase(now);
    if (stableText(steps) === base) take(saved);
}

export function useQueryEditor(api: ModelTablesApi, appId: string, view: ModelTablesView, table: ModelTableView) {
    const saved = stepsOf(table);
    // A draft kept from before (the table closed, the page reloaded) comes back as it was left.
    const [kept] = useState(() => readDraft(appId, table.id));
    const [steps, setStepsNow] = useState<RecipeStep[]>(kept?.steps ?? saved);
    const [draftAt, setDraftAt] = useState<number | null>(kept?.at ?? null);
    // Every change of the steps notes when it was made: the draft says when it was kept.
    const setSteps = (next: RecipeStep[]) => { setStepsNow(next); setDraftAt(Date.now()); };
    const [selected, setSelected] = useState((kept?.steps ?? saved).length - 1);
    const [settings, setSettings] = useState<Settings | null>(null);
    useFollowPublished(saved, steps, (next) => { setStepsNow(next); setSelected(next.length - 1); });
    const preview = useRecipePreview(api, appId);
    // Publishing, after the summary: `confirm` when the owner saw what dropping or renaming fields in use breaks
    // (409 model_fields_in_use) and publishes anyway. The refresh it starts is not held for this change.
    const save = useModelChange(appId, ({ s, confirm }: { s: RecipeStep[]; confirm?: boolean }) => api.setRecipe(appId, table.id, s, confirm ? { confirm: true, publish: true } : { publish: true }));
    const [inUse, setInUse] = useState<ImpactItem[] | null>(null);
    const inputs = inputTablesOf(view, table.id);
    const measure = useStepMeasure(api, appId, table.id, steps);
    const profile = useStepProfile(api, appId, table.id, steps, selected);
    const quarantine = useQuarantine(api, appId, table.id);
    const changed = stableText(steps) !== stableText(saved);
    // Every change of the steps is kept at once; steps equal to the published ones are no draft.
    useEffect(() => { writeDraft(appId, table.id, changed ? { steps, at: draftAt ?? 0 } : null); }, [appId, table.id, steps, changed, draftAt]);
    const { mutate } = preview;
    useEffect(() => { mutate({ tableId: table.id, steps, upTo: selected }); }, [mutate, table.id, steps, selected]);
    const columns: RecipeColumn[] = preview.data?.columns ?? table.columns;
    const start = (next: Settings | null, show?: number) => { setSettings(next); if (show !== undefined) setSelected(show); };
    const apply = () => {
        if (!settings) return;
        const step = stepOf(settings.draft, columns);
        const at = settings.index ?? steps.length;
        setSteps(settings.index === null ? [...steps, step] : steps.map((s, j) => (j === at ? step : s)));
        start(null, at);
    };
    return {
        steps, selected, settings, preview, measure, profile, quarantine, save, columns, apply, inUse, setInUse, inputs,
        changed, draftAt,
        /** How many steps differ from the published ones (added, removed, changed or moved). */
        changedSteps: changedStepCount(saved, steps),
        select: setSelected,
        add: (kind: StepChoice) => start({ index: null, draft: newDraft(kind, columns, inputs) }, steps.length - 1),
        edit: (i: number) => { const draft = draftOf(steps[i]); if (draft) start({ index: i, draft }, i - 1); },
        setDraft: (draft: StepDraft) => setSettings(settings && { ...settings, draft }),
        /** A step from outside the forms (a column found from examples, one the assistant proposed), placed after the step it was made for. */
        insert: (step: RecipeStep, after: number) => { const at = Math.min(Math.max(after, 0), steps.length - 1) + 1; setSteps([...steps.slice(0, at), step, ...steps.slice(at)]); setSelected(at); setSettings(null); },
        cancel: () => start(null),
        move: (i: number, by: -1 | 1) => { setSteps(swap(steps, i, by)); setSelected(i + by); },
        remove: (i: number) => { setSteps(steps.filter((_x, j) => j !== i)); setSelected(Math.min(selected, steps.length - 2)); setSettings(null); },
        undo: () => { setSteps(saved); setSelected(saved.length - 1); setSettings(null); },
    };
}
