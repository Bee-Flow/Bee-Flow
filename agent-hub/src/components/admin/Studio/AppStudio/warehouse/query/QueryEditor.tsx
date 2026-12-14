/**
 * The query editor: where a person builds a model table step by step, laid out as one wide screen.
 * The rows after the chosen step fill the width (a profile above each column; a click on a column's
 * name opens its panel), with the rows that did not fit under them. The right-hand panel holds the
 * steps as sentences with the rows each one leaves, a step added from a list of plain choices or
 * changed in a form, a step the assistant proposed drawn dashed where it would land, and the checks
 * under the steps; next to Steps it holds the tabs the screen gives it (Access, Refreshes, …).
 *
 * The steps are a draft (kept in the tab, recipeDraft.ts) until "Publish changes", which first shows
 * what publishing changes in rows and goes live on "Publish". Everything here is the owner's: it reads
 * the raw data. The one AI button, "Edit", hands the chosen step to the builder chat as a draft;
 * nothing is sent.
 *
 * A new column comes from a formula typed in the step's form (the server checks it as it is typed),
 * from examples (the server searches by code, ColumnProposal.tsx) or from the assistant (a dashed
 * proposed step). Each is added to the draft.
 */
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import ColumnMenu from './ColumnMenu';
import { columnAction } from './recipeActions';
import toast from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { dismissColumnProposal, useColumnProposals } from '@/hooks/appBuilderStream/columnProposals';
import { Button } from '@/ui/Button';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { fieldsInUseOf } from '@/api/studioWarehouseModels';
import type { ModelTablesApi, ModelTablesView, ModelTableView, StepProfile } from '@/api/studioWarehouseModels';
import { ImpactConfirm } from '../map/ImpactList';
import AskAiButton from '../../inspector/AskAiButton';
import useAskAi from '../../inspector/useAskAi';
import { partsOf } from '../models/modelTablesModel';
import { refusalText } from '../sourcesModel';
import QualityControl from './QualityControl';
import ChecksList from './ChecksList';
import ColumnDetail from './ColumnDetail';
import ColumnProposal from './ColumnProposal';
import FormulaCheck from './FormulaCheck';
import PreviewGrid, { type PreviewGridProps } from './PreviewGrid';
import ProposedStep from './ProposedStep';
import PublishSummary from './PublishSummary';
import QuarantineList from './QuarantineList';
import StepList from './StepList';
import StepEffect from './StepEffect';
import StepSettings from './StepSettings';
import { SHOWN_COLUMNS, askText, typedExamples } from './columnProposalModel';
import { useDataFocus } from '../useDataFocus';
import { ColumnTools, RecipeToolbar, useConflictReview } from './QueryTools';
import { draftReady, stepOf } from './stepModel';
import { useColumnPanel, type ColumnPanel } from './useColumnPanel';
import { useQueryEditor } from './useQueryEditor';
import type { ColumnProfile } from './ProfileHeader';

type T = ReturnType<typeof useTranslation>['t'];
const MUTED = 'text-xs text-[var(--text-tertiary)]';
const PREFIX = 'wh-table-side';
const PREVIEW_ROWS = 50;
/** The tab of the picture in time, which the menu's model group opens. */
const PICTURES = 'pictures';

/** A tab of the right-hand panel besides Steps. */
interface SidePanel { id: string; label: string; content: ReactNode }

export interface QueryEditorProps {
    api: ModelTablesApi; appId: string; view: ModelTablesView; table: ModelTableView; disabled?: boolean;
    /** Told whether the steps hold a draft that is not published yet. */
    onChangedChange?: (changed: boolean) => void;
    /** The other tabs of the right-hand panel (Access, Refreshes, …), after Steps. */
    sidePanels?: SidePanel[];
}

/** The heads of the grid: each column with what the profile says of it, when it is there. */
function headsOf(columns: Array<{ key: string; type: string }>, profile: StepProfile | undefined): ColumnProfile[] {
    return columns.map((c) => {
        const p = profile?.columns.find((x) => x.key === c.key);
        return p ? { key: c.key, type: c.type, filled: p.filled, distinct: p.distinct, rows: p.rows, empty: p.empty, min: p.min, max: p.max, top: p.top, ...(p.personal ? { personal: p.personal } : {}) } : { key: c.key, type: c.type };
    });
}

