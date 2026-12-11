/**
 * The owner data model behind the table designer: loaded when the modal
 * opens, edited as a draft, saved through PUT /:id/schema (which triggers the
 * server's table migration). Connectors and the directory switch ride on the
 * same model, so one save persists them all.
 */
import { useCallback, useContext, useEffect, useState } from 'react';
import { blockedConversions } from './fieldConversions';
import type { ConversionEntry } from './fieldConversions';
import { migrationFailureMessage } from './migrationFailureMessage';
import type { MigrationFailure } from './migrationFailureMessage';
import type { GoLiveSaveRefusal } from './MigrationPreviewDialog';
import { emptyModel, newTableId, uniqueTableKey, withProposedTables } from './tablesManagerModel';
import type { DataModel, ModelConnector, ModelTable } from './tablesManagerModel';
import type { TranslateFn } from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { connectorBlocks } from './connectorSaveCheck';
import { checkCodeModel, type CodeDiagnostic } from '../code/appCodeApi';
import { studioAppsApi } from '../studioAppsApi';
import { errorStatus, messageOf } from '@/utils/caughtError';
import { mailboxesWithoutTable, withImportTable, withMailboxTables, withoutPendingImports } from './mailboxSave';
import { useEngineMove } from './useEngineMove';
import { useTableDelete } from './useTableDelete';
import type { EngineMove } from './useEngineMove';
import type { AppDefinition } from '../inspector/appDefinition';
import type { EditorChrome } from '../chat/builderPaneModel';
import { readEditableModel, wholeOrObjects } from '../collab/modelObjects';
import { keptSelection, savedMessage, useSavedSnapshot } from './savedSnapshot';
import type { SaveBase } from '../collab/modelObjects';
import type { BuildRole } from '../collab/collabApi';
import { BuildRightsContext } from '../collab/buildRights';

/** 'tables' | 'rows' | 'connectors' | 'relations' | 'people' */
export type ManagerTab = 'tables' | 'rows' | 'connectors' | 'relations' | 'people';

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
    /** The check of the live app refused the save (409/422 golive.*): its lines. */
    code?: string;
    goLive?: GoLiveSaveRefusal['goLive'] | null;
    /** Nothing was sent: the type errors this save would give the app's code. */
    codeErrors?: CodeDiagnostic[];
    /** The data moved to the new database with this save (useEngineMove). */
    moved?: boolean;
    /** The restore points the save made: removed fields and tables, values a type change cleared. */
    restorePoints?: unknown[];
    /** A refused move: the fields it could not carry. */
    problems?: unknown;
    /** Saved object by object: the model as stored, with what others saved meanwhile. */
    savedModel?: DataModel;
    /** The save rewrote the app definition (what it refers to changed): its new version, and it as stored. */
    definitionVersion?: number;
    definition?: AppDefinition;
    report?: {
        recomputed?: Array<{ rows?: number | null }>;
        converted?: Array<{ rows?: number | null }>;
        /** A moving save: the values it stored as empty (useEngineMove). */
        emptied?: { values?: number; relations?: number };
    } | null;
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
    } else if (res.error) toast.error(res.error); // another refusal (a table busy, a change that is not additive)
}

/** The refused conversions, with examples from a dry run when it answers. */
async function refusedConversions(appId: string, sent: DataModel, conversions: ConversionEntry[] | undefined): Promise<ConversionEntry[]> {
    // The dry run only adds examples; without it the refusal's counts stand.
    const preview = await studioAppsApi.previewSchema(appId, sent).catch(() => null);
    const previewed = blockedConversions(preview?.report?.converted);
    return previewed.length ? previewed : blockedConversions(conversions);
}

