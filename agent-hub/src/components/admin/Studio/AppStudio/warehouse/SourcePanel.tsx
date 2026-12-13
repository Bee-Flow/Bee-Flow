/**
 * The panel of one source, on the right: Settings | Preview | Loads | Test | Used by (the tabs wrap
 * rather than cut a label off). In its head one primary button (Confirm, Resume while paused, else
 * Load now, which opens the Loads tab so the run is seen) and one "Bewerken" button that drafts a
 * request in the builder chat with this source as the context; the panel has no second AI button.
 * Preview and Checks read the source's first page on request; person columns come as a profile. A
 * read the source refuses shows what went wrong in the tab, with what it answered under Details.
 * Settings shows where the source reads, lets the owner change it by hand (SourceSettingsForm.tsx),
 * pause it, and holds the labelled switch that lets the AI read the values of its person columns,
 * which asks first before it turns on.
 */
import { useId, useState } from 'react';
import { useDataFocus } from './useDataFocus';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import useTranslation from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { Button } from '@/ui/Button';
import { Drawer } from '@/ui/Drawer';
import { Switch } from '@/ui/fields';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import type { Inspection, SourceView, TrialResult, UsedByItem, WarehouseApi } from '@/api/studioWarehouse';
import AskAiButton from '../inspector/AskAiButton';
import useAskAi from '../inspector/useAskAi';
import PreviewGrid, { profilesOf } from './query/PreviewGrid';
import SourceMenu from './SourceMenu';
import SourceRuns from './SourceRuns';
import UpdateFile from './UpdateFile';
import SourceSettingsForm from './SourceSettingsForm';
import RefusalNote from './RefusalNote';
import TrialSummary from './TrialSummary';
import PushInbox from './PushInbox';
import { freshnessOfSource, kindText, originRows, problemText, refusalOf, refusalText, scheduleText, sourceActions, sourceStateText, strategyText } from './sourcesModel';
import type { Refusal } from './sourcesModel';
import { isLive, useAiValues, useWarehouseChange } from './warehouseQueries';
import './sourceSettings.css';

type T = ReturnType<typeof useTranslation>['t'];
export type PanelTab = 'settings' | 'preview' | 'runs' | 'checks' | 'used';

export interface SourcePanelProps {
    minimum?: number;
    api: WarehouseApi;
    appId: string;
    source: SourceView;
    tableName: string;
    /** The raw table's subject fields: the columns marked personal; "Erase a person" needs at least one. */
    subjectFields?: readonly string[];
    /** The raw table's columns, for changing their type by hand. */
    fields?: ReadonlyArray<{ key: string; name?: string; type: string }>;
    /** The columns whose name says they hold personal data, with the kind (they stay marked). */
    personalByName?: Readonly<Record<string, string>>;
    disabled?: boolean;
    onClose: () => void;
    onTransform?: (rawId: string) => void;
}

const MUTED = 'text-xs text-[var(--text-tertiary)]';
const PREFIX = 'wh-source';

function LoadButton({ api, appId, source, disabled, setTab }: Pick<SourcePanelProps, 'api' | 'appId' | 'source' | 'disabled'> & { setTab: (tab: PanelTab) => void }) {
    const { t } = useTranslation();
    const can = sourceActions(source);
    const confirm = useWarehouseChange(appId, () => api.confirm(appId, [source.id]));
    const run = useWarehouseChange(appId, () => api.runNow(appId, source.id));
    const resume = useWarehouseChange(appId, () => api.pause(appId, source.id, false));
    const failed = (e: unknown) => toast.error(refusalText(e, t));
    let primary;
    if (can.confirm) primary = <Button size="sm" variant="primary" disabled={disabled} busy={confirm.isPending} onClick={() => confirm.mutate(undefined, { onError: failed, onSuccess: () => toast.success(t('studio_warehouse.action.confirmed', 'The source is confirmed: it loads as you from now on.')) })}>{t('studio_warehouse.action.confirm', 'Confirm')}</Button>;
    else if (can.resume) primary = <Button size="sm" variant="primary" disabled={disabled} busy={resume.isPending} onClick={() => resume.mutate(undefined, { onError: failed, onSuccess: () => toast.success(t('studio_warehouse.action.resumed', 'The source loads again.')) })}>{t('studio_warehouse.action.resume', 'Resume')}</Button>;
    else primary = <Button size="sm" variant="primary" disabled={disabled || isLive(source.lastRun)} busy={run.isPending} onClick={() => run.mutate(undefined, { onError: failed, onSuccess: () => { setTab('runs'); toast.success(t('studio_warehouse.action.queued', 'The source will load in a moment.')); } })}>{t('studio_warehouse.action.run', 'Load now')}</Button>;
    return primary;
}