function ProfileNote({ profile, loading, format, t }: { profile: StepProfile | undefined; loading: boolean; format: (n: number) => string; t: T }) {
    if (loading) return <p className={MUTED}>{t('studio_query.profile.loading', 'Looking at the columns…')}</p>;
    if (!profile?.truncated && !profile?.leftOut) return null;
    return (
        <p className={MUTED} role="status">
            {profile.truncated ? t('studio_query.profile.prefix', 'The figures above the columns cover only the first {n} rows of this step.', { n: format(profile.rows) }) : ''}
            {profile.leftOut ? ` ${t('studio_query.profile.left_out', '{n} columns are left out of the figures.', { n: format(profile.leftOut) })}` : ''}
        </p>
    );
}

type Editor = ReturnType<typeof useQueryEditor>;

/** The request the one AI button drafts: the words and examples of the column panel when they are there, else the chosen step. */
function askFor(e: Editor, table: ModelTableView, panel: ColumnPanel, heads: ColumnProfile[], t: T): string {
    if (!panel.open || !panel.description.trim()) return t('studio_query.step.ask', 'Change step {n} of "{name}": ', { n: e.selected + 1, name: table.name });
    const personal = new Set(heads.filter((c) => c.personal).map((c) => c.key));
    return askText(t, { name: panel.name, table: table.name, step: e.selected + 1, description: panel.description, examples: typedExamples(e.preview.data?.rows ?? [], panel.wanted, heads.slice(0, SHOWN_COLUMNS).map((col) => col.key)), personal });
}

function draftTime(at: number | null, locale: string): string {
    return at === null ? '' : new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(at);
}

interface DraftBarProps { children: ReactNode; e: Editor; table: ModelTableView; panel: ColumnPanel; heads: ColumnProfile[]; disabled: boolean; locale: string; format: (n: number) => string; onPublish: () => void; t: T }

/** The line above the screen: the draft and its two actions, and the one AI button. */
function DraftBar({ e, table, panel, heads, disabled, locale, format, onPublish, t, children }: DraftBarProps) {
    const askAi = useAskAi();
    const kind = e.steps[e.selected] ? partsOf(e.steps[e.selected]).kind : '';
    const status = e.changed
        ? t('studio_table.draft.status', 'Draft · {n} changed · kept {time}', { n: format(e.changedSteps), time: draftTime(e.draftAt, locale) })
        : t('studio_workspace.stepsPublished', 'Steps published');
    return (
        <div className="flex flex-wrap items-center justify-between gap-2" data-testid="draft-bar">
            <span className={`${MUTED} whitespace-nowrap`} data-testid="draft-status">{status}</span>
            <div className="flex flex-wrap items-center gap-2">
                {e.changed ? (
                    <>
                        <Button size="sm" variant="ghost" disabled={disabled || !!e.settings || e.save.isPending} onClick={e.discard}>{t('studio_table.draft.discard', 'Discard draft')}</Button>
                        <Button size="sm" variant="primary" disabled={disabled || !!e.settings || e.save.isPending} onClick={onPublish}>{t('studio_table.draft.publish', 'Publish changes')}</Button>
                    </>
                ) : null}
                {children}
                <AskAiButton disabled={disabled || !!e.settings || e.changed || !kind} onClick={() => askAi(askFor(e, table, panel, heads, t), { kind: 'recipeStep', tableId: table.id, stepIndex: e.selected, stepKind: kind })}>
                    {t('studio_query.edit', 'Edit')}
                </AskAiButton>
            </div>
            {e.changed ? <p className={`${MUTED} w-full`}>{t('studio_table.draft.edit_after', 'Publish or discard the draft to ask the assistant about a step.')}</p> : null}
        </div>
    );
}

interface RowsProps { e: Editor; table: ModelTableView; format: (n: number) => string; heads: ColumnProfile[]; onOpenColumn: (key: string) => void; t: T; columnMenu?: PreviewGridProps['columnMenu'] }