/** The type errors a save of `sent` would give the app's code; null when none, or when the check could not run. */
async function codeErrorsOf(appId: string, sent: DataModel): Promise<CodeDiagnostic[] | null> {
    const check = await checkCodeModel(appId, sent).catch(() => null);
    return check && check.changed && !check.ok ? check.diagnostics : null;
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

type RemovedNameReason = { kind: string; name: string; reason: string };
/** What a save call may say; `acceptCodeErrors` stays in the browser, the rest goes to the server. */
type SaveOptions = { onUnconvertible?: 'refuse' | 'clear'; acceptCodeErrors?: boolean; goLiveAcks?: string[]; removedNameReasons?: RemovedNameReason[] };
type Refusals = { conversions: ConversionEntry[] | null; goLive: GoLiveSaveRefusal | null; codeErrors: CodeDiagnostic[] | null };
const NO_REFUSALS: Refusals = { conversions: null, goLive: null, codeErrors: null };

function reasonsOf(value: unknown): RemovedNameReason[] {
    if (!Array.isArray(value)) return [];
    return value.filter((r): r is RemovedNameReason => !!r && typeof r === 'object'
        && typeof r.kind === 'string' && typeof r.name === 'string' && typeof r.reason === 'string');
}

/** The flags of a save call: `opts` may be a click event when save is an onClick handler, so read them. */
function saveOptionsOf(opts: unknown): SaveOptions {
    const o = (opts && typeof opts === 'object' ? opts : {}) as { onUnconvertible?: unknown; acceptCodeErrors?: unknown; goLiveAcks?: unknown; removedNameReasons?: unknown };
    const reasons = reasonsOf(o.removedNameReasons);
    return {
        ...(o.onUnconvertible === 'clear' ? { onUnconvertible: 'clear' as const } : {}),
        ...(o.acceptCodeErrors === true ? { acceptCodeErrors: true } : {}),
        ...(Array.isArray(o.goLiveAcks) ? { goLiveAcks: o.goLiveAcks.filter((k): k is string => typeof k === 'string') } : {}),
        ...(reasons.length ? { removedNameReasons: reasons } : {}),
    };
}

/**
 * A refusal the dialogs answer (errors the save would give the app's code, the check of the live
 * app, or values that cannot convert); null for a toast. The check's refusal keeps the model it
 * judged: a second person is asked about exactly that save.
 */
async function refusalsOf(res: SaveResult, appId: string, sent: DataModel): Promise<Refusals | null> {
    if (res.codeErrors) return { ...NO_REFUSALS, codeErrors: res.codeErrors };
    if (res.goLive) return { ...NO_REFUSALS, goLive: { code: res.code ?? '', sentence: res.error ?? '', goLive: res.goLive, model: sent } };
    if (res.conversionRefused) return { ...NO_REFUSALS, conversions: await refusedConversions(appId, sent, res.conversions) };
    return null;
}

/**
 * The refusal of the last save; `count` numbers them, so the dialog of each one starts without
 * answers. A save refused for more than one reason asks more than once, and a later answer must
 * not undo an earlier one: `flagsFor` adds what this call says to what was already accepted for
 * the pending save. Closing a dialog, or a save that goes through, forgets the acceptance.
 */
function useRefusals() {
    const [refusals, setRefusals] = useState<Refusals & { count: number }>({ ...NO_REFUSALS, count: 0 });
    const [accepted, setAccepted] = useState<SaveOptions>({});
    const clearRefusals = useCallback(() => {
        setRefusals((prev) => ({ ...NO_REFUSALS, count: prev.count }));
        setAccepted({});
    }, []);
    const flagsFor = (opts: unknown): SaveOptions => {
        const flags = { ...accepted, ...saveOptionsOf(opts) };
        setAccepted(flags);
        return flags;
    };
    return { refusals, setRefusals, clearRefusals, flagsFor };
}

/** The editor's definition handles a data model save uses (EditorChromeContext); absent outside the editor. */
export type DefinitionHandles = Pick<EditorChrome, 'flush' | 'adoptServerDefinition'> | null | undefined;

/**
 * A save that rewrote the definition answers it: the editor adopts it as saved, and the adopted
 * definition is returned (what a change made right after the save starts from). The editor saved
 * its own edits first (save() flushes), so only an edit made during the request is still unsaved;
 * that one stays (null is returned), and its save meets the newer version.
 */
function adoptRewrittenDefinition(res: SaveResult, editor: DefinitionHandles): AppDefinition | null {
    if (typeof res.definitionVersion !== 'number' || !res.definition) return null;
    return editor?.adoptServerDefinition?.(res.definition, res.definitionVersion) ? res.definition : null;
}

/** A model save's outcome; `definition` is the one the editor adopted from it, when it did. */
export interface ModelSaveOutcome { ok: boolean; definition?: AppDefinition }

/**
 * PUT the model, unless it would break the app's code and the owner has not said "Save anyway":
 * then the answer carries the type errors and nothing is sent. The editor's pending definition
 * edits land first: a save that rewrites the definition then rewrites the latest one, and the
 * editor can adopt the result.
 */
async function sendModel(appId: string, sent: DataModel, base: SaveBase, flags: SaveOptions, editor: DefinitionHandles): Promise<SaveResult> {
    const { acceptCodeErrors, ...options } = flags;
    const codeErrors = acceptCodeErrors === true ? null : await codeErrorsOf(appId, sent);
    if (codeErrors) return { ok: false, codeErrors };
    await editor?.flush?.();
    // A builder's save, or one that met a newer model: object by object (collab/modelObjects.ts), with the same answers.
    return wholeOrObjects(() => studioAppsApi.saveSchema(appId, sent, base.modelVersion || undefined, options), appId, base, sent, options) as Promise<SaveResult>;
}

/** The model a save stored: what the object-by-object save merged (shown from now on), else the draft. */
function savedObjectsOr(res: SaveResult, kept: DataModel, setModel: (m: DataModel) => void): DataModel {
    if (res.savedModel) setModel(res.savedModel);
    return res.savedModel ?? kept;
}

/**
 * The version of the model as loaded or last saved, and who saves it: 'builder' when it was read as
 * one of the app's builders, or when the editor knows the person is one (its rights). A builder's
 * saves go object by object at once, never first to the owner's whole-model route (owner_only).
 */
function useLoadedAs() {
    const [loaded, setLoadedAs] = useState<{ version: number; role: BuildRole | null }>({ version: 0, role: null });
    const editorRole = useContext(BuildRightsContext)?.buildRole;
    const buildRole: BuildRole | null = loaded.role ?? (editorRole === 'builder' ? 'builder' : null);
    return { modelVersion: loaded.version, buildRole, setLoadedAs };
}

export function useDataModel(appId: string | null | undefined, open: boolean, t: TranslateFn, refetchSaved: () => unknown, editor: DefinitionHandles = null) {
    const [model, setModel] = useState<DataModel | null>(null);
    const { modelVersion, buildRole, setLoadedAs } = useLoadedAs();
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    // The model exactly as the server last accepted it, and whether the app is live (useSavedSnapshot).
    const { savedSnapshot, setSavedSnapshot, savedModelTables, liveRef, setLive } = useSavedSnapshot();
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
    const [activeTab, setActiveTab] = useState<ManagerTab>('tables');
    // What a save was refused for: errors it would give the app's code, the conversions (values the
    // new type cannot hold), or what the check of the live app said, until answered or dropped.
    const { refusals, setRefusals, clearRefusals, flagsFor } = useRefusals();
    const { loaded: engineLoaded, ...engineMove } = useEngineMove({ tables: model?.tables || [], setModel, setSelectedId, showTables: () => setActiveTab('tables'), t });

    // Load the editable owner model whenever the modal opens.
    const load = useCallback(async () => {
        if (!appId) { setModel(emptyModel()); return; }
        setLoading(true);
        try {
            const { res, loaded, version, role } = await readEditableModel(appId, () => studioAppsApi.getSchema(appId), emptyModel) as { res: unknown; loaded: DataModel; version: number; role: BuildRole | null };
            setModel(loaded);
            setLoadedAs({ version, role });
            setSavedSnapshot(JSON.stringify(loaded));
            // A reload after a step on the server (a field change, a restore) stays on the table it was on.
            setSelectedId((current) => keptSelection(current, loaded.tables));
            engineLoaded(res);
        } catch (err) {
            // A missing model (or endpoint) → start from a blank one; still usable.
            const blank = emptyModel();
            setModel(blank);
            setLoadedAs({ version: 0, role: null });
            setSavedSnapshot(JSON.stringify(blank));
            engineLoaded(null);
            const status = errorStatus(err);
            if (status && status !== 404) toast.error(messageOf(err, t('studio_apps_tables.manager.load_failed', 'Could not load the data model.')));
        } finally {
            setLoading(false);
        }
    }, [appId, t, engineLoaded, setSavedSnapshot, setLoadedAs]);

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

    const { askDelete, deleteTable } = useTableDelete({ model, tables, selectedId, setSelectedId, patchModel, confirmDeleteId, setConfirmDeleteId, setActiveTab, t });

    const saveModel = async (opts: SaveOptions = {}): Promise<ModelSaveOutcome> => {
        if (!appId || !model || connectorBlocks(model, t, () => setActiveTab('connectors'))) return { ok: false };
        setSaving(true);
        let [sent, kept] = [model, model];
        try {
            // `kept` is the draft as it now is (an added messages table, a file import still waiting for
            // its table); `sent` is what the server gets. The snapshot is of the draft, so a pending
            // import does not leave the model unsaved after a save that went through.
            kept = await prepareForSave(model, setModel);
            sent = withoutPendingImports(kept);
            const res = await sendModel(appId, sent, { modelVersion, loaded: savedSnapshot, t, role: buildRole }, flagsFor(opts), editor);
            if (res.ok) {
                const adopted = adoptRewrittenDefinition(res, editor);
                setLoadedAs((prev) => ({ ...prev, version: res.version ?? prev.version }));
                setSavedSnapshot(JSON.stringify(savedObjectsOr(res, kept, setModel)));
                clearRefusals();
                const said = engineMove.saved(res) ? null : savedMessage(res, t, liveRef.current);
                if (said) toast.success(said);
                refetchSaved();
                return adopted ? { ok: true, definition: adopted } : { ok: true };
            }
            const refused = await refusalsOf(res, appId, sent);
            if (refused) setRefusals((prev) => ({ ...refused, count: prev.count + 1 }));
            else reportRefusal(res, t, load, engineMove);
        } catch (err) {
            toast.error(messageOf(err, t('studio_apps_tables.manager.save_failed', 'Saving the data model failed.')));
        } finally {
            setSaving(false);
        }
        return { ok: false };
    };

    return {
        model, tables, loading, saving, dirty, selectedId, setSelectedId, confirmDeleteId, setConfirmDeleteId,
        activeTab, setActiveTab, patchModel, patchDirectory, savedModelTables, setLive, patchConnectors, createTableForConnector, createImportTable, addTable,
        renameSelected, askDelete, deleteTable, refusal: refusals.conversions, dismissRefusal: clearRefusals, engineMove,
        goLiveRefusal: refusals.goLive, goLiveRefusalKey: refusals.count,
        codeErrors: refusals.codeErrors, dismissCodeErrors: clearRefusals,
        saveModel,
        /** Loads the model again: after a step that changed it on the server (a restore, a field change). */
        reload: load,
        save: async (opts: SaveOptions = {}): Promise<boolean> => (await saveModel(opts)).ok,
    };
}

export type DataModelState = ReturnType<typeof useDataModel>;
