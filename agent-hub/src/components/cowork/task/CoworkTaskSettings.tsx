/**
 * "Settings" of an opened task (./CoworkTaskView.tsx): everything its owner can set about this one task, under the
 * four questions the confirmation of a new task asks. Each row ALWAYS shows where it stands in plain words, and opens
 * in place to change it; one row is open at a time (the caller holds which, so "Change something" can open What).
 *
 *   What      its name, its sentence, the target to track                       ./TaskSetWhat.tsx
 *   When      the schedule or what else starts it (pausing is in the header)    ./TaskSetWhen.tsx
 *   Uses      its apps, how it works, what it remembers, its spending limit     ./TaskSetUses.tsx
 *   Sends to  who receives it, the one "Ask me" choice, trust per recipient     ./TaskSetSendsTo.tsx
 *
 * There is no separate edit screen. A change that needs the steps made again says so before it is saved ("Save and
 * test"); a change that does not (a name, a time) is saved at once (./coworkTaskSettingsModel.ts).
 */
import { useEffect, useMemo, useState } from 'react';
import useCoworkApps from '../useCoworkApps';
import TaskSetSendsTo from './TaskSetSendsTo';
import { targetLine } from './TaskSetTarget';
import { requiresApproval } from '@/utils/coworkTaskState';
import TaskSetUses, { howWords } from './TaskSetUses';
import TaskSetWhat from './TaskSetWhat';
import TaskSetWhen, { whenWords } from './TaskSetWhen';
import { limitWords } from './TaskSetKeeps';
import { planApps } from './coworkTaskModel';
import { askLevelOf, askNote, hasSomethingToAsk, recipientsOf, sendsValue } from './coworkTaskSendsModel';
import { draftOf, type DraftRowId, type SettingRowId } from './coworkTaskSettingsModel';
import { ROWS, SettingRow } from './taskRows';
import { useIsKept } from './taskStore';
import { useCoworkGoal } from '@/api/coworkGoals';
import { useCoworkIndependence } from '@/api/coworkIndependence';
import { useCoworkStart } from '@/api/coworkStart';
import { useCoworkAgents } from '@/api/queries/coworkReads';
import type { PlanState } from '@/api/coworkPlan.types';
import type { CoworkItem } from '@/api/cowork.types';
import type { TaskMode } from './coworkTaskModel';
import { draftPart, type SettingRowForm } from './useTaskSettingsSave';
import type { TranslateFn } from '@/hooks/useTranslation';

/**
 * The apps it uses, by name. Fixed steps use exactly the apps their steps name (what the Steps section shows), so the
 * row says those; the AI or an agent may use its own list, or the ones that are on for its owner.
 */
function useAppsWords(enabledApps: string[] | null | undefined, stepApps: readonly { label: string }[] | null, t: TranslateFn): string {
    const { availableApps, isAppEnabled, appsKnown } = useCoworkApps({ value: enabledApps ?? null });
    if (stepApps) return stepApps.length > 0 ? stepApps.map((a) => a.label).join(', ') : t('cowork_task.uses.none', 'No apps');
    const names = availableApps.filter((a) => !a.isStep && isAppEnabled(a.id)).map((a) => a.label);
    if (names.length > 0) return names.join(', ');
    return appsKnown ? t('cowork_task.uses.none', 'No apps') : t('cowork_task.uses.unknown', 'Apps not read yet');
}

export interface CoworkTaskSettingsProps {
    focused?: boolean;
    onRecipients?: () => void;
    onSaved?: () => void;
    item: CoworkItem;
    mode: TaskMode;
    plan: PlanState | undefined;
    /** The organisation has automations: a task may get fixed steps. */
    mayPlan: boolean;
    /** The row that is open, if one is. */
    open: SettingRowId | null;
    onOpen: (row: SettingRowId | null) => void;
    /** Make the steps again from the sentence and test them once ("Save and test"). */
    onRebuild: () => void;
    onOpenTask: (id: string) => void;
    /** A run, a test or the setting up of steps is on the go: nothing is saved now. */
    live: boolean;
    locale: string;
    t: TranslateFn;
}

/** What an edited row keeps until it is saved (./useTaskSettingsSave.ts): the dot on the Settings tab. */
export const SETTING_DRAFTS: readonly string[] = (['what', 'when', 'uses'] as const).map(draftPart);