export default function SourcePanel({ api, appId, minimum, source, tableName, subjectFields = [], fields = [], personalByName, disabled = false, onClose, onTransform }: SourcePanelProps) {
    const { t } = useTranslation();
    const askAi = useAskAi();
    useDataFocus({ kind: 'source', sourceId: source.id });
    const [tab, setTab] = useState<PanelTab>('settings');
    const [dirty, setDirty] = useState(false);
    const [asking, setAsking] = useState(false);
    const close = () => { if (dirty) setAsking(true); else onClose(); };
    const blocked = disabled || dirty;
    const edit = (
        <AskAiButton disabled={disabled} onClick={() => askAi(t('studio_warehouse.panel.ask', 'Change the source "{name}": ', { name: source.name }), { kind: 'source', sourceId: source.id })}>
            {t('studio_warehouse.panel.edit', 'Edit')}
        </AskAiButton>
    );
    const items = [
        { id: 'settings' as const, label: t('studio_warehouse.panel.tab.settings', 'Settings') },
        { id: 'preview' as const, label: t('studio_warehouse.panel.tab.preview', 'Preview') },
        { id: 'runs' as const, label: t('studio_warehouse.panel.tab.runs', 'Loads') },
        { id: 'checks' as const, label: t('studio_warehouse.panel.tab.checks', 'Test') },
        { id: 'used' as const, label: t('studio_warehouse.panel.tab.used', 'Used by'), count: source.usedBy?.length ?? null },
    ];
    return (
        <Drawer open onClose={close} size="wide" title={source.name} headerActions={(
            <span className="flex items-center gap-2">
                <LoadButton api={api} appId={appId} source={source} disabled={blocked} setTab={setTab} />{edit}
                <SourceMenu api={api} appId={appId} source={source} tableName={tableName} subjectNames={subjectFields.map((k) => fields.find((f) => f.key === k)?.name || k)} disabled={disabled} onRemoved={onClose} />
            </span>
        )}>
            <div className="studio-source-panel flex flex-col gap-3" data-testid="source-panel">
                <Tabs items={items} value={tab} onChange={setTab} label={t('studio_warehouse.panel.tabs', 'Source sections')} idPrefix={PREFIX} wrap />
                {dirty && <p className="studio-source-draft" role="status">{t('studio_workspace.source_draft', 'Save or discard your changes in Settings before loading.')}</p>}
                <ConfirmDialog open={asking} onCancel={() => setAsking(false)} onConfirm={onClose}
                    title={t('studio_workspace.source_close', 'Discard unsaved source settings?')}
                    confirmLabel={t('studio_workspace.discard', 'Discard changes')} cancelLabel={t('studio_warehouse.panel.cancel', 'Cancel')} destructive />
                <div id={tabPanelId(PREFIX, tab)} role="tabpanel" aria-labelledby={tabId(PREFIX, tab)} className="flex flex-col gap-3">
                    {tab === 'settings' ? (
                        <>
                            <TransformLoaded {...{ source, tableName, onTransform }} disabled={blocked} />
                            {source.kind === 'file' ? <UpdateFile api={api} appId={appId} source={source} disabled={disabled} /> : null}
                            <SettingsTab api={api} appId={appId} source={source} tableName={tableName} disabled={disabled} t={t} />
                        </>
                    ) : null}
                    <div hidden={tab !== 'settings'}>
                        <SourceSettingsForm key={source.id} onDirty={setDirty} {...{ minimum, api, appId, source, fields, subjectFields, personalByName, disabled }} />
                    </div>
                    {tab === 'preview' ? <PreviewTab api={api} appId={appId} source={source} t={t} /> : null}
                    {tab === 'runs' ? <SourceRuns api={api} appId={appId} source={source} heading={false} /> : null}
                    {tab === 'checks' ? <ChecksTab api={api} appId={appId} source={source} t={t} /> : null}
                    {tab === 'used' ? <UsedByTab source={source} t={t} /> : null}
                </div>
            </div>
        </Drawer>
    );
}