function RowsSection({ e, table, format, heads, onOpenColumn, t, columnMenu }: RowsProps) {
    const rows = e.preview.data?.rows ?? [];
    const errors = e.preview.data?.errors ?? [];
    return (
        <section aria-label={t('studio_warehouse.models.preview_title', 'Rows of {name}', { name: table.name })} className="flex min-w-0 flex-col gap-1">
            <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('studio_workspace.stepPreview', 'Preview · Step {n} of {of}', { n: e.selected + 1, of: e.steps.length })}</h3>
            {table.held ? <p className="studio-preview-held">{t('studio_workspace.previewHeld', 'This preview uses the latest inputs. The app keeps the previous data until you review the refresh.')}</p> : null}
            {e.preview.isPending ? <p role="status" className={MUTED}>{t('studio_workspace.loading_sample', 'Reading sample rows…')}</p> : null}
            {errors.length ? <p className="text-xs text-[var(--text-secondary)]" role="status">{t('studio_warehouse.models.preview_errors', 'These steps cannot run yet: {errors}', { errors: errors.join(' ') })}</p> : null}
            {e.preview.error ? <p className="text-xs text-[var(--text-secondary)]" role="alert">{refusalText(e.preview.error, t)}</p> : null}
            {e.preview.data && !errors.length ? (
                <>
                    <PreviewGrid columns={heads} rows={rows} maxRows={PREVIEW_ROWS} onOpenColumn={e.settings ? undefined : onOpenColumn} columnMenu={columnMenu} />
                    <p className={MUTED}>{t('studio_warehouse.models.preview_note', '{n} rows shown{more}. Nothing is saved by looking.', { n: format(Math.min(rows.length, PREVIEW_ROWS)), more: e.preview.data.truncated || rows.length > PREVIEW_ROWS ? t('studio_warehouse.models.preview_more', ', there are more') : '' })}</p>
                    <p className={MUTED}>{t('studio_table.preview.header_hint', 'Click the name of a column for its panel: its figures, where it comes from and what uses it.')}</p>
                    <ProfileNote profile={e.profile.data} loading={e.profile.isFetching} format={format} t={t} />
                </>
            ) : null}
        </section>
    );
}

interface SettingsBlockProps { api: ModelTablesApi; appId: string; table: ModelTableView; e: Editor; disabled: boolean; format: (n: number) => string; pivotMax: number }

/** The form of the step being added or changed, with what the server says of a formula as it is typed. */
function SettingsBlock({ api, appId, table, e, disabled, format, pivotMax }: SettingsBlockProps) {
    if (!e.settings) return null;
    const after = e.selected;
    return (
        <StepSettings draft={e.settings.draft} onChange={e.setDraft} columns={e.columns} rawTables={e.inputs} ready={draftReady(e.settings.draft, e.columns)} adding={e.settings.index === null}
            onApply={e.apply} onCancel={e.cancel} disabled={disabled} rows={e.preview.data?.rows ?? []} pivotMax={pivotMax}
            extra={<><FormulaCheck api={api} appId={appId} tableId={table.id} steps={e.steps} after={after} draft={e.settings.draft} format={format} /><StepEffect onChange={e.setDraft} disabled={disabled} api={api} appId={appId} tableId={table.id} steps={e.steps} after={after} draft={e.settings.draft} columns={e.columns} format={format} /></>} />
    );
}

interface StepsTabProps { api: ModelTablesApi; appId: string; table: ModelTableView; e: Editor; panel: ColumnPanel; disabled: boolean; format: (n: number) => string; name: (ref: string) => string; pivotMax: number; onOpenPictures?: () => void }

/** The Steps tab: the step list with the assistant's proposals dashed in place, the form of a step, and the checks. */
function StepsTab({ api, appId, table, e, panel, disabled, format, name, pivotMax, onOpenPictures }: StepsTabProps) {
    const proposals = useColumnProposals(table.id);
    const last = e.steps.length - 1;
    const at = (upTo: number | null) => Math.min(Math.max(upTo ?? 0, 0), last);
    const renderAfter = (i: number) => proposals.filter((p) => at(p.upTo) === i).map((p) => (
        <ProposedStep key={p.at} proposal={{ step: p.step, after: i, rows: p.rows, filled: p.filled, capped: p.capped }} rawName={name} format={format} disabled={disabled || !!e.settings}
            onApply={() => { e.insert(p.step, i); dismissColumnProposal(p); }} onDismiss={() => dismissColumnProposal(p)} />
    ));
    return (
        <div className="flex flex-col gap-3">
            <SettingsBlock api={api} appId={appId} table={table} e={e} disabled={disabled || e.preview.isPending} format={format} pivotMax={pivotMax} />
            <StepList steps={e.steps} hasColumns={e.columns.length > 0} selected={e.selected} editing={e.settings?.index ?? null} measures={e.measure.data?.steps} format={format}
                onSelect={e.settings ? undefined : e.select} onEdit={e.edit} onMove={e.move} onRemove={e.remove} onAdd={e.add} onExample={panel.show} rawName={name} disabled={disabled || !!e.settings} renderAfter={renderAfter} onOpenPictures={onOpenPictures} />
            <ChecksList checks={table.checkList ?? []} tableName={name} format={format} />
        </div>
    );
}

interface PublishProps { api: ModelTablesApi; appId: string; table: ModelTableView; e: Editor; disabled: boolean; format: (n: number) => string; onDone: () => void; t: T }

