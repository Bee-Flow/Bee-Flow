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
import { useRecipeHistory } from './useRecipeHistory';
import { draftOf, newDraft, stepOf, type RawTableInfo, type StepChoice, type StepDraft } from './stepModel';

/** A step being added (`index` null) or changed. */
export interface Settings { index: number | null; draft: StepDraft }

const swap = (steps: RecipeStep[], i: number, by: -1 | 1): RecipeStep[] => {
    const next = [...steps];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    return next;
};

/** The tables a step may read besides the steps before it: the raw tables and the other model tables of the app. */
function inputTablesOf(view: ModelTablesView, self: ModelTableView): RawTableInfo[] {
    const choices = [...view.rawTables, ...view.tables.filter((m) => m.id !== self.id)];
    return choices.sort((a, b) => Number(a.id === self.from?.id) - Number(b.id === self.from?.id));
}

export function useQueryEditor(api: ModelTablesApi, appId: string, view: ModelTablesView, table: ModelTableView) {
    const saved = stepsOf(table);
    const history = useRecipeHistory(appId, table.id, saved);
    const { steps, selected, commit } = history;
    const [settings, setSettings] = useState<Settings | null>(null);
    const preview = useRecipePreview(api, appId);
    // Publishing, after the summary: `confirm` when the owner saw what dropping or renaming fields in use breaks
    // (409 model_fields_in_use) and publishes anyway. The refresh it starts is not held for this change.
    const save = useModelChange(appId, ({ s, confirm }: { s: RecipeStep[]; confirm?: boolean }) => api.setRecipe(appId, table.id, s, {
        publish: true, ...(confirm && { confirm: true }), ...(view.version !== undefined && { expectedVersion: view.version }),
    }));
    const [inUse, setInUse] = useState<ImpactItem[] | null>(null);
    const inputs = inputTablesOf(view, table);
    const measure = useStepMeasure(api, appId, table.id, steps);
    const profile = useStepProfile(api, appId, table.id, steps, selected);
    const quarantine = useQuarantine(api, appId, table.id);
    const { mutate } = preview;
    useEffect(() => { mutate({ tableId: table.id, steps, upTo: selected }); }, [mutate, table.id, steps, selected]);
    const columns: RecipeColumn[] = preview.data?.columns ?? table.columns;
    const start = (draft: StepDraft, index: number | null = null) => {
        setSettings({ index, draft });
        if (index !== null) history.select(index - 1);
    };
    const insert = (step: RecipeStep, after: number) => {
        const at = Math.min(Math.max(after, 0), steps.length - 1) + 1;
        commit([...steps.slice(0, at), step, ...steps.slice(at)], at);
        setSettings(null);
    };
    const apply = () => {
        if (!settings) return;
        const step = stepOf(settings.draft, columns);
        if (settings.index === null) insert(step, selected);
        else commit(steps.map((s, j) => j === settings.index ? step : s), settings.index);
        setSettings(null);
    };
    return {
        ...history, version: view.version, settings, preview, measure, profile, quarantine, save, columns, apply, inUse, setInUse, inputs,
        insert,
        add: (kind: StepChoice) => start(newDraft(kind, columns, inputs)),
        start,
        edit: (i: number) => { const draft = draftOf(steps[i]); if (draft) start(draft, i); },
        setDraft: (draft: StepDraft) => setSettings(settings && { ...settings, draft }),
        cancel: () => { if (settings?.index != null) history.select(settings.index); setSettings(null); },
        move: (i: number, by: -1 | 1) => { if (i > 0 && i + by > 0 && i + by < steps.length) commit(swap(steps, i, by), i + by); },
        remove: (i: number) => {
            if (i <= 0 || i >= steps.length) return;
            commit(steps.filter((_x, j) => j !== i), selected >= i ? selected - 1 : selected);
            setSettings(null);
        },
    };
}
