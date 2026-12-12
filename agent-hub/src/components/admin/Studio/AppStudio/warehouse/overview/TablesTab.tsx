/**
 * The Tables tab of the Data area: every table of the app as a card, with a line between tables that
 * are linked (TablesCanvas), one "Next step" line, and an empty state with three starts. It takes the
 * place of the former Tables, Sources, Models and Map subtabs; what they did stays one click away:
 *
 *   a model table's card       its wide screen (ModelTablePanel), in place of the cards
 *   an app table's card        the table designer, on that table (`onOpenDesigner`)
 *   a source or loaded data    the sources (SourcesTab), with that source open; "Add data" opens its wizard
 *   As list (L)                the model tables as rows with Refresh (ModelTablesSection) and the list of
 *                              what loads and reads what (DataMapList)
 *   Sources and loaded data (F) the sources and the loaded data as cards on the same canvas, with what
 *                              fills each table drawn as an arrow
 *   Access and privacy         the owner's door to who reads which table, personal data and erasure
 *                              requests, a tab of the Roles area (rbac/privacy/AccessPrivacyView)
 *   Activity                   every load and refresh and what waits for the owner (activity/ActivityView),
 *                              from the toolbar (with how many tables need the owner), from a card's status
 *                              (on that table), from the next-step line when something waits, and from a
 *                              model table's held rows
 *
 * The sources, loaded data and model tables are the owner's (collab/buildRights.ts `sources`), and only
 * while the warehouse is on; anyone else sees the app's own tables and their links. The api objects
 * are injectable (tests).
 */
import { useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { warehouseApi } from '@/api/studioWarehouse';
import type { WarehouseApi } from '@/api/studioWarehouse';
import { modelTablesApi } from '@/api/studioWarehouseModels';
import type { ModelTablesApi } from '@/api/studioWarehouseModels';
import { activityApi as defaultActivityApi } from '@/api/studioWarehouseActivity';
import type { ActivityApi } from '@/api/studioWarehouseActivity';
import { useMayDo } from '../../collab/buildRights';
import { useEditorChrome } from '../../editor/EditorChromeContext';
import ActivityView from '../activity/ActivityView';
import DataMapList from '../map/DataMapList';
import KeyMapPanel from '../models/KeyMapPanel';
import type { KeyMapTable } from '../models/keyMapModel';
import ModelTablePanel from '../models/ModelTablePanel';
import ModelTablesSection, { CreateModelTable } from '../models/ModelTablesSection';
import { focusSource } from '../sourceFocus';
import SourcesTab from '../SourcesTab';
import type { SourceKind } from '../sourceWizardModel';
import { refusalText } from '../sourcesModel';
import TablesCanvas from './TablesCanvas';
import { nextStepOf, visibleMap } from './tablesMapModel';
import type { NextStep, TableCard, TablesMap } from './tablesMapModel';
import { useTablesMap } from './useTablesMap';

type T = ReturnType<typeof useTranslation>['t'];
const MUTED = 'text-xs text-[var(--text-tertiary)]';

/** Which part of the Data area shows, as the assistant names it (server: dataPack/dataPackView.mts). */
export type TablesArea = 'tables' | 'sources' | 'map';
type Screen = { kind: 'cards' } | { kind: 'sources'; adding: SourceKind | null } | { kind: 'list' } | { kind: 'model'; id: string; making?: boolean } | { kind: 'activity'; tableId: string | null };

export interface TablesTabProps {
    appId: string | undefined;
    disabled?: boolean;
    /** The warehouse is on for this app (the sources' overview does not say it is off). */
    warehouseOn: boolean;
    /** Opens the table designer, on this table when one is given. */
    onOpenDesigner: (tableId: string | null) => void;
    /** Told which part shows, so a turn of the assistant gets the tools of that part. */
    onAreaChange?: (area: TablesArea) => void;
    /** Opens Access and privacy in the Roles area (the owner's): who reads which table is set there. */
    onOpenAccess?: () => void;
    /** Open on the sources or the list (a link that asked for the former Sources or Map subtab). */
    initial?: 'sources' | 'list' | null;
    api?: ModelTablesApi;
    runsApi?: WarehouseApi;
    activityApi?: ActivityApi;
}

const areaOf = (s: Screen): TablesArea => (s.kind === 'sources' ? 'sources' : s.kind === 'list' ? 'map' : 'tables');

/** The tables that need the owner now: held rows, a failed run (the cards' status says so). */
const needsYou = (map: TablesMap | null | undefined): number => (map ? map.cards.filter((c) => c.kind !== 'app' && (c.status === 'waiting' || c.status === 'failed')).length : 0);

/** A card opens where its table lives: a model table on its screen, an app table in the designer, a source or its loaded data with the sources. */
function openCard(card: TableCard, to: { setScreen: (s: Screen) => void; onOpenDesigner: (id: string) => void; openSource: (id: string) => void }): void {
    if (card.kind === 'model') { to.setScreen({ kind: 'model', id: card.id }); return; }
    if (card.kind === 'app') { to.onOpenDesigner(card.id); return; }
    const source = card.kind === 'source' ? card.id : card.sourceId;
    if (source) { to.openSource(source); return; }
    to.setScreen({ kind: 'sources', adding: null });
}

/** What the next-step line's button does: make the model table, open Activity on what waits, or open the table. */
function nextAction(step: NextStep, o: { canCreate: boolean; create: (rawId: string) => void; onActivity?: (tableId: string) => void; onOpen: (card: TableCard) => void; makeModel: (id: string) => void }): void {
    if (step.kind === 'model_from_raw' && o.canCreate) { o.create(step.card.id); return; }
    if (step.kind === 'make_model') { o.makeModel(step.card.id); return; }
    const waits = step.kind === 'waiting' || step.kind === 'failed';
    if (waits && o.onActivity && step.card.kind !== 'app') { o.onActivity(step.card.id); return; }
    o.onOpen(step.card);
}

/** Opens Activity (on a table when one is given): the owner's alone. */
const activityOpener = (owner: boolean, setScreen: (s: Screen) => void): ((tableId: string | null) => void) | undefined => (owner ? (tableId) => setScreen({ kind: 'activity', tableId }) : undefined);

/** A door that only the owner gets: undefined for anyone else. */
const ownersOnly = (owner: boolean, open: (() => void) | undefined): (() => void) | undefined => (owner ? open : undefined);

/** True for a key press meant for a field, or one with a modifier: the tab's own keys leave it alone. */
function typing(e: KeyboardEvent): boolean {
    const el = e.target as HTMLElement | null;
    return e.ctrlKey || e.metaKey || e.altKey || !!el?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"]');
}

/** F folds the sources and loaded data in or out; L shows the list. Only while the cards show. */
function useCardKeys(on: boolean, toggleFlow: () => void, showList: () => void) {
    useEffect(() => {
        if (!on) return undefined;
        const onKey = (e: KeyboardEvent) => {
            if (typing(e)) return;
            const key = e.key.toLowerCase();
            if (key === 'f') { e.preventDefault(); toggleFlow(); }
            if (key === 'l') { e.preventDefault(); showList(); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [on, toggleFlow, showList]);
}

export default function TablesTab({ appId, disabled = false, warehouseOn, onOpenDesigner, onAreaChange, onOpenAccess, initial = null, api = modelTablesApi, runsApi = warehouseApi, activityApi = defaultActivityApi }: TablesTabProps) {
    const { t } = useTranslation();
    const mayOwn = useMayDo('sources');
    const owner = mayOwn && warehouseOn;
    // Access and privacy does not need the warehouse on: an app of its own tables has roles and personal data too.
    const accessDoor = ownersOnly(mayOwn, onOpenAccess);
    const [screen, setScreen] = useState<Screen>(() => (initial === 'sources' ? { kind: 'sources', adding: null } : initial === 'list' ? { kind: 'list' } : { kind: 'cards' }));
    const [flow, setFlow] = useState(false);
    const read = useTablesMap(api, runsApi, appId, owner);
    useEffect(() => { onAreaChange?.(areaOf(screen)); }, [onAreaChange, screen]);
    const toggleFlow = useCallback(() => setFlow((on) => !on), []);
    const showList = useCallback(() => setScreen({ kind: 'list' }), []);
    useCardKeys(screen.kind === 'cards' && owner, toggleFlow, showList);
    const back = () => setScreen({ kind: 'cards' });
    const backButton = <Button size="sm" variant="ghost" onClick={back}>{t('studio_table.map.back', '‹ Tables')}</Button>;
    const toActivity = activityOpener(owner, setScreen);
    const openSource = (id: string) => { focusSource(id); setScreen({ kind: 'sources', adding: null }); };

    if (screen.kind === 'model' && read.models && appId) {
        const table = read.models.tables.find((x) => x.id === screen.id);
        if (table) return <ModelTablePanel key={table.id} api={api} runsApi={runsApi} appId={appId} view={read.models} table={table} disabled={disabled} onClose={back} onOpenActivity={toActivity} startMaking={screen.making === true} onOpenAccess={accessDoor} />;
    }
    if (screen.kind === 'activity') {
        return <ActivityScreen key={String(screen.tableId)} read={read} appId={appId} tableId={screen.tableId} disabled={disabled} back={backButton} api={activityApi} modelsApi={api}
            onModel={(id) => setScreen({ kind: 'model', id })} onSource={openSource} />;
    }
    if (screen.kind === 'sources') return <div className="flex flex-col gap-3 p-4">{backButton}<SourcesTab appId={appId} disabled={disabled} api={runsApi} startAdding={screen.adding} /></div>;
    if (screen.kind === 'list') return <ListScreen appId={appId} disabled={disabled} api={api} runsApi={runsApi} back={backButton} />;
    const open = (card: TableCard) => openCard(card, { setScreen, onOpenDesigner, openSource });
    const addData = (kind: SourceKind | null) => (owner ? setScreen({ kind: 'sources', adding: kind ?? 'rest' }) : onOpenDesigner(null));
    return (
        <Cards read={read} owner={owner} flow={flow} appId={appId} api={api} disabled={disabled} t={t}
            onToggleFlow={toggleFlow} onList={showList} onOpen={open} onAddData={addData} onDesigner={() => onOpenDesigner(null)}
            onMade={(id) => setScreen({ kind: 'model', id })} onActivity={toActivity} onMakeModel={(id) => setScreen({ kind: 'model', id, making: true })} onAccess={accessDoor} />
    );
}

interface ActivityScreenProps {
    read: ReturnType<typeof useTablesMap>; appId: string | undefined; tableId: string | null; disabled: boolean; back: ReactNode; api: ActivityApi; modelsApi: ModelTablesApi;
    onModel: (id: string) => void; onSource: (id: string) => void;
}

/** Activity in place of the cards; a table it names opens where it lives: a model table on its screen, a source or its loaded data with the sources. */
function ActivityScreen({ read, appId, tableId, disabled, back, api, modelsApi, onModel, onSource }: ActivityScreenProps) {
    const openId = (id: string) => {
        if (read.models?.tables.some((x) => x.id === id)) { onModel(id); return; }
        const c = read.map?.cards.find((x) => x.id === id);
        onSource(c?.kind === 'raw' && c.sourceId ? c.sourceId : id);
    };
    const tables = (read.map?.cards ?? []).filter((c) => c.kind !== 'app').map((c) => ({ id: c.id, name: c.name }));
    return <ActivityView appId={appId ?? ''} tables={tables} initialTableId={tableId} disabled={disabled} back={back} onOpen={openId} api={api} modelsApi={modelsApi} />;
}

/** As list: the model tables as rows (a row opens its screen, which then fills the area), then what loads and reads what. */
function ListScreen({ appId, disabled, api, runsApi, back }: { appId: string | undefined; disabled: boolean; api: ModelTablesApi; runsApi: WarehouseApi; back: ReactNode }) {
    const [tableOpen, setTableOpen] = useState(false);
    return (
        <div className="flex flex-col gap-1 p-4" data-testid="tables-list">
            {tableOpen ? null : back}
            <ModelTablesSection appId={appId} disabled={disabled} api={api} runsApi={runsApi} onScreenChange={setTableOpen} />
            {tableOpen ? null : <DataMapList appId={appId} api={api} />}
        </div>
    );
}

interface CardsProps {
    read: ReturnType<typeof useTablesMap>; owner: boolean; flow: boolean; appId: string | undefined; api: ModelTablesApi; disabled: boolean; t: T;
    onToggleFlow: () => void; onList: () => void; onOpen: (card: TableCard) => void; onAddData: (kind: SourceKind | null) => void; onDesigner: () => void; onMade: (id: string) => void;
    /** Opens Activity, on a table when one is given (the owner's). */
    onActivity?: (tableId: string | null) => void;
    onMakeModel: (id: string) => void;
    /** Opens Access and privacy (the owner's). */
    onAccess?: () => void;
}

function Cards({ read, owner, flow, appId, api, disabled, t, onToggleFlow, onList, onOpen, onAddData, onDesigner, onMade, onActivity, onMakeModel, onAccess }: CardsProps) {
    // The raw table a new model table starts from: undefined while the drawer is closed.
    const [creating, setCreating] = useState<string | null | undefined>(undefined);
    const [hideNext, setHideNext] = useState(false);
    if (read.error) return <p className="p-4 text-xs text-[var(--text-secondary)]" role="alert">{refusalText(read.error, t)}</p>;
    if (!read.map) return <p className={`p-4 ${MUTED}`}>{t('studio_table.map.loading', 'Loading the tables…')}</p>;
    const shown = visibleMap(read.map, flow);
    const next = hideNext ? null : nextStepOf(read.map);
    const canCreate = owner && !!read.models?.rawTables.length;
    // Something that waits is decided in Activity, on that table; the other steps open where they are done.
    const nextDo = (step: NextStep) => nextAction(step, { canCreate, create: setCreating, onActivity, onOpen, makeModel: onMakeModel });
    return (
        <section className="flex min-h-0 flex-col gap-3 p-4" data-testid="tables-tab" aria-label={t('studio_table.map.aria', 'Tables of this app')}>
            <Toolbar owner={owner} flow={flow} canCreate={canCreate} disabled={disabled} waiting={needsYou(read.map)} t={t} onToggleFlow={onToggleFlow} onList={onList} onAddData={() => onAddData(null)} onCreate={() => setCreating(null)} onDesigner={onDesigner} onActivity={onActivity} onAccess={onAccess} keyMap={<KeyMapStart appId={appId} tables={keyMapTables(read, owner)} disabled={disabled} t={t} onMade={onMade} />} />
            {next ? <NextLine step={next} t={t} onDismiss={() => setHideNext(true)} onDo={() => nextDo(next)} /> : null}
            {!read.map.cards.length ? <EmptyStart owner={owner} t={t} onAddData={onAddData} /> : null}
            {read.map.cards.length && !shown.cards.length ? <p className={MUTED}>{t('studio_table.map.folded', 'So far there are only sources and loaded data. Press F to show them, or make a model table from the loaded data.')}</p> : null}
            {shown.cards.length ? <TablesCanvas map={shown} onOpen={onOpen} onActivity={onActivity} /> : null}
            {creating !== undefined && read.models && appId ? <CreateModelTable api={api} appId={appId} view={read.models} initialFrom={creating} t={t} onClose={() => setCreating(undefined)} onMade={(id) => { setCreating(undefined); onMade(id); }} /> : null}
        </section>
    );
}

/** The tables the owner can put into one table of things: loaded data and model tables. */
function keyMapTables(read: ReturnType<typeof useTablesMap>, owner: boolean) {
    return owner && read.models ? [...read.models.rawTables, ...read.models.tables] : [];
}

/** The button that opens one table from several sources, and the panel: only with two tables or more. */
function KeyMapStart({ appId, tables, disabled, t, onMade }: { appId: string | undefined; tables: KeyMapTable[]; disabled: boolean; t: T; onMade: (id: string) => void }) {
    const [open, setOpen] = useState(false);
    if (!appId || tables.length < 2) return null;
    return (
        <>
            <Button size="sm" disabled={disabled} onClick={() => setOpen(true)}>{t('studio_model.km.title', 'One table from several sources')}</Button>
            {open ? <KeyMapPanel appId={appId} tables={tables} disabled={disabled} onClose={() => setOpen(false)} onMade={(id) => { setOpen(false); onMade(id); }} /> : null}
        </>
    );
}

interface ToolbarProps {
    owner: boolean; flow: boolean; canCreate: boolean; disabled: boolean; waiting: number; t: T; keyMap: ReactNode;
    onToggleFlow: () => void; onList: () => void; onAddData: () => void; onCreate: () => void; onDesigner: () => void; onActivity?: (tableId: null) => void; onAccess?: () => void;
}

function Kbd({ children }: { children: ReactNode }) {
    return <kbd className="rounded border px-1 text-[10px] border-[var(--border-default)] text-[var(--text-secondary)]">{children}</kbd>;
}

function Toolbar({ owner, flow, canCreate, disabled, waiting, t, onToggleFlow, onList, onAddData, onCreate, onDesigner, onActivity, onAccess, keyMap }: ToolbarProps) {
    return (
        <div className="flex flex-wrap items-center gap-2">
            <p className={`${MUTED} mr-auto`}>{t('studio_table.map.intro', 'Every table of this app, with a line between tables that are linked. Click a table to open it.')}</p>
            {owner ? <Button size="sm" variant="primary" disabled={disabled} onClick={onAddData}>{t('studio_table.map.add_data', 'Add data')}</Button> : null}
            {canCreate ? <Button size="sm" disabled={disabled} onClick={onCreate}>{t('studio_warehouse.models.add', 'New model table')}</Button> : null}
            {keyMap}
            <Button size="sm" onClick={onDesigner}>{t('app_studio.views.open_table_designer', 'Open the table designer')}</Button>
            {owner ? (
                <>
                    <Button size="sm" variant="ghost" aria-pressed={flow} onClick={onToggleFlow} title={t('studio_table.map.flow_hint', 'Press F to show or fold away the sources and the loaded data.')}>
                        <span className="inline-flex items-center gap-1.5">{flow ? '☑' : '☐'} {t('studio_table.map.flow', 'Sources and loaded data')} <Kbd>F</Kbd></span>
                    </Button>
                    <Button size="sm" variant="ghost" onClick={onList}>
                        <span className="inline-flex items-center gap-1.5">{t('studio_table.map.as_list', 'As list')} <Kbd>L</Kbd></span>
                    </Button>
                    {onActivity ? (
                        <Button size="sm" variant="ghost" onClick={() => onActivity(null)} data-testid="open-activity">
                            {waiting ? t('studio_activity.needs_you', 'Needs you {count}', { count: waiting }) : t('studio_activity.open', 'Activity')}
                        </Button>
                    ) : null}
                </>
            ) : null}
            {onAccess ? <Button size="sm" variant="ghost" onClick={onAccess} data-testid="open-access">{t('studio_privacy.door.open', 'Access and privacy')}</Button> : null}
        </div>
    );
}

function nextText(step: NextStep, t: T): [string, string] {
    const name = { name: step.card.name };
    if (step.kind === 'waiting') return [t('studio_table.map.next.waiting', '{name} is waiting for you.', name), t('studio_table.map.next.open', 'Open')];
    if (step.kind === 'failed') return [t('studio_table.map.next.failed', '{name} could not be refreshed.', name), t('studio_table.map.next.open', 'Open')];
    if (step.kind === 'make_model') return [t('studio_model.next', '{name} repeats the same things on many rows.', name), t('studio_model.open', 'Make this a model')];
    if (step.kind === 'model_from_raw') return [t('studio_table.map.next.model_from_raw', '{name} is loaded, but no model table is made from it yet.', name), t('studio_table.map.next.model_from_raw_do', 'Make a model table from this')];
    return [t('studio_table.map.next.link', '{name} is not linked to another table yet.', name), t('studio_table.map.next.open', 'Open')];
}

function NextLine({ step, t, onDo, onDismiss }: { step: NextStep; t: T; onDo: () => void; onDismiss: () => void }) {
    const [text, action] = nextText(step, t);
    return (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 border-[var(--border-default)]" data-testid="next-step" role="status">
            <span className="text-xs font-medium text-[var(--text-secondary)]">{t('studio_table.map.next.title', 'Next step')}</span>
            <span className="min-w-0 flex-1 text-sm text-[var(--text-primary)]">{text}</span>
            <Button size="sm" onClick={onDo}>{action}</Button>
            <Button size="sm" variant="ghost" aria-label={t('studio_table.map.next.dismiss_aria', 'Close the next step')} onClick={onDismiss}>{t('studio_table.map.next.dismiss', 'Close')}</Button>
        </div>
    );
}

function EmptyStart({ owner, t, onAddData }: { owner: boolean; t: T; onAddData: (kind: SourceKind | null) => void }) {
    const askAi = useEditorChrome()?.askAi;
    const starts: Array<{ id: string; title: string; note: string; run: () => void }> = [
        { id: 'upload', title: t('studio_table.map.empty.upload', 'Upload a file'), note: t('studio_table.map.empty.upload_note', 'A spreadsheet or a CSV file becomes a table.'), run: () => onAddData(owner ? 'file' : null) },
        { id: 'connect', title: t('studio_table.map.empty.connect', 'Connect a source'), note: t('studio_table.map.empty.connect_note', 'A web address, an integration or a database that loads rows.'), run: () => onAddData(null) },
        ...(askAi ? [{ id: 'example', title: t('studio_table.map.empty.example', 'Start from an example'), note: t('studio_table.map.empty.example_note', 'The assistant drafts example tables with a few rows; you send the request.'), run: () => askAi(t('studio_table.map.empty.example_prompt', 'Make a few example tables for this app, linked where they belong, with some example rows in each.')) }] : []),
    ];
    return (
        <section className="flex flex-col gap-3" data-testid="tables-empty" aria-label={t('studio_table.map.empty.title', 'This app has no tables yet')}>
            <div>
                <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('studio_table.map.empty.title', 'This app has no tables yet')}</h3>
                <p className={MUTED}>{t('studio_table.map.empty.intro', 'Start in one of three ways.')}</p>
            </div>
            <ul className="grid gap-2 sm:grid-cols-3">
                {starts.map((s) => (
                    <li key={s.id}>
                        <button type="button" data-start={s.id} onClick={s.run} className="flex h-full w-full flex-col gap-1 rounded-lg border p-3 text-left border-[var(--border-default)] hover:border-[var(--accent-primary)]">
                            <span className="text-sm font-medium text-[var(--text-primary)]">{s.title}</span>
                            <span className={MUTED}>{s.note}</span>
                        </button>
                    </li>
                ))}
            </ul>
        </section>
    );
}