/** The publish summary, and the publish itself (with the question when it drops fields in use). */
function Publish({ api, appId, table, e, disabled, format, onDone, t }: PublishProps) {
    const conflict = useConflictReview(e, table, (ref) => e.inputs.find((x) => x.id === ref)?.name ?? ref);
    const send = (confirm = false) => e.save.mutate({ s: e.steps, confirm }, {
        onSuccess: () => { toast.success(t('studio_table.publish.done', 'Published. The table is refreshed with the new steps in a moment.')); onDone(); },
        // Steps that drop or rename fields other parts use: the list of what breaks, and the owner's choice.
        onError: (err) => { const used = fieldsInUseOf(err); if (used) e.setInUse(used); else toast.error(refusalText(err, t)); },
    });
    return (
        <>
            {conflict.review}
            <ImpactConfirm items={e.inUse} onCancel={() => e.setInUse(null)} onConfirm={() => { e.setInUse(null); send(true); }} />
            <PublishSummary api={api} appId={appId} tableId={table.id} tableName={table.name} steps={e.steps} changedSteps={e.changedSteps} format={format}
                busy={e.save.isPending} disabled={disabled || conflict.blocked} onPublish={() => send()} onBack={onDone} />
        </>
    );
}

/** A column of the rows shown, with where it comes from. */
const columnOf = (e: Editor, key: string) => e.preview.data?.columns.find((c) => c.key === key);

/** A table by its id or key: a raw table, another model table; the words for loaded data without one. */
function namer(e: Editor, view: ModelTablesView, t: T): (ref: string) => string {
    return (ref) => [...e.inputs, ...(view.referenceTables ?? [])].find((r) => r.id === ref || r.key === ref)?.name ?? view.tables.find((m) => m.id === ref || m.key === ref)?.name ?? (ref || t('studio_table.words.loaded_data', 'Loaded data'));
}

interface SideProps { api: ModelTablesApi; appId: string; table: ModelTableView; e: Editor; panel: ColumnPanel; disabled: boolean; format: (n: number) => string; name: (ref: string) => string; pivotMax: number; sidePanels: SidePanel[]; t: T }

/** The tabs of the right-hand panel: Steps, then the ones the screen gives. */
function SideTabs({ sidePanels, t, ...steps }: SideProps) {
    const [side, setSide] = useState('steps');
    const tabs = [{ id: 'steps', label: t('studio_warehouse.mpanel.tab.steps', 'Steps') },
        ...sidePanels.map((p) => ({ id: p.id, label: p.label, disabled: !!steps.e.settings }))];
    const tab = !steps.e.settings && tabs.some((x) => x.id === side) ? side : 'steps';
    return (
        <>
            {/* Six tabs do not fit the panel on one line: they wrap, so every tab stays in sight. */}
            <Tabs items={tabs} value={tab} onChange={setSide} label={t('studio_warehouse.mpanel.tabs', 'Model table sections')} idPrefix={PREFIX} wrap />
            <div id={tabPanelId(PREFIX, tab)} role="tabpanel" aria-labelledby={tabId(PREFIX, tab)} className="flex flex-col gap-3">
                {/* The steps stay mounted on the other tabs, so a look at Access keeps the form of a step open. */}
                <div className={tab === 'steps' ? 'flex flex-col gap-3' : 'hidden'}><StepsTab {...steps} onOpenPictures={sidePanels.some((p) => p.id === PICTURES) ? () => setSide(PICTURES) : undefined} /></div>
                {sidePanels.map((p) => (tab === p.id ? <div key={p.id} className="flex flex-col gap-3">{p.content}</div> : null))}
            </div>
        </>
    );
}

/** How many values a pivot step may turn into columns (0 = no cap). */
const pivotMaxOf = (view: ModelTablesView): number => view.pivotMax ?? 0;

function useRecipeFocus(tableId: string, e: Editor) {
    const current = e.steps[e.selected];
    useDataFocus(e.changed || !current ? { tableId } : {
        kind: 'recipeStep', tableId, stepIndex: e.selected, stepKind: partsOf(current).kind,
    });
}

interface SidebarProps extends SideProps {
    publishing: boolean;
    opened?: ColumnProfile;
    closePublish: () => void;
    closeColumn: () => void;
}

function EditorChecks({ api, appId, table, e, name, format, disabled, view }: StepsTabProps & { view: ModelTablesView }) {
    return <QualityControl api={api} table={table} appId={appId} inputs={[...e.inputs, ...(view.referenceTables ?? [])]} name={name} format={format}
        changed={e.changed} disabled={disabled || !!e.settings || e.save.isPending} version={view.version} />;
}

