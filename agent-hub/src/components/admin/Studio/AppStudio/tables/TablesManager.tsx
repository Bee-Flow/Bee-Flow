import './tableWorkspace.css';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, Dispatch } from 'react';
import EmptyTablesDialog from './EmptyTablesDialog';
import EngineMoveNotice from './EngineMoveNotice';
import MigrationPreviewDialog, { CodeCheckDialog, GoLiveSaveDialog } from './MigrationPreviewDialog';
import type { EmptyTablesResult } from './recordsApi';
import RemovedTablesSection from './RemovedTablesSection';
import RowsTabJs from './RowsTab';
import TableDetail, { NoTableSelected } from './TableDetail';
import { useDeriveWiring } from './derive/useDeriveWiring';
import { ManagerFooter, ManagerTabBar, PeopleTab, Spinner, TableList } from './TablesManagerParts';
import { roleKeysOf } from './fieldAccess';
import { isWarehouseTable, tableSourceOf } from './tablesManagerModel';
import type { DataModelState, ManagerTab } from './useDataModel';
import type { ModelTable } from './tablesManagerModel';
import { fieldsUnsavedOf } from './savedSnapshot';
import { useDataModel } from './useDataModel';
import { HeldConnectorsNote, HeldTableNote, useSavedTables } from './useHeldTables';
import { changedInPlace, useFieldChangeWiring, useSafeRoute } from './useFieldChangeWiring';
import { deleteTableText } from './restorePointText';
import { askAboutSave } from './askSecondPerson';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import Modal from '@/components/shared/Modal';
import toast from '@/components/shared/Toast';
import ConnectorsManagerJs from '../bi/ConnectorsManager';
import type { HookAction } from '../bi/connectors/mailboxHook';
import type { AppAction, AppDefinition, AppNode } from '../inspector/appDefinition';
import type { AppEditorAction } from '../state/appEditorState';
import { useEditorChrome } from '../editor/EditorChromeContext';
import SourcesLink from '../warehouse/SourcesLink';
import { collectIds, findScreen, insertNode } from '../state/definitionOps';
import { buildFormForTable as buildFormJs, buildGridForTable as buildGridJs } from '../state/generators';

/**
 * App Studio — the visual data-table designer (a modal).
 *
 * Left: the app's tables (from the owner data model). Right: the selected
 * table's fields (TableDesigner) plus one-click generators that drop a bound
 * form or grid onto the current screen. Structural edits (add/rename/delete
 * table, edit fields) persist to the data model via PUT /:id/schema on Save
 * (useDataModel); a save triggers the server's table migration, so the "Make
 * a form/grid" generators are only offered for tables that already exist
 * server-side (surfaced through useAppTables).
 *
 * The Rows tab edits the table's actual records (RowsTab). It hangs off the
 * same "does this table exist server-side yet" fact: a table that has only ever
 * been drafted here has no storage behind it, so the tab is disabled — and says
 * so — until the model is saved.
 */

// The relationship canvas pulls in ReactFlow and its stylesheet, which nobody
// opening the field designer needs — and which is a lot of code to parse before
// the modal can paint. Loaded when the tab is actually opened.
const RelationshipsTab = lazy(() => import('./RelationshipsTab'));
const SplitColumnWizard = lazy(() => import('./derive/SplitColumnWizard'));
const SafeFieldChangeWizard = lazy(() => import('./SafeFieldChangeWizard'));

// Typed views of .js siblings whose branch-shaped returns would otherwise
// mistype what this module passes.
type Generated = { node: AppNode | null; actions?: Record<string, AppAction> };
const buildFormForTable = buildFormJs as unknown as (table: ModelTable, opts: { taken: unknown }) => Generated;
const buildGridForTable = buildGridJs as unknown as (table: ModelTable, opts: { taken: unknown }) => Generated;
const ConnectorsManager = ConnectorsManagerJs;
const RowsTab = RowsTabJs as unknown as ComponentType<{ appId: string; table: ModelTable; tables: ModelTable[]; fieldsUnsaved: boolean }>;

export type DesignerTarget = ManagerTab | 'new';

