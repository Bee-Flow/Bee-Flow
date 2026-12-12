import { lazy, Suspense, useState } from 'react';
import type React from 'react';
import { Plus, X } from 'lucide-react';
import IconButton from '@/components/shared/IconButton';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { INPUT_CLS } from '../inspector/panels/kit';
import { useActionChoices } from '../inspector/ThenAlsoRun';
import {
    MAX_EVERY_MINUTES, MAX_SERVER_TRIGGERS, clampMinutes, definitionTriggers, isDataReadyTrigger, isInterval, isThresholdTrigger, isWebhookTrigger, newScheduleTrigger, newWebhookTrigger, withEnabled,
    type ServerTrigger, type TriggerSchedule,
} from '../state/serverTriggerOps';
import { triggersApi, type TriggerView, type TriggersApi } from './serverTriggersApi';
import { useTriggerList } from './useTriggerList';
import { isRecordTrigger } from '../state/recordTriggerOps';
import type { AppDefinition } from '../inspector/appDefinition';
import useMeasureModel from '../measures/useMeasureModel';
import ThresholdDraft from './ThresholdDraft';
import { useReportDeliveryAvailable } from './ReportMailFields';
import { measuresOf, type Measure } from '../measures/measuresModel';

// Only an app with a webhook trigger loads its address, secret and delivery list.
const WebhookTriggerDetails = lazy(() => import('./WebhookTriggerDetails'));

/**
 * The app's server triggers in the Logic tab (schema 3, definition.triggers): "at these times, or
 * when another system calls this address, run that action", on the server, with nobody at the
 * page. One area for every kind under one heading: the schedule and webhook rows are here, the
 * record rows in RecordTriggersPanel right below it (ServerTriggersSlot). The list edits the draft; what is
 * ARMED is read from the server and only exists for a published app. A trigger runs as the
 * owner of the app, which the panel says in so many words.
 *
 * A threshold on a measure is offered only when the server says report delivery is on for the app
 * (GET report-delivery/me `available`) and the app has a measure: it is added by picking the measure.
 */

export interface ServerTriggersPanelProps {
    appId: string;
    definition: AppDefinition;
    onCommit: (definition: AppDefinition) => void;
    disabled?: boolean;
    api?: TriggersApi;
    /** The app's measures; left out, they are read from the app's data model. */
    measures?: Measure[];
    /** Whether report delivery is on for the app; left out, the server is asked. */
    reportDelivery?: boolean;
}

const ADD_BTN = 'inline-flex shrink-0 items-center gap-1.5 rounded-md border border-dashed px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-tertiary)] disabled:cursor-not-allowed disabled:opacity-50 border-[var(--border-default)] text-[var(--text-secondary)]';
const LINK_BTN = 'text-xs text-[var(--accent-primary)] disabled:cursor-not-allowed disabled:opacity-50';

/** A field of a trigger row with its name above it, so a row of controls reads without guessing. */
function Labelled({ label, className = '', children }: { label: string; className?: string; children: React.ReactNode }) {
    return (
        <label className={`flex flex-col gap-0.5 text-[11px] text-[var(--text-tertiary)] ${className}`}>
            <span>{label}</span>
            {children}
        </label>
    );
}

