/**
 * The owner data model behind the table designer: loaded when the modal
 * opens, edited as a draft, saved through PUT /:id/schema (which triggers the
 * server's table migration). Connectors and the directory switch ride on the
 * same model, so one save persists them all.
 */
import { useCallback, useEffect, useState } from 'react';
import { blockedConversions } from './fieldConversions';
import type { ConversionEntry } from './fieldConversions';
import { migrationFailureMessage } from './migrationFailureMessage';
import type { MigrationFailure } from './migrationFailureMessage';
import { emptyModel, fillersOf, newTableId, uniqueTableKey, withProposedTables } from './tablesManagerModel';
import type { DataModel, ModelConnector, ModelTable } from './tablesManagerModel';
import type { TranslateFn } from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { connectorProblem as connectorProblemJs } from '../bi/ConnectorsManager';
import { studioAppsApi } from '../studioAppsApi';
import { errorStatus, messageOf } from '@/utils/caughtError';
import { mailboxesWithoutTable, withImportTable, withMailboxTables, withoutPendingImports } from './mailboxSave';
import { useEngineMove } from './useEngineMove';
import type { EngineMove } from './useEngineMove';

/** 'tables' | 'rows' | 'connectors' | 'relations' | 'people' */
export type ManagerTab = 'tables' | 'rows' | 'connectors' | 'relations' | 'people';

// ConnectorsManager.tsx is TypeScript now; the alias keeps the compiled text.
const connectorProblem = connectorProblemJs;

/**
 * The first connector that would fail the WHOLE save server-side (422), as
 * the sentence that says which one and what it needs — or null.
 */
function firstConnectorProblem(model: DataModel, t: TranslateFn): string | null {
    for (const c of model.connectors || []) {
        const problem = connectorProblem(c);
        if (problem) return t('studio_apps_tables.manager.connector_problem', '“{name}” {problem}.', { name: c.name || t('studio_apps_tables.manager.this_connector', 'This connector'), problem });
    }
    return null;
}

interface SaveResult {
    ok?: boolean;
    version?: number;
    conflict?: boolean;
    invalid?: boolean;
    errors?: Array<string | { message?: string }>;
    managed?: { message?: string } | null;
    error?: string;
    conversionRefused?: boolean;
    conversions?: ConversionEntry[];
    migrationFailed?: boolean;
    failure?: MigrationFailure | null;
    /** The data moved to the new database with this save (useEngineMove). */
    moved?: boolean;
    /** A refused move: the fields it could not carry. */
    problems?: unknown;
    report?: {
        recomputed?: Array<{ rows?: number | null }>;
        converted?: Array<{ rows?: number | null }>;
        /** A moving save: the values it stored as empty (useEngineMove). */
        emptied?: { values?: number; relations?: number };
    } | null;
}

/** "Data model saved", plus how many rows a recompute or conversion touched. */
function savedMessage(res: SaveResult, t: TranslateFn): string {
    const rows = [...(res.report?.recomputed || []), ...(res.report?.converted || [])].reduce((n, e) => n + (e.rows || 0), 0);
    return rows > 0
        ? t('studio_apps_tables.migration.saved_rows', 'Data model saved — {n} row values updated.', { n: rows })
        : t('studio_apps_tables.manager.saved', 'Data model saved.');
}

/** Reports a save the server refused, in the owner's words. */
function reportRefusal(res: SaveResult, t: TranslateFn, reload: () => void, engineMove: Pick<EngineMove, 'saved'>): void {
    if (res.migrationFailed) {
        // A refused move also says which fields are left (useEngineMove).
        engineMove.saved(res);
        toast.error(migrationFailureMessage(res.failure, t));
    } else if (res.conflict) {
        toast.error(t('studio_apps_tables.manager.conflict', 'The data model changed elsewhere — reloading the latest.'));
        reload();
    } else if (res.invalid) {
        const first = Array.isArray(res.errors) && res.errors.length ? res.errors[0] : null;
        toast.error((typeof first === 'string' ? first : first?.message) || t('studio_apps_tables.manager.invalid', 'The data model is invalid.'));
    } else if (res.managed) {
        // A Solution stage manages this app (409 managed_part).
        toast.error(res.error || res.managed.message || t('studio_apps_tables.manager.managed', 'This app is managed by a Solution stage.'));
    }
}