export interface TablesManagerProps {
    open: boolean;
    onClose?: () => void;
    appId: string;
    /** The app is published: a save of its data model is live at once. */
    isPublished?: boolean | null;
    /** The app's name: what the owner types to confirm "empty tables". */
    appName?: string;
    /** May this viewer delete all rows (owner/editor)? Defaults to yes: the data model itself is owner-only. */
    canEmpty?: boolean;
    definition: AppDefinition | null;
    screenId: string | null;
    onCommit?: (definition: AppDefinition) => void;
    dispatch?: Dispatch<AppEditorAction>;
    /** Opens the Sources subtab of the Data view: the Connectors tab links there. */
    onOpenSources?: () => void;
    onOpenModel?: (tableId: string) => void;
    /** The table selected when the designer opens (a card on the Tables tab was clicked). */
    focusTableId?: string | null;
    startAt?: DesignerTarget;
    onGenerated?: () => void;
}

interface GenerateInputs extends TablesManagerProps {
    t: TranslateFn;
    data: DataModelState;
    selected: ModelTable | null;
    savedById: Map<string, ModelTable>;
}

/**
 * Drop a generated form/grid onto the current screen (one history commit).
 * The modal closes afterwards, so any unsaved table edits are persisted FIRST
 * — and the form/grid is then built from what was actually saved. A save that
 * rewrote the app definition had the editor adopt it: the form/grid goes onto
 * that one, or committing it would put back what the save rewrote.
 */
async function generateOnScreen(kind: 'form' | 'grid', { t, data, selected, savedById, definition, screenId, onCommit, dispatch, onClose, onGenerated }: GenerateInputs) {
    if (!definition || !selected || selected.layer === 'raw' || (kind === 'form' && isWarehouseTable(selected))) return;
    const wasDirty = data.dirty;
    const saved = wasDirty ? await data.saveModel() : null;
    if (saved && !saved.ok) return;
    const base = saved?.definition || definition;
    const tableMeta = wasDirty ? selected : (savedById.get(selected.id) || selected);
    const taken = collectIds(base);
    const built = kind === 'form'
        ? buildFormForTable(tableMeta, { taken })
        : buildGridForTable(tableMeta, { taken });

    let def = base;
    if (built.actions) def = { ...def, actions: { ...(def.actions || {}), ...built.actions } };
    const screen = findScreen(def, screenId) || def.screens?.[0] || null;
    const sectionId = screen?.sections?.[0]?.id;
    if (!sectionId) { toast.error(t('studio_apps_tables.manager.no_section', 'Add a section to the screen first.')); return; }

    const res = insertNode(def, { parentId: sectionId, node: built.node });
    if (!res.nodeId) return;
    onCommit?.(res.def);
    dispatch?.({ type: 'select_node', nodeId: res.nodeId });
    dispatch?.({ type: 'set_recent_ids', ids: [res.nodeId] });
    toast.success(kind === 'form' ? t('studio_apps_tables.manager.form_added', 'Form added to the screen.') : t('studio_apps_tables.manager.grid_added', 'Grid added to the screen.'));
    onClose?.();
    onGenerated?.();
}

function emptiedMessage(t: TranslateFn, r: EmptyTablesResult): string {
    const rows = r.emptied.reduce((sum, e) => sum + (e.rows || 0), 0);
    return t('studio_apps_tables.empty.done', 'Tables emptied: {rows} rows and {files} files deleted, {connectors} connectors reset.', { rows, files: r.files, connectors: r.connectorsReset });
}

/** Opened from a card of the Tables tab: that table is selected first, and the model's load keeps a selection it finds. */
function useFocusTable(open: boolean, tableId: string | null | undefined, select: (id: string) => void) {
    useEffect(() => { if (open && tableId) select(tableId); }, [open, tableId, select]);
}

/** Enter a named tool only once per opening, after its table is available. */
function useDesignerTarget(props: TablesManagerProps, data: DataModelState, canShowRows: boolean) {
    const entered = useRef(false);
    useEffect(() => {
        if (!props.open) { entered.current = false; return; }
        if (!props.startAt || !data.model || data.loading || entered.current) return;
        if (props.startAt === 'rows' && !canShowRows) return;
        entered.current = true;
        if (props.startAt === 'new') data.addTable();
        else data.setActiveTab(props.startAt);
    }, [props.open, props.startAt, data, canShowRows]);
}

function useDesignerExit({ onClose }: TablesManagerProps, { dirty, saving }: DataModelState) {
    const [discard, setDiscard] = useState(false);
    const { t } = useTranslation();
    const close = () => {
        if (saving) return;
        if (dirty) setDiscard(true);
        else onClose?.();
    };
    const dialog = <ConfirmDialog open={discard} destructive
        title={t('studio_workspace.discard_title', 'Discard table changes?')}
        description={t('studio_workspace.discard_note', 'Your unsaved changes to tables and connectors will be lost.')}
        cancelLabel={t('studio_workspace.stay', 'Keep editing')} confirmLabel={t('studio_workspace.discard', 'Discard changes')}
        onCancel={() => setDiscard(false)} onConfirm={() => { setDiscard(false); onClose?.(); }} />;
    return { close, dialog };
}