/** What each closed row says. */
function useRowWords({ item, mode, plan, open, locale, t }: CoworkTaskSettingsProps) {
    const startQuery = useCoworkStart(item.id, true).query;
    const start = startQuery.data;
    const goal = useCoworkGoal(item.id).query.data ?? null;
    // Read for the agent's name, and for the choice of one once Uses is open.
    const agents = useCoworkAgents(mode === 'agent' || open === 'uses');
    const level = askLevelOf(useCoworkIndependence(item.id, true).query.data);
    const stepApps = useMemo(() => (mode === 'steps' && plan?.draft ? planApps(plan) : null), [mode, plan]);
    const apps = useAppsWords(item.enabledApps, stepApps, t);
    const limit = typeof item.monthlyBudget === 'number' ? item.monthlyBudget : null;
    const hasApprovedSteps = mode === 'steps' && !!plan?.approved;
    const sends = { item, mode, plan };
    return {
        startQuery, start, agents, limit, hasApprovedSteps, stepApps,
        what: { value: item.prompt || t('cowork_task.what.empty', 'No sentence yet'), note: targetLine(goal, t) },
        when: { value: whenWords(item, start, t) },
        uses: {
            value: `${apps} · ${howWords(mode, agents.find((a) => a.id === item.agentId)?.name ?? null, t)}`,
            note: limit === null ? null : t('cowork_task.limit.note', 'Spending limit: {limit}', { limit: limitWords(limit, null, locale, t) }),
        },
        sends: { value: sendsValue(sends, t), note: hasSomethingToAsk(sends) ? askNote(level, hasApprovedSteps, t) : null, recipients: recipientsOf(sends, t), asks: hasSomethingToAsk(sends) },
    };
}

/** How long a closed row says "Saved". */
const SAVED_SHOWN_MS = 4000;

/** The row that was saved a moment ago: it says so until the time is up or a row is opened again. */
function useSavedRow(open: SettingRowId | null) {
    const [saved, setSaved] = useState<DraftRowId | null>(null);
    useEffect(() => {
        if (!saved) return undefined;
        const timer = window.setTimeout(() => setSaved(null), SAVED_SHOWN_MS);
        return () => window.clearTimeout(timer);
    }, [saved]);
    return [open ? null : saved, setSaved] as const;
}

export default function CoworkTaskSettings(props: CoworkTaskSettingsProps) {
    const { item, mode, mayPlan, open, onOpen, onRebuild, onOpenTask, live, locale, t } = props;
    const words = useRowWords(props);
    const initial = useMemo(() => draftOf(item, words.start, mode), [item, words.start, mode]);
    const [saved, setSaved] = useSavedRow(open);
    const unsaved = {
        what: useIsKept(item.id, [draftPart('what')]), when: useIsKept(item.id, [draftPart('when')]), uses: useIsKept(item.id, [draftPart('uses')]),
    };
    const form = (id: DraftRowId): SettingRowForm => ({ itemId: item.id, initial, onRebuild, onDone: () => onOpen(null), onSaved: () => { setSaved(id); onOpen(null); props.onSaved?.(); }, locked: live });
    const row = (id: SettingRowId) => ({ id, unsaved: id !== 'sends' && unsaved[id], focused: props.focused, open: open === id, saved: saved === id, onToggle: onOpen, t });
    return (
        <div className="flex flex-col gap-3" data-testid="cowork-task-settings">
            {!props.focused && <h2 className="cowork-settings-heading">{t('cowork_task.set.details', 'Assignment details')}</h2>}
            <div className={props.focused ? undefined : ROWS}>
                <SettingRow {...row('what')} label={t('cowork_task.set.what', 'What')} {...words.what}>
                    <TaskSetWhat form={form('what')} t={t} />
                </SettingRow>
                <SettingRow {...row('when')} label={t('cowork_task.edit.when', 'When')} {...words.when}>
                    {words.startQuery.isPending ? <p role="status">{t('cowork_pages.loading', 'Loading…')}</p> : words.startQuery.isError ? <button onClick={() => void words.startQuery.refetch()}>{t('cowork_task.retry', 'Try again')}</button> : <TaskSetWhen form={form('when')} onOpenTask={onOpenTask} t={t} />}
                </SettingRow>
                <SettingRow {...row('uses')} label={t('cowork_task.set.uses', 'Uses')} {...words.uses}>
                    <TaskSetUses keepSteps={requiresApproval(item)} form={form('uses')} stepApps={words.stepApps} agents={words.agents} mayPlan={mayPlan} limit={words.limit} locale={locale} t={t} />
                </SettingRow>
                <SettingRow {...row('sends')} label={t('cowork_task.set.sends', 'Sends to')} value={words.sends.value} note={words.sends.note}>
                    <TaskSetSendsTo onEdit={props.focused ? props.onRecipients : undefined} coworkId={item.id} mode={mode} hasApprovedSteps={words.hasApprovedSteps} asks={words.sends.asks} recipients={words.sends.recipients} t={t} />
                </SettingRow>
            </div>
        </div>
    );
}