function QuerySidebar({ publishing, opened, closePublish, closeColumn, ...props }: SidebarProps) {
    const { api, appId, table, name, e, format, disabled, panel } = props;
    if (publishing && e.changed) return <Publish {...props} onDone={closePublish} />;
    if (!opened) return <SideTabs {...props} />;
    const actions = <ColumnTools e={e} column={opened.key} disabled={disabled || panel.open}
        onStart={(draft) => { closeColumn(); e.start(draft); }} />;
    return <ColumnDetail api={api} appId={appId} tableId={table.id} profile={opened} column={columnOf(e, opened.key)}
        tableName={name} format={format} actions={actions} onClose={closeColumn} />;
}

function columnActions({ e, disabled, publishing, panel, closeColumn }: Pick<SidebarProps, 'e' | 'disabled' | 'publishing' | 'panel' | 'closeColumn'>): RowsProps['columnMenu'] {
    if (disabled || publishing || panel.open || e.settings || e.save.isPending) return undefined;
    return (head, rows) => (
        <ColumnMenu key={e.selected} column={head} rows={rows}
            onAdd={(draft) => { closeColumn(); e.insert(stepOf(draft, e.columns), e.selected); }}
            onConfigure={(key) => { closeColumn(); e.start(columnAction('filter', key, e.columns, e.inputs)); }} />
    );
}

export default function QueryEditor({ api, appId, view, table, disabled = false, onChangedChange, sidePanels = [] }: QueryEditorProps) {
    const { t, resolvedLocale } = useTranslation();
    const e = useQueryEditor(api, appId, view, table);
    useRecipeFocus(table.id, e);
    useEffect(() => { onChangedChange?.(e.changed); }, [onChangedChange, e.changed]);
    const panel = useColumnPanel(e.selected);
    const [column, setColumn] = useState<string | null>(null);
    const [publishing, setPublishing] = useState(false);
    const format = useMemo(() => { const f = new Intl.NumberFormat(resolvedLocale); return (n: number) => f.format(n); }, [resolvedLocale]);
    // A step may read another model table too: its name, not the word for loaded data.
    const name = namer(e, view, t);
    const heads = headsOf(e.preview.data?.columns ?? [], e.profile.data);
    const opened = column ? heads.find((h) => h.key === column) : undefined;
    const openColumn = (key: string) => { setPublishing(false); setColumn(key); };
    const menu = columnActions({ e, disabled, publishing, panel, closeColumn: () => setColumn(null) });
    const props = { api, appId, table, e, disabled, format, name, panel, t, sidePanels, pivotMax: pivotMaxOf(view) };
    return (
        <div className="studio-query flex min-w-0 flex-col gap-3" data-testid="table-screen-body">
            <DraftBar e={e} table={table} panel={panel} heads={heads} disabled={disabled} locale={resolvedLocale} format={format} onPublish={() => { setColumn(null); setPublishing(true); }} t={t}>
                <EditorChecks {...props} view={view} />
            </DraftBar>
            {e.conflict ? <p role="status" className="studio-recipe-conflict">{t('studio_workspace.published_changed', 'Someone changed the published steps while you were editing. Review your draft before publishing. Discarding it restores the latest version.')}</p> : null}
            <RecipeToolbar e={e} disabled={disabled || publishing || panel.open} onAdd={(kind) => { setColumn(null); e.add(kind); }} />
            <div className="studio-query-grid">
                <div className="flex min-w-0 flex-col gap-3" data-testid="table-preview">
                    {panel.open ? (
                        <ColumnProposal api={api} appId={appId} tableId={table.id} steps={e.steps} selected={e.selected} rows={e.preview.data?.rows ?? []} heads={heads}
                            panel={panel} queryAi={view.queryAi} format={format} onUse={e.insert} disabled={disabled || e.changed} />
                    ) : null}
                    <RowsSection e={e} table={table} format={format} heads={heads} onOpenColumn={openColumn} columnMenu={menu} t={t} />
                    <section aria-label={t('studio_query.quarantine.title', 'Rows that did not fit')} className="flex flex-col gap-1">
                        <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('studio_query.quarantine.title', 'Rows that did not fit')}</h3>
                        {e.quarantine.data ? <QuarantineList view={e.quarantine.data} format={format} /> : null}
                        {e.quarantine.error ? <p className={MUTED} role="alert">{refusalText(e.quarantine.error, t)}</p> : null}
                    </section>
                </div>
                <aside className="studio-query-panel" data-testid="table-side" aria-label={t('studio_table.side.aria', 'Steps and checks of {name}', { name: table.name })}>
                    <QuerySidebar {...props} publishing={publishing} opened={opened} closeColumn={() => setColumn(null)} closePublish={() => setPublishing(false)} />
                </aside>
            </div>
        </div>
    );
}