function SettingsTab({ api, appId, source: s, tableName, disabled, t }: { api: WarehouseApi; appId: string; source: SourceView; tableName: string; disabled: boolean; t: T }) {
    const rows: Array<[string, string]> = [
        [t('studio_warehouse.panel.kind', 'Kind'), kindText(s.kind, t)],
        ...originRows(s.origin, t),
        [t('studio_warehouse.panel.table', 'Loads into'), tableName],
        [t('studio_warehouse.panel.strategy', 'How it loads'), strategyText(s.strategy, t)],
        [t('studio_warehouse.panel.schedule', 'How often'), scheduleText(s, t)],
        ...(freshnessOfSource(s, t) ? [[t('studio_warehouse.panel.freshness', 'How fresh'), freshnessOfSource(s, t) as string] as [string, string]] : []),
        [t('studio_warehouse.panel.state', 'State'), sourceStateText(s, t)],
    ];
    return (
        <>
            <dl className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px] [overflow-wrap:anywhere] rounded-lg border border-[var(--ui-border)] p-3">
                {rows.map(([k, v]) => [<dt key={`k-${k}`} className="text-[var(--text-tertiary)]">{k}</dt>, <dd key={`v-${k}`} className="text-[var(--text-primary)]">{v}</dd>])}
            </dl>
            {s.kind === 'push' ? <PushInbox api={api} appId={appId} source={s} disabled={disabled} /> : null}
            <AiValuesSwitch api={api} appId={appId} source={s} disabled={disabled} t={t} />
            <PauseRow api={api} appId={appId} source={s} disabled={disabled} t={t} />
        </>
    );
}

/** The AI values switch: a visible label, a sentence that says what its state means, and a question before it turns on. */
function AiValuesSwitch({ api, appId, source: s, disabled, t }: { api: WarehouseApi; appId: string; source: SourceView; disabled: boolean; t: T }) {
    const labelId = useId();
    const [asking, setAsking] = useState(false);
    const values = useAiValues(api, appId);
    const toggle = useWarehouseChange(appId, (on: boolean) => api.setAiValues(appId, s.id, on));
    const failed = (e: unknown) => toast.error(refusalText(e, t));
    const on = values.data?.objectIds.includes(s.id) ?? false;
    const label = t('studio_warehouse.panel.ai_values', 'The AI may read what is in columns with personal data');
    return (
        <div className="flex flex-col gap-1">
            <span className="flex items-center gap-2">
                <Switch checked={on} aria-labelledby={labelId} label={label} disabled={disabled || values.isPending || toggle.isPending}
                    onChange={(next) => { if (next) setAsking(true); else toggle.mutate(false, { onError: failed }); }} />
                <span id={labelId} className="text-xs text-[var(--text-primary)]">{label}</span>
            </span>
            <p className={MUTED}>{on
                ? t('studio_warehouse.panel.ai_values_on', 'On: the AI reads what is in the columns of this source that hold personal data. Turning this on or off is recorded in the audit log.')
                : t('studio_warehouse.panel.ai_values_off', 'Off: the AI only sees what kind of personal data a column holds and how many values it has. Turning this on or off is recorded in the audit log.')}</p>
            <ConfirmDialog open={asking} onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); toggle.mutate(true, { onError: failed }); }}
                title={t('studio_warehouse.panel.ai_values_confirm_title', 'Let the AI read personal data from "{name}"?', { name: s.name })}
                description={t('studio_warehouse.panel.ai_values_confirm_note', 'The AI then reads names, e-mail addresses and other personal data in the columns of this source when it works on the app. This is recorded in the audit log, and you can turn it off again at any time.')}
                confirmLabel={t('studio_warehouse.panel.ai_values_confirm', 'Let the AI read them')} cancelLabel={t('studio_warehouse.panel.cancel', 'Cancel')} />
        </div>
    );
}

/** Pause or resume, on a row of its own with the sentence that says what it does. */
function PauseRow({ api, appId, source: s, disabled, t }: { api: WarehouseApi; appId: string; source: SourceView; disabled: boolean; t: T }) {
    const pause = useWarehouseChange(appId, (paused: boolean) => api.pause(appId, s.id, paused));
    const failed = (e: unknown) => toast.error(refusalText(e, t));
    const resumed = () => toast.success(t('studio_warehouse.action.resumed', 'The source loads again.'));
    if (s.block === 'unconfirmed') return null;
    const paused = s.block === 'paused';
    return (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-default)] px-3 py-2">
            <p className="text-xs text-[var(--text-secondary)]" role={paused ? 'status' : undefined}>{paused
                ? t('studio_warehouse.panel.paused_note', 'This source is paused: it loads nothing, not even on its schedule, until you resume it.')
                : t('studio_warehouse.panel.pause_note', 'Pausing stops this source from loading, also on its schedule, until you resume it.')}</p>
            {paused
                ? <Button size="sm" variant="ghost" disabled={disabled || pause.isPending} onClick={() => pause.mutate(false, { onError: failed, onSuccess: resumed })}>{t('studio_warehouse.action.resume', 'Resume')}</Button>
                : <Button size="sm" variant="ghost" disabled={disabled || pause.isPending} onClick={() => pause.mutate(true, { onError: failed })}>{t('studio_warehouse.action.pause', 'Pause')}</Button>}
        </div>
    );
}