/** The refused conversions, with examples from a dry run when it answers. */
async function refusedConversions(appId: string, sent: DataModel, conversions: ConversionEntry[] | undefined): Promise<ConversionEntry[]> {
    // The dry run only adds examples; without it the refusal's counts stand.
    const preview = await studioAppsApi.previewSchema(appId, sent).catch(() => null);
    const previewed = blockedConversions(preview?.report?.converted);
    return previewed.length ? previewed : blockedConversions(conversions);
}

/**
 * The draft as it is saved: a mailbox connector without a messages table gets one (and the draft
 * keeps it, so the next save does not add another); mailboxSave.ts says why.
 */
async function prepareForSave(draft: DataModel, setModel: (m: DataModel) => void): Promise<DataModel> {
    if (!mailboxesWithoutTable(draft).length) return draft;
    const catalog = await studioAppsApi.getCatalog();
    const templates = catalog?.mailboxTables;
    if (!templates?.message) return draft;
    const { model: withTables } = withMailboxTables(draft, templates);
    setModel(withTables);
    return withTables;
}

export function useDataModel(appId: string | null | undefined, open: boolean, t: TranslateFn, refetchSaved: () => unknown) {
    const [model, setModel] = useState<DataModel | null>(null);
    const [modelVersion, setModelVersion] = useState(0);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    // The model exactly as the server last accepted it. Comparing against this
    // snapshot (rather than clearing a flag when a save returns) keeps edits
    // made WHILE that save was in flight marked as unsaved.
    const [savedSnapshot, setSavedSnapshot] = useState('');
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [activeTab, setActiveTab] = useState<ManagerTab>('tables');
    // The conversions a save was refused for (values the new type cannot hold).
    const [refusal, setRefusal] = useState<ConversionEntry[] | null>(null);
    const { loaded: engineLoaded, ...engineMove } = useEngineMove({ tables: model?.tables || [], setModel, setSelectedId, showTables: () => setActiveTab('tables'), t });

    // Load the editable owner model whenever the modal opens.
    const load = useCallback(async () => {
        if (!appId) { setModel(emptyModel()); return; }
        setLoading(true);
        try {
            const res = await studioAppsApi.getSchema(appId);
            const loaded: DataModel = (res && res.model && typeof res.model === 'object') ? res.model : emptyModel();
            if (!Array.isArray(loaded.tables)) loaded.tables = [];
            setModel(loaded);
            setModelVersion(res?.modelVersion || 0);
            setSavedSnapshot(JSON.stringify(loaded));
            setSelectedId(loaded.tables[0]?.id || null);
            engineLoaded(res);
        } catch (err) {
            // A missing model (or endpoint) → start from a blank one; still usable.
            const blank = emptyModel();
            setModel(blank);
            setModelVersion(0);
            setSavedSnapshot(JSON.stringify(blank));
            engineLoaded(null);
            const status = errorStatus(err);
            if (status && status !== 404) toast.error(messageOf(err, t('studio_apps_tables.manager.load_failed', 'Could not load the data model.')));
        } finally {
            setLoading(false);
        }
    }, [appId, t, engineLoaded]);

    useEffect(() => {
        if (open) load();
    }, [open, load]);

    const tables = model?.tables || [];
    const dirty = !!model && JSON.stringify(model) !== savedSnapshot;
    const patch = (fields: Partial<DataModel>) => setModel((m) => ({ ...(m || emptyModel()), ...fields }));
    const patchModel = (nextTables: ModelTable[]) => patch({ tables: nextTables });
    /**
     * Whether this app may read the organisation's member list.
     *
     * OFF unless the owner says otherwise, and stored on the model so it shows
     * up in the schema — an app that quietly grew a directory read would be a
     * privacy change nobody could see. Person pickers load nothing until this
     * is on, which is a much better thing to debug than an empty dropdown.
     */
    const patchDirectory = (orgMembers: boolean) => patch({ directory: { orgMembers } });
    // Connectors ride on the SAME model — the existing save() persists them
    // through PUT /:id/schema alongside the tables.
    const patchConnectors = (nextConnectors: ModelConnector[]) => patch({ connectors: nextConnectors });

    /**
     * A connector proposed one or more tables (from /inspect) and the owner
     * accepted them. Everything lands in ONE model update: a sync whose tableId
     * — or whose child tableId — doesn't resolve fails validation, so writing
     * them across several setState calls would leave a window where the model
     * can't be saved at all.
     *
     * A chain that expands proposes a related SET (messages + attachments joined
     * by a relation column), so this takes an array.
     */
    const createTableForConnector = (connectorId: string, newTables: ModelTable | ModelTable[], sync: ModelConnector['sync']) => {
        const list = Array.isArray(newTables) ? newTables : [newTables];
        if (!list.length) return;
        setModel((m) => withProposedTables(m || emptyModel(), connectorId, list, sync));
        setSelectedId(list[0].id);
        toast.success(list.length > 1
            ? t('studio_apps_tables.manager.added_many', '{n} linked tables added — save your changes to create them and start filling them.', { n: list.length })
            : t('studio_apps_tables.manager.added_one', 'Table added — save your changes to create it and start filling it.'));
    };

    /** A table made from a mail attachment, with the connector's file import pointing at it (mailboxSave.ts). */
    const createImportTable = (connectorId: string, table: ModelTable, columns: Record<string, string>) => {
        setModel((m) => withImportTable(m || emptyModel(), connectorId, table, columns));
        toast.success(t('studio_mail_import.table_added', 'Table “{name}” added and the files go into it. Save your changes to create it.', { name: table.name || table.key }));
    };

    const addTable = () => {
        const name = t('studio_apps_tables.manager.default_name', 'Table {n}', { n: tables.length + 1 });
        const created = { id: newTableId(), key: uniqueTableKey(name, tables), name, fields: [] };
        patchModel([...tables, created]);
        setSelectedId(created.id);
    };

    const renameSelected = (nextTable: ModelTable) => {
        patchModel(tables.map((tbl) => (tbl.id === nextTable.id ? nextTable : tbl)));
    };

    const deleteTable = () => {
        const id = confirmDeleteId;
        setConfirmDeleteId(null);
        if (!id) return;
        // A connector that fills this table would be left pointing at nothing,
        // which the model validator rejects — so say which connector, here,
        // instead of failing the whole save with a 422 after the fact.
        const fillers = fillersOf(model, id);
        if (fillers.length) {
            setActiveTab('connectors');
            toast.error(t('studio_apps_tables.manager.filled_by_connector', '“{name}” fills this table. Stop it filling the table first, then delete it.', { name: fillers[0].name || t('studio_apps_tables.manager.a_connector', 'A connector') }));
            return;
        }
        const next = tables.filter((tbl) => tbl.id !== id);
        patchModel(next);
        if (selectedId === id) setSelectedId(next[0]?.id || null);
    };

    const save = async (opts: { onUnconvertible?: 'refuse' | 'clear' } = {}): Promise<boolean> => {
        if (!appId || !model) return false;
        const problem = firstConnectorProblem(model, t);
        if (problem) {
            setActiveTab('connectors');
            toast.error(problem);
            return false;
        }
        setSaving(true);
        let sent = model;
        let kept = model;
        try {
            // `kept` is the draft as it now is (an added messages table, a file import still waiting for
            // its table); `sent` is what the server gets. The snapshot is of the draft, so a pending
            // import does not leave the model unsaved after a save that went through.
            kept = await prepareForSave(model, setModel);
            sent = withoutPendingImports(kept);
            // `opts` may be a click event when save is an onClick handler: read the one flag.
            const clear = !!opts && (opts as { onUnconvertible?: unknown }).onUnconvertible === 'clear';
            const res: SaveResult = await studioAppsApi.saveSchema(appId, sent, modelVersion || undefined, clear ? { onUnconvertible: 'clear' } : {});
            if (res.ok) {
                setModelVersion(res.version ?? modelVersion);
                setSavedSnapshot(JSON.stringify(kept));
                setRefusal(null);
                if (!engineMove.saved(res)) toast.success(savedMessage(res, t));
                refetchSaved();
                return true;
            }
            if (res.conversionRefused) setRefusal(await refusedConversions(appId, sent, res.conversions));
            else reportRefusal(res, t, load, engineMove);
        } catch (err) {
            toast.error(messageOf(err, t('studio_apps_tables.manager.save_failed', 'Saving the data model failed.')));
        } finally {
            setSaving(false);
        }
        return false;
    };

    return {
        model, tables, loading, saving, dirty, selectedId, setSelectedId, confirmDeleteId, setConfirmDeleteId,
        activeTab, setActiveTab, patchModel, patchDirectory, patchConnectors, createTableForConnector, createImportTable, addTable,
        renameSelected, deleteTable, save, refusal, dismissRefusal: () => setRefusal(null), engineMove,
    };
}

export type DataModelState = ReturnType<typeof useDataModel>;