function useTableIndex(tables: ModelTable[]) {
    return useMemo(() => {
        const savedById = new Map(tables.map((table) => [table.id, table]));
        const savedTableIds = [...savedById.keys()];
        return { savedById, savedTableIds, savedIds: new Set(savedTableIds) };
    }, [tables]);
}

// Sending no IDs means every table. Name exactly the eligible ones in a mixed model.
function emptyableIds(tables: ModelTable[], saved: Set<string>) {
    const ids = tables.filter((t) => saved.has(t.id) && !isWarehouseTable(t) && !tableSourceOf(t)).map((t) => t.id);
    return ids.length === saved.size ? null : ids;
}

function useSelectedTable({ tables, selectedId }: DataModelState, savedById: Map<string, ModelTable>) {
    const selected = tables.find((tbl) => tbl.id === selectedId) || null;
    // Which of the two kinds is the selected table? Memoised because
    // tableSourceOf returns a NEW object: without this the effect below runs
    // again on every render.
    const selectedSource = useMemo(() => (selected ? tableSourceOf(selected) : null), [selected]);

    // Rows live in the table the SERVER has; a draft table has none yet, and a
    // draft field is not a column until the model is saved.
    const selectedSaved = selected ? (savedById.get(selected.id) || null) : null;
    const canShowRows = !!selectedSaved && !selectedSource && !isWarehouseTable(selected);
    return { selected, selectedSaved, selectedSource, canShowRows };
}