function browserZone(): string {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

function when(iso: string | null, locale: string | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

function lastRunText(view: TriggerView, t: TranslateFn, locale: string | undefined): string | null {
    if (!view.lastFiredAt) return null;
    const time = when(view.lastFiredAt, locale);
    switch (view.lastStatus) {
        case 'success': return t('studio_apps_schedule.panel.last_success', 'Last run {time}: finished', { time });
        case 'running': return t('studio_apps_schedule.panel.last_running', 'Last run {time}: still going', { time });
        case 'skipped': return t('studio_apps_schedule.panel.last_skipped', 'Skipped {time}', { time });
        case 'refused': return t('studio_apps_schedule.panel.last_refused', 'Did not run {time}', { time });
        case 'cancelled': return t('studio_apps_schedule.panel.last_cancelled', 'Last run {time}: cancelled', { time });
        default: return t('studio_apps_schedule.panel.last_failed', 'Last run {time}: failed', { time });
    }
}

/** What the server says about one trigger: armed or not, the next fire, the last run, a pause and its reason. */
export function TriggerStatus({ view, published, onSwitch, busy }: { view: TriggerView | undefined; published: boolean | undefined; onSwitch: (enabled: boolean) => void; busy: boolean }) {
    const { t, locale } = useTranslation();
    if (published === undefined) return null;
    if (!view || view.state === 'none') {
        return (
            <p className="text-xs text-[var(--text-tertiary)]" data-trigger-state="none">
                {published
                    ? t('studio_apps_schedule.panel.not_armed_published', 'Not armed yet. Publish the app again to switch this trigger on.')
                    : t('studio_apps_schedule.panel.not_armed_draft', 'Not armed. A trigger only runs once the app is published.')}
            </p>
        );
    }
    const last = lastRunText(view, t, locale);
    return (
        <div className="flex flex-col gap-0.5 text-xs text-[var(--text-secondary)]" data-trigger-state={view.state}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                {view.state === 'armed'
                    ? <span className="font-medium text-[var(--success)]">{t('studio_apps_schedule.panel.armed', 'Armed')}</span>
                    : <span className="font-medium text-[var(--warning)]">{t('studio_apps_schedule.panel.paused', 'Paused')}</span>}
                {view.state === 'armed' && view.nextFireAt ? <span>{t('studio_apps_schedule.panel.next', 'Next run {time}', { time: when(view.nextFireAt, locale) })}</span> : null}
                {last ? <span>{last}</span> : null}
                <button type="button" className={LINK_BTN} disabled={busy} onClick={() => onSwitch(view.state !== 'armed')}>
                    {view.state === 'armed' ? t('studio_apps_schedule.panel.switch_off', 'Switch off') : t('studio_apps_schedule.panel.switch_on', 'Switch on again')}
                </button>
            </div>
            {view.state === 'paused' && view.pausedCode === 'failures'
                ? <span className="text-[var(--error)]" role="status">{t('studio_apps_schedule.panel.paused_failures', 'Paused after {count} failed runs in a row. Fix the action, then switch the trigger on again.', { count: view.consecutiveFailures })}</span> : null}
            {view.lastError && view.lastStatus !== 'success' ? <span className="text-[var(--text-tertiary)]">{view.lastError}</span> : null}
            {view.live === false ? <span>{t('studio_apps_schedule.panel.not_live', 'You changed this trigger. The published app still runs the old one until you publish again.')}</span> : null}
        </div>
    );
}

/** The schedule of one trigger: an interval in minutes, or a cron with its time zone. */
function ScheduleFields({ schedule, onChange, disabled }: { schedule: TriggerSchedule | undefined; onChange: (next: TriggerSchedule) => void; disabled: boolean }) {
    const { t } = useTranslation();
    const interval = isInterval(schedule);
    const cron = !interval && schedule ? schedule : { cron: '0 8 * * 1-5', tz: browserZone() };
    return (
        <>
            <Labelled label={t('studio_apps_schedule.panel.mode', 'How the times are given')} className="w-36">
                <select
                    className={INPUT_CLS}
                    value={interval ? 'interval' : 'cron'}
                    disabled={disabled}
                    onChange={(e) => onChange(e.target.value === 'interval' ? { everyMinutes: 60 } : cron)}
                    aria-label={t('studio_apps_schedule.panel.mode', 'How the times are given')}
                >
                    <option value="interval">{t('studio_apps_schedule.panel.mode_interval', 'Every … minutes')}</option>
                    <option value="cron">{t('studio_apps_schedule.panel.mode_cron', 'At set times')}</option>
                </select>
            </Labelled>
            {interval ? (
                <Labelled label={t('studio_apps_schedule.panel.every_minutes', 'Every how many minutes')} className="w-28">
                    <input
                        type="number" className={INPUT_CLS} min={1} max={MAX_EVERY_MINUTES} value={schedule.everyMinutes} disabled={disabled}
                        onChange={(e) => onChange({ everyMinutes: clampMinutes(e.target.value) })}
                        aria-label={t('studio_apps_schedule.panel.every_minutes', 'Every how many minutes')}
                    />
                </Labelled>
            ) : (
                <>
                    <Labelled label={t('studio_apps_schedule.panel.cron', 'Times as minute, hour, day of month, month, day of week')} className="w-36">
                        <input
                            type="text" className={`${INPUT_CLS} font-mono`} value={cron.cron} placeholder="0 8 * * 1-5" spellCheck={false} disabled={disabled}
                            onChange={(e) => onChange({ cron: e.target.value, tz: cron.tz })}
                            aria-label={t('studio_apps_schedule.panel.cron', 'Times as minute, hour, day of month, month, day of week')}
                        />
                    </Labelled>
                    <Labelled label={t('studio_apps_schedule.panel.tz', 'Time zone')} className="w-44">
                        <input
                            type="text" className={INPUT_CLS} value={cron.tz} placeholder="Europe/Amsterdam" spellCheck={false} disabled={disabled}
                            onChange={(e) => onChange({ cron: cron.cron, tz: e.target.value })}
                            aria-label={t('studio_apps_schedule.panel.tz', 'Time zone')}
                        />
                    </Labelled>
                </>
            )}
        </>
    );
}

const OPERATORS = ['gt', 'gte', 'lt', 'lte'] as const;

const measureLabel = (m: Measure): string => m.name || m.key;

/** The measure of a threshold trigger (one of the app's), how it is compared and the limit. */
function ThresholdFields({ trigger, measures, onChange, disabled }: { trigger: ServerTrigger; measures: Measure[]; onChange: (change: Partial<ServerTrigger>) => void; disabled: boolean }) {
    const { t, locale } = useTranslation();
    const current = String(trigger.measure ?? '');
    const named = measures.find((m) => m.key === current);
    const op = OPERATORS.find((o) => o === trigger.op) ?? 'gt';
    return (
        <>
            {/* The threshold in one readable sentence: the controls below hold the same, but a closed select shows only its own value. */}
            <span className="w-full text-xs font-medium text-[var(--text-secondary)]" data-trigger-kind="measureThreshold">
                {t('studio_reports.trigger.sentence', 'When {measure} {op} {value}', {
                    measure: named ? measureLabel(named) : t('studio_reports.trigger.measure_gone', '{measure} (no longer in the app)', { measure: current }),
                    op: t(`studio_reports.trigger.op_${op}`, op),
                    value: typeof trigger.value === 'number' ? trigger.value.toLocaleString(locale) : '…',
                })}
            </span>
            <Labelled label={t('studio_reports.trigger.measure_pick', 'Measure to watch')} className="w-40">
                <select className={INPUT_CLS} value={current} disabled={disabled} onChange={(e) => onChange({ measure: e.target.value })} aria-label={t('studio_reports.trigger.measure_pick', 'Measure to watch')}>
                    {measures.some((m) => m.key === current) ? null : <option value={current}>{t('studio_reports.trigger.measure_gone', '{measure} (no longer in the app)', { measure: current })}</option>}
                    {measures.map((m) => <option key={m.key} value={m.key}>{measureLabel(m)}</option>)}
                </select>
            </Labelled>
            <Labelled label={t('studio_reports.trigger.op', 'How it is compared')} className="w-40">
                <select className={INPUT_CLS} value={String(trigger.op ?? 'gt')} disabled={disabled} onChange={(e) => onChange({ op: e.target.value })} aria-label={t('studio_reports.trigger.op', 'How it is compared')}>
                    {OPERATORS.map((op) => <option key={op} value={op}>{t(`studio_reports.trigger.op_${op}`, op)}</option>)}
                </select>
            </Labelled>
            <Labelled label={t('studio_reports.trigger.limit', 'The limit')} className="w-32">
                <LimitInput trigger={trigger} onChange={onChange} disabled={disabled} />
            </Labelled>
        </>
    );
}

/**
 * The limit of a saved threshold. Uncontrolled: a limit being retyped is not committed half-way, only a
 * number is, when the field is left (the server drops a threshold without one).
 */
function LimitInput({ trigger, onChange, disabled }: { trigger: ServerTrigger; onChange: (change: Partial<ServerTrigger>) => void; disabled: boolean }) {
    const { t } = useTranslation();
    const commit = (text: string) => {
        const n = Number(text.replace(',', '.'));
        if (text.trim() !== '' && Number.isFinite(n) && n !== trigger.value) onChange({ value: n });
    };
    return (
        <input
            key={`${trigger.id}:${String(trigger.value)}`}
            type="text" inputMode="decimal" className={INPUT_CLS} defaultValue={typeof trigger.value === 'number' ? String(trigger.value) : ''} disabled={disabled}
            placeholder={t('studio_reports.threshold.value_placeholder', 'For example 20000')}
            onBlur={(e) => commit(e.target.value)}
            aria-label={t('studio_reports.trigger.limit', 'The limit')}
        />
    );
}

/** A threshold starts by picking its measure; the draft asks the rest, and nothing is committed before the limit is given. */
function AddThreshold({ measures, disabled, onAdd }: { measures: Measure[]; disabled: boolean; onAdd: (measure: string) => void }) {
    const { t } = useTranslation();
    return (
        <select
            className={`${ADD_BTN} bg-transparent`} value="" disabled={disabled}
            onChange={(e) => { if (e.target.value) onAdd(e.target.value); }}
            aria-label={t('studio_reports.trigger.add', 'Add a threshold on a measure')}
        >
            <option value="">{t('studio_reports.trigger.add', 'Add a threshold on a measure')}</option>
            {measures.map((m) => <option key={m.key} value={m.key}>{measureLabel(m)}</option>)}
        </select>
    );
}

type MakeTrigger = (taken: ServerTrigger[], actionId: string) => ServerTrigger;

/**
 * One control per kind of trigger. A schedule and a webhook are added for the first action (so only when
 * the app has one); a threshold opens its draft, which can make the action that mails it, and is offered
 * only with `measures` to pick from.
 */
function AddButtons({ disabled, onAdd, onThreshold, measures, hasAction }: { disabled: boolean; onAdd: (make: MakeTrigger) => void; onThreshold: (measure: string) => void; measures: Measure[] | null; hasAction: boolean }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-wrap gap-2">
            {hasAction ? (
                <>
                    <button type="button" className={ADD_BTN} disabled={disabled} onClick={() => onAdd(newScheduleTrigger)}>
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        {t('studio_apps_schedule.panel.add', 'Add a schedule')}
                    </button>
                    <button type="button" className={ADD_BTN} disabled={disabled} onClick={() => onAdd(newWebhookTrigger)}>
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        {t('studio_apps_h5.add', 'Add a webhook')}
                    </button>
                </>
            ) : null}
            {measures?.length ? <AddThreshold measures={measures} disabled={disabled} onAdd={onThreshold} /> : null}
        </div>
    );
}

/** The app's measures, and whether a threshold on one may be offered (report delivery on); handed in, nothing is read. */
function useThresholdChoices(appId: string, given: Measure[] | undefined, delivery: boolean | undefined): { measures: Measure[]; offered: boolean } {
    const model = useMeasureModel(given ? null : appId);
    const available = useReportDeliveryAvailable(appId, delivery);
    const measures = given ?? measuresOf(model.data);
    return { measures, offered: available && measures.length > 0 };
}

export default function ServerTriggersPanel({ appId, definition, onCommit, disabled = false, api = triggersApi, measures: givenMeasures, reportDelivery }: ServerTriggersPanelProps) {
    const { t } = useTranslation();
    const { measures, offered } = useThresholdChoices(appId, givenMeasures, reportDelivery);
    const choices = useActionChoices(definition);
    const triggers = definitionTriggers(definition);
    // The armed state is only asked for an app that has, or had, a trigger: an app without one makes no request.
    const { state, flip, commit, views, onSwitch } = useTriggerList(api, appId, definition, onCommit, triggers.length > 0);
    const patch = (i: number, change: (trigger: ServerTrigger) => ServerTrigger) => commit(triggers.map((tr, j) => (j === i ? change(tr) : tr)));
    const first = choices[0]?.id;
    const [drafting, setDrafting] = useState<string | null>(null);
    const thresholds = offered ? measures : null;

    return (
        <section className="mt-6" data-testid="logic-server-triggers">
            <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">{t('studio_apps_h5.area_title', 'Triggers')}</h3>
                    <p className="text-xs text-[var(--text-tertiary)]">
                        {t('studio_apps_h5.area_desc', 'A trigger runs an action on the server, with nobody at the page: at set times, when another system calls its address, or when a record of the app changes. It only runs once the app is published.')}
                    </p>
                    <p className="text-xs font-medium text-[var(--text-secondary)]" data-testid="triggers-runs-as">
                        {t('studio_apps_schedule.panel.runs_as', 'It runs as the owner of this app: with the owner’s access to every row, the owner’s mailbox and the owner’s automations.')}
                    </p>
                </div>
                {triggers.length < MAX_SERVER_TRIGGERS && (first || thresholds?.length)
                    ? <AddButtons disabled={disabled} measures={thresholds} hasAction={!!first} onThreshold={setDrafting} onAdd={(make) => { if (first) commit([...triggers, make(triggers, first)]); }} />
                    : null}
            </div>
            {drafting && thresholds ? (
                <div className="mb-3">
                    <ThresholdDraft key={drafting} appId={appId} definition={definition} onCommit={onCommit} measures={thresholds} initialMeasure={drafting} onDone={() => setDrafting(null)} disabled={disabled} />
                </div>
            ) : null}
            {state.isError ? <p className="mb-2 text-xs text-[var(--error)]" role="alert">{t('studio_apps_schedule.panel.state_failed', 'Whether the triggers are armed could not be read.')}</p> : null}
            {/* A record trigger has its own form (RecordTriggersPanel, below); the index stays the one in the whole list. */}
            {triggers.map((tr, i) => (isRecordTrigger(tr) ? null : (
                <div key={tr.id || i} className="mb-3 flex flex-col gap-1" data-app-trigger={tr.id}>
                    <div className="flex flex-wrap items-center gap-2">
                        {isWebhookTrigger(tr)
                            ? <span className="text-xs font-medium text-[var(--text-secondary)]" data-trigger-kind="webhook">{t('studio_apps_h5.when', 'When another system calls its address')}</span>
                            : isDataReadyTrigger(tr)
                                ? <span className="text-xs font-medium text-[var(--text-secondary)]" data-trigger-kind="dataReady">{t('studio_warehouse.trigger.data_ready', 'When a source has loaded new data into a table')}</span>
                                : (
                                    <>
                                        {isThresholdTrigger(tr) ? <ThresholdFields trigger={tr} measures={measures} disabled={disabled} onChange={(change) => patch(i, (cur) => ({ ...cur, ...change }))} /> : null}
                                        <ScheduleFields schedule={tr.schedule} disabled={disabled} onChange={(schedule) => patch(i, (cur) => ({ ...cur, schedule }))} />
                                    </>
                                )}
                        <Labelled label={t('studio_apps_schedule.panel.action', 'Action to run')} className="min-w-[10rem] flex-1">
                            <select
                                className={INPUT_CLS} value={tr.actionId} disabled={disabled}
                                onChange={(e) => patch(i, (cur) => ({ ...cur, actionId: e.target.value }))}
                                aria-label={t('studio_apps_schedule.panel.action', 'Action to run')}
                            >
                                {choices.some((c) => c.id === tr.actionId) ? null : <option value={tr.actionId}>{t('studio_apps_schedule.panel.action_gone', 'An action that is no longer in the app')}</option>}
                                {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                            </select>
                        </Labelled>
                        <label className="flex items-center gap-1 text-xs text-[var(--text-secondary)]">
                            <input type="checkbox" checked={tr.enabled !== false} disabled={disabled} onChange={(e) => patch(i, (cur) => withEnabled(cur, e.target.checked))} />
                            {t('studio_apps_schedule.panel.enabled', 'On when published')}
                        </label>
                        <IconButton ariaLabel={t('studio_apps_schedule.panel.remove', 'Remove this trigger')} onClick={() => commit(triggers.filter((_, j) => j !== i))} disabled={disabled}>
                            <X />
                        </IconButton>
                    </div>
                    <TriggerStatus view={views.get(tr.id)} published={state.data?.published} busy={flip.isPending} onSwitch={(enabled) => onSwitch(tr.id, enabled)} />
                    {isWebhookTrigger(tr) && state.data ? (
                        <Suspense fallback={null}><WebhookTriggerDetails appId={appId} triggerId={tr.id} disabled={disabled} /></Suspense>
                    ) : null}
                </div>
            )))}
            {triggers.length ? (
                <p className="text-xs text-[var(--text-tertiary)]">
                    {t('studio_apps_schedule.panel.steps_hint', 'The action may only hold steps that work without a page: no navigation, dialogs, messages or refreshes. Saving the app tells you which step is in the way.')}
                </p>
            ) : null}
            {!first ? <p className="text-xs text-[var(--text-muted)]">{t('studio_apps_schedule.panel.no_actions', 'Add an action to the app first: a trigger runs one of its actions.')}</p> : null}
        </section>
    );
}