function PreviewTab({ api, appId, source, t }: { api: WarehouseApi; appId: string; source: SourceView; t: T }) {
    const [insp, setInsp] = useState<Inspection | null>(null);
    const [refused, setRefused] = useState<Refusal | null>(null);
    const read = useWarehouseChange(appId, () => api.inspect(appId, source.id));
    const onRead = () => read.mutate(undefined, { onSuccess: (r) => { setRefused(null); setInsp(r); }, onError: (e) => { setInsp(null); setRefused(refusalOf(e, t)); } });
    return (
        <>
            <Button size="sm" busy={read.isPending} onClick={onRead}>
                {t('studio_warehouse.panel.read_first_page', 'Read the first page')}
            </Button>
            {refused ? <RefusalNote refusal={refused} /> : null}
            {insp?.scanUnavailable ? <p className="text-xs text-[var(--text-secondary)]" role="status">{t('studio_warehouse.panel.scan_unavailable_owner', 'The scan for personal data could not run, so these columns could not be checked: {columns}. You see their values; the AI treats them as personal unless you leave them unmarked under Settings.', { columns: insp.scanUnavailable.columns.join(', ') })}</p> : null}
            {insp ? <PreviewGrid columns={profilesOf(insp.columns, insp.personalColumns, insp.read, insp.scanUnavailable?.columns)} rows={insp.rows} maxRows={20} /> : <p className={MUTED}>{t('studio_warehouse.panel.preview_note_owner', 'Reads the first page of the source now. Nothing is saved. Columns marked as personal data show only their kind and counts.')}</p>}
        </>
    );
}

function ChecksTab({ api, appId, source, t }: { api: WarehouseApi; appId: string; source: SourceView; t: T }) {
    const [trial, setTrial] = useState<TrialResult | null>(null);
    const [refused, setRefused] = useState<Refusal | null>(null);
    const check = useWarehouseChange(appId, () => api.trial(appId, source.id));
    const onCheck = () => check.mutate(undefined, { onSuccess: (r) => { setRefused(null); setTrial(r); }, onError: (e) => { setTrial(null); setRefused(refusalOf(e, t)); } });
    const last = source.lastRun;
    return (
        <>
            {last?.status === 'failed' && last.problem ? <p className="text-xs text-[var(--text-secondary)]">{t('studio_warehouse.panel.last_error', 'The last load did not succeed: {problem}', { problem: problemText(last.problem, t) })}</p> : null}
            <Button size="sm" busy={check.isPending} onClick={onCheck}>
                {t('studio_warehouse.panel.run_trial', 'Test load')}
            </Button>
            {refused ? <RefusalNote refusal={refused} /> : null}
            {trial ? <TrialSummary trial={trial} where="panel" /> : <p className={MUTED}>{t('studio_warehouse.panel.checks_note', 'A test load reads the first page as a real load would and counts the rows that would be refused. Nothing is saved.')}</p>}
        </>
    );
}

/** One reader of the table in the person's words: the field of a table, a measure, a screen. */
function usedByText(u: UsedByItem, t: T): string {
    if (u.kind === 'field') return t('studio_warehouse.panel.used_field', 'Field "{name}" of the table "{table}"', { name: u.name, table: u.table ?? '' });
    if (u.kind === 'measure') return t('studio_warehouse.panel.used_measure', 'Measure "{name}"', { name: u.name });
    return t('studio_warehouse.panel.used_screen', 'Screen "{name}"', { name: u.name });
}

function UsedByTab({ source, t }: { source: SourceView; t: T }) {
    const used = source.usedBy ?? [];
    if (!used.length) return <p className={MUTED}>{t('studio_warehouse.panel.used_none', 'Nothing else in the app uses this table yet.')}</p>;
    return <ul className="flex flex-col gap-0.5 text-xs text-[var(--text-secondary)]">{used.map((u) => <li key={`${u.kind}-${u.table ?? ''}-${u.name}`}>{usedByText(u, t)}</li>)}</ul>;
}

function TransformLoaded({ source, tableName, disabled, onTransform }: Pick<SourcePanelProps, 'source' | 'tableName' | 'disabled' | 'onTransform'>) {
    const { t } = useTranslation();
    return onTransform && source.lastRun?.status === 'done' ? (
        <div className="studio-next">
            <span className="flex-1 text-sm">{t('studio_workspace.loaded', 'The load into {name} is complete. Create a model table to transform these rows.', { name: tableName })}</span>
            <Button size="sm" disabled={disabled} onClick={() => onTransform(source.target)}>{t('studio_workspace.transform', 'Transform')}</Button>
        </div>
    ) : null;
}