export default function TablesManager(props: TablesManagerProps) {
    const { open, appId, appName = '', canEmpty = true } = props;
    const { t } = useTranslation();
    // null = dialog closed; { ids: null } = every table.
    const [emptyTarget, setEmptyTarget] = useState<{ ids: string[] | null } | null>(null);
    // Bumped after rows were deleted so an open Rows tab reloads.
    const [rowsEpoch, setRowsEpoch] = useState(0);
    const { savedTables, refetchSaved, held, afterSave } = useSavedTables(appId);
    // Inside the editor, a model save first saves the definition and adopts one the server rewrote.
    const data = useDataModel(appId, open, t, afterSave, useEditorChrome());
    const { model, tables, loading, saving, dirty, selectedId, setSelectedId, activeTab, setActiveTab, engineMove } = data;
    useFocusTable(open, props.focusTableId, setSelectedId);
    // Derived fields: the split wizard, and the save that notes which tables' rules changed.
    const derive = useDeriveWiring(data, appId);
    const { save } = derive;
    // The safe change of a field the live version reads, and the app's go-live policy it depends on.
    const change = useFieldChangeWiring(appId, data, refetchSaved, props.isPublished);
    // An app whose data is not on the new database yet moves when its data model is saved, changed or not.
    const canSave = dirty || engineMove.state.moveOnSave;

    const { savedById, savedTableIds, savedIds } = useTableIndex(savedTables);
    const roleKeys = useMemo(() => roleKeysOf(model?.roles), [model]);
    const { selected, selectedSaved, selectedSource, canShowRows } = useSelectedTable(data, savedById);
    useDesignerTarget(props, data, canShowRows);
    const exit = useDesignerExit(props, data);
    // Where values a save takes away go and until when, and the safe route from the designer.
    const { kept, changeSafely, saveLive, confirmDialog } = useSafeRoute(appId, data, change, savedTables, () => save());

    // Deleting (or never having saved) the table behind the Rows tab leaves it
    // pointing at nothing — fall back to the designer rather than a blank pane.
    // A LINKED table has no rows to edit here either: they live in the Studio
    // datatable. Showing an empty rows view would claim the table is empty,
    // and that is something else than "not visible here".
    useEffect(() => {
        if (activeTab === 'rows' && !canShowRows) setActiveTab('tables');
    }, [activeTab, canShowRows, setActiveTab]);

    const deletingTable = tables.find((tbl) => tbl.id === data.confirmDeleteId) || null;
    const generate = (kind: 'form' | 'grid') => generateOnScreen(kind, { ...props, t, data, selected, savedById });

    const designer = activeTab === 'rows' && canShowRows && selectedSaved ? (
        <RowsTab key={`${selectedSaved.id}:${rowsEpoch}`} appId={appId} table={selectedSaved} tables={savedTables}
            // Compared with the model as the server last accepted it, in the draft's own shape: the table
            // list of the rows endpoint carries other members, and differed from the draft even unchanged.
            fieldsUnsaved={fieldsUnsavedOf(selected, data.savedModelTables)} />
    ) : selected ? (
        <>{held.ids.has(selected.id) ? <HeldTableNote /> : null}
        <TableDetail table={selected} tables={tables} savedTable={savedById.get(selected.id) || null} onChange={data.renameSelected} roles={roleKeys}
            isSaved={savedIds.has(selected.id)} source={selectedSource} onGenerate={generate} onSave={() => void saveLive()} saving={saving} dirty={dirty}
            onOpenSources={props.onOpenSources} onOpenModel={props.onOpenModel}
            focusField={engineMove.focus}
            live={change.live ? { kept, onChangeSafely: (fieldId, toType) => changeSafely(selected.id, fieldId, toType) } : null}
            changing={change.running}
            derive={{ appId, onSplit: () => derive.openSplit({ tableId: selected.id }), offerBackfill: derive.offersBackfill(selected.id) }}
            fieldChanges={{
                appId, onChangeSafely: () => change.open(selected.id, null), onModelChanged: change.reloaded,
                // Without a route (`off`): a saved field changed in place is live at once, and the panel says so.
                inPlaceNotice: change.policy === 'off' && changedInPlace(selected, selectedSaved),
            }} />
        </>
    ) : <NoTableSelected onAdd={data.addTable} />;

    return (
        <Modal
            open={open}
            onClose={exit.close}
            title={t('studio_apps_tables.manager.title', 'Tables')}
            headerActions={dirty ? <span className="studio-table-unsaved" role="status">{t('studio_workspace.unsaved', 'Unsaved changes')}</span> : null}
            description={t('studio_apps_tables.manager.description', 'Design the data behind your app, then drop a form or grid onto the current screen.')}
            size="full"
            // One height, whatever is inside: a centred dialog sized by its content opened small around the
            // loading spinner, then jumped up when the tables arrived and again with every table picked.
            className="studio-table-editor h-[90vh] max-h-[90dvh]"
            data-testid="tables-manager"
            footer={<ManagerFooter saving={saving} dirty={canSave} onClose={exit.close} onSave={() => void saveLive()} />}
        >
            {loading || !model ? <Spinner label={t('studio_apps_tables.manager.loading', 'Loading tables…')} /> : (
              <>
                <EngineMoveNotice state={engineMove.state} tables={tables} disabled={saving}
                    onEdit={engineMove.openField} onKeepValues={engineMove.keepValues} />
                <ManagerTabBar activeTab={activeTab} onTab={setActiveTab} selected={selected} selectedSaved={selectedSaved} selectedSource={selectedSource} />

                {activeTab === 'people' ? (
                    <PeopleTab orgMembers={model?.directory?.orgMembers === true} onChange={data.patchDirectory} disabled={saving} />
                ) : activeTab === 'relations' ? (
                    <Suspense fallback={<Spinner label={t('studio_apps_tables.manager.loading_map', 'Loading the map…')} />}>
                        <RelationshipsTab
                            tables={tables}
                            connectors={model.connectors}
                            onChange={data.patchModel}
                            onOpenTable={(id: string) => { setSelectedId(id); setActiveTab('tables'); }}
                            disabled={saving}
                            savedTables={savedTables}
                            kept={change.live ? kept : undefined}
                        />
                    </Suspense>
                ) : activeTab === 'connectors' ? (
                  <>
                    {!dirty && props.onOpenSources ? <SourcesLink onOpen={props.onOpenSources} /> : null}
                    <HeldConnectorsNote connectors={model.connectors} held={held.connectorIds} />
                    <ConnectorsManager
                        connectors={model.connectors}
                        onChange={data.patchConnectors}
                        disabled={saving}
                        appId={appId}
                        tables={tables}
                        actions={props.definition?.actions as Record<string, HookAction> | undefined}
                        onCreateTable={data.createTableForConnector}
                        onCreateImportTable={data.createImportTable}
                        onSplitColumn={(request) => derive.openSplit(request)}
                        // /inspect, /sync and "Test it" all read the LAST SAVED
                        // model. Rather than going grey until the draft is clean,
                        // the read-only ones save first (see bi/saveGate.js) —
                        // hence onSave alongside `saved`.
                        saved={!dirty}
                        onSave={save}
                        onOpenSources={props.onOpenSources}
                    />
                  </>
                ) : (
                <>
                <div className="studio-table-split flex gap-4 min-h-[22rem]">
                    <TableList tables={tables} selectedId={selectedId} savedIds={savedIds} onSelect={setSelectedId}
                        // With unsaved changes only the sentence: opening Sources closes the designer and would drop them.
                        onDelete={(id: string) => data.askDelete(id, dirty ? undefined : props.onOpenSources)} onAdd={data.addTable} heldIds={held.ids}
                        onEmpty={canEmpty ? (id) => setEmptyTarget({ ids: [id] }) : undefined}
                        onEmptyAll={canEmpty ? () => setEmptyTarget({ ids: emptyableIds(tables, savedIds) }) : undefined} />
                    {/* Designer + generators, or the selected table's rows */}
                    <div className="min-w-0 flex-1">{designer}</div>
                </div>
                <RemovedTablesSection appId={appId} dirty={dirty} onModelChanged={change.reloaded} savedTableIds={savedTableIds} />
                </>
                )}
              </>
            )}

            {canEmpty ? (
                <EmptyTablesDialog
                    open={!!emptyTarget}
                    appId={appId}
                    appName={appName}
                    tables={savedTables || []}
                    tableIds={emptyTarget?.ids ?? null}
                    onClose={() => setEmptyTarget(null)}
                    onDone={(result) => {
                        setEmptyTarget(null);
                        setRowsEpoch((n) => n + 1);
                        void refetchSaved();
                        toast.success(emptiedMessage(t, result));
                    }}
                />
            ) : null}

            {derive.split ? (
                <Suspense fallback={null}>
                    <SplitColumnWizard key={derive.splitKey} appId={appId} tables={tables} request={derive.split}
                        isSaved={savedIds.has(derive.split.tableId)} onApply={data.patchModel} onClose={derive.closeSplit} />
                </Suspense>
            ) : null}

            {change.target ? (
                <Suspense fallback={null}>
                    <SafeFieldChangeWizard appId={appId} table={change.target.table} fieldId={change.target.fieldId} toType={change.target.toType} policy={change.policy} dirty={dirty}
                        onInPlace={change.inPlace} onStarted={change.reloaded} onClose={change.close} />
                </Suspense>
            ) : null}

            <MigrationPreviewDialog
                conversions={data.refusal}
                saving={saving}
                policy={change.policy}
                tables={tables}
                live={change.live === true}
                kept={kept}
                onChangeSafely={(entry) => { data.dismissRefusal(); if (entry.tableId && entry.fieldId) changeSafely(entry.tableId, entry.fieldId, entry.to); }}
                onCancel={data.dismissRefusal}
                onClearAndSave={() => void save({ onUnconvertible: 'clear' })}
            />
            <GoLiveSaveDialog
                key={data.goLiveRefusalKey}
                refusal={data.goLiveRefusal}
                kept={kept}
                saving={saving}
                onCancel={data.dismissRefusal}
                onSave={(answers) => void save(answers)}
                onAskSecondPerson={appId ? (keys) => void askAboutSave(appId, keys, data.goLiveRefusal?.model, t) : undefined}
                onChangeSafely={(route) => { data.dismissRefusal(); change.open(route.tableId || '', route.fieldId || null); }}
            />
            <CodeCheckDialog
                errors={data.codeErrors}
                saving={saving}
                onCancel={data.dismissCodeErrors}
                onSaveAnyway={() => void save({ acceptCodeErrors: true })}
            />

            <ConfirmDialog
                open={!!data.confirmDeleteId}
                title={t('studio_apps_tables.manager.delete_title', 'Delete “{name}”?', { name: deletingTable?.name || t('studio_apps_tables.manager.this_table', 'this table') })}
                // A saved table goes into a restore point with its rows; a linked one keeps its rows where they are; a draft table has nothing to keep.
                description={deleteTableText(t, { saved: !!deletingTable && savedIds.has(deletingTable.id), linked: !!tableSourceOf(deletingTable) }, kept)}
                confirmLabel={t('studio_apps_tables.manager.delete_confirm', 'Delete table')}
                cancelLabel={t('common.cancel', 'Cancel')}
                destructive
                onConfirm={data.deleteTable}
                onCancel={() => data.setConfirmDeleteId(null)}
            />
            {confirmDialog}
            {exit.dialog}
        </Modal>
    );
}
