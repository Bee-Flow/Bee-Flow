import {
    ReactFlow, ReactFlowProvider, Background, Controls, Handle, MarkerType, Position,
    useReactFlow,
    type Node,
} from '@xyflow/react';
import { AlertTriangle, Database, LayoutGrid, Link2, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import '@xyflow/react/dist/style.css';

import useTranslation, { TranslateParams } from '@/hooks/useTranslation';

import { applyCanvasChanges, type CanvasState } from './canvasState';
import {
    addRelation, fillersOfRelation, layoutTables, LAYOUT,
    relationsOf, removeRelation, renameRelation, retargetRelation,
    type RelationEdge,
} from './relationOps';
import type { NodeChange } from '@xyflow/system';
import type { Connector } from '../bi/connectors/connectorModel';
import { isWarehouseTable, type ModelField, type ModelTable } from './tablesManagerModel';
import RelationshipPicker from './RelationshipPicker';
import { fieldTypeWord } from './fieldTypeWords';
import { useFieldRemoval } from './useFieldRemoval';

/**
 * App Studio — how the tables hang together, as a map you can edit.
 *
 * A relation is a `relation` field on the table that holds it, and the server
 * turns it into a real FOREIGN KEY. Before this the only way to see or make one
 * was to open a table, add a field, set its type and pick a target — which tells
 * you nothing about the shape of the model as a whole, and is exactly the wrong
 * gesture for "these two belong together".
 *
 * ── DIRECTION ───────────────────────────────────────────────────────
 * An unlabelled arrow between two tables is read both ways, so the rule is fixed
 * and stated in the panel: the table holding the column is the MANY side, and the
 * arrow points at the ONE it belongs to. Dragging follows the same story —
 * from the top of the child, to the bottom of the parent above it.
 *
 * ── WHAT IS NOT PERSISTED ───────────────────────────────────────────
 * Node positions. The data model has nowhere to keep x/y, so the layout is
 * derived from the relations themselves every time (relationOps.layoutTables) and
 * dragging is a within-session convenience. Saying so beats inventing a storage
 * location the server would have to validate and migrate.
 *
 * Everything else goes through the same `onChange(tables)` the field designer
 * uses, so it dirty-tracks and saves with one Save changes. Removing a link
 * whose field was saved takes its values with it, so it asks first, the way the
 * designer asks (useFieldRemoval, against `savedTables`).
 */

const NODE_TYPE = 'studioTable';

interface TableNodeData {
    table: ModelTable;
    fillerName: string | null;
    selected: boolean;
    onOpen: (id: string) => void;
}

function TableNode({ data }: { data: TableNodeData }) {
    const { t } = useTranslation();
    const { table, fillerName, selected, onOpen } = data;
    const columns = (table.fields || []).filter((f: ModelField) => f.type !== 'relation');
    return (
        <div
            className="studio-relation-node rounded-lg border text-left"
            data-selected={selected}
            style={{ width: LAYOUT.NODE_W }}
        >
            <Handle type="source" position={Position.Top} isConnectable={!isWarehouseTable(table)} />
            <button
                type="button"
                onClick={() => onOpen(table.id)}
                className="w-full px-3 py-2 text-left"
                title={t('studio_apps_tables.rel.open_in_designer', 'Open this table in the designer')}
            >
                <span className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
                    <Database className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
                    <span className="truncate">{table.name || table.key}</span>
                </span>
                <span className="mt-0.5 block truncate text-[11px] text-[var(--text-tertiary)]">
                    {table.key} · {(table.fields || []).length === 1
                        ? t('studio_apps_tables.rel.column_count_one', '{n} column', { n: 1 })
                        : t('studio_apps_tables.rel.column_count_many', '{n} columns', { n: (table.fields || []).length })}
                </span>
            </button>
            <div className="border-t px-3 py-1.5 border-[var(--border-default)]">
                {columns.slice(0, 4).map((f) => (
                    <p key={f.id} className="flex items-center gap-1 text-xs text-[var(--text-secondary)]">
                        <span className="min-w-0 flex-1 truncate" title={f.key}>{f.name || f.key}</span>
                        <span>{fieldTypeWord(t, f.type || 'text')}</span>
                        {f.unique ? <span className="text-[var(--text-tertiary)]"> {t('studio_apps_tables.rel.unique_suffix', '· unique')}</span> : null}
                    </p>
                ))}
                {columns.length > 4 ? (
                    <p className="text-[11px] text-[var(--text-tertiary)]">{t('studio_apps_tables.rel.more_columns', '+{n} more', { n: columns.length - 4 })}</p>
                ) : null}
            </div>
            {fillerName ? (
                <p className="truncate border-t px-3 py-1 text-[11px] border-[var(--border-default)] text-[var(--text-tertiary)]">
                    {t('studio_apps_tables.rel.filled_by', 'filled by “{name}”', { name: fillerName })}
                </p>
            ) : null}
            <Handle type="target" position={Position.Bottom} isConnectable={table.layer !== 'raw'} />
        </div>
    );
}

const nodeTypes = { [NODE_TYPE]: TableNode };
// A few cards are not blown up to fill the whole canvas.
const FIT_VIEW = { padding: 0.12, maxZoom: 1.15 };

interface CanvasProps {
    tables: ModelTable[];
    connectors?: Connector[];
    onChange: (nextTables: ModelTable[]) => void;
    onOpenTable: (id: string) => void;
    disabled?: boolean;
    /** The tables as the server has them: a link whose field is there holds values. */
    savedTables?: ModelTable[];
    /** Where removed values go and until when, when the app is live. */
    kept?: string;
}

/** The field types of a table as the server has it, by field id. */
function savedTypesOf(savedTables: ModelTable[] | undefined, tableId: string): Map<string | undefined, string> {
    const saved = (savedTables || []).find((tbl) => tbl.id === tableId);
    return new Map((saved?.fields || []).map((f: ModelField) => [f.id, f.type || 'text']));
}

interface OnConnectArgs {
    source: string;
    target: string;
}

/**
 * Card positions and measured sizes. Positions are derived; dragging only
 * overrides them for this session. Sizes are what React Flow measured: handed
 * back on every rebuild of the nodes, or React Flow treats the cards as
 * unmeasured and hides them (and draws no edges).
 */
function useCanvasLayout(tables: ModelTable[]) {
    const [canvas, setCanvas] = useState<CanvasState>(() => ({ positions: layoutTables(tables), sizes: {} }));
    const { fitView } = useReactFlow();
    const [fitRequest, setFitRequest] = useState(0);
    useEffect(() => {
        if (!fitRequest) return undefined;
        // After React Flow has adopted the new positions, not before.
        const frame = requestAnimationFrame(() => { void fitView(FIT_VIEW); });
        return () => cancelAnimationFrame(frame);
    }, [fitRequest, fitView]);

    // A table added or removed elsewhere (the designer, a connector proposal) has
    // no position yet — re-derive rather than leaving it stacked at the origin.
    // Only when the SET of tables changes — not on every field edit, which
    // would yank a dragged node back.
    const tableIds = useMemo(() => (tables || []).map((t) => t.id).join(','), [tables]);
    const [laidOutIds, setLaidOutIds] = useState(tableIds);
    if (laidOutIds !== tableIds) {
        setLaidOutIds(tableIds);
        setCanvas((prev) => {
            const fresh = layoutTables(tables);
            for (const id of Object.keys(fresh)) if (prev.positions[id]) fresh[id] = prev.positions[id];
            return { positions: fresh, sizes: prev.sizes };
        });
    }

    const onNodesChange = useCallback((changes: NodeChange<Node>[]) => {
        setCanvas((prev) => applyCanvasChanges(prev, changes));
    }, []);

    const rearrange = () => {
        setCanvas((prev) => ({ positions: layoutTables(tables), sizes: prev.sizes }));
        setFitRequest((n) => n + 1);
    };
    return { positions: canvas.positions, sizes: canvas.sizes, onNodesChange, rearrange };
}

function Canvas({ tables, connectors, onChange, onOpenTable, disabled, savedTables, kept }: CanvasProps) {
    const { t: tr } = useTranslation();
    const removal = useFieldRemoval(kept);
    const relations = useMemo(() => relationsOf(tables), [tables]);
    const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const { positions, sizes, onNodesChange, rearrange } = useCanvasLayout(tables);

    const fillerByTable = useMemo(() => {
        const m = new Map<string, string>();
        for (const c of connectors || []) {
            if (!c?.sync) continue;
            const name = c.name || tr('studio_apps_tables.rel.a_connector', 'a connector');
            if (c.sync.tableId) m.set(c.sync.tableId, name);
            for (const child of c.sync.children || []) if (child?.tableId) m.set(child.tableId, name);
        }
        return m;
    }, [connectors, tr]);

    const nodes = useMemo(() => (tables || []).map((t) => ({
        id: t.id,
        type: NODE_TYPE,
        position: positions[t.id] || { x: 0, y: 0 },
        measured: sizes[t.id],
        data: {
            table: t,
            fillerName: fillerByTable.get(t.id) || null,
            selected: selectedEdgeId ? selectedEdgeId.startsWith(`${t.id}:`) : false,
            onOpen: onOpenTable,
        },
    })), [tables, positions, sizes, fillerByTable, selectedEdgeId, onOpenTable]);

    const edges = useMemo(() => relations.filter((r): r is RelationEdge & { toTableId: string } => !r.dangling).map((r) => ({
        id: r.id,
        source: r.fromTableId,
        target: r.toTableId,
        type: 'smoothstep',
        label: r.fieldKey,
        selected: r.id === selectedEdgeId,
        markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--studio-blue)' },
        labelBgStyle: { fill: 'var(--studio-surface)' },
        style: { stroke: r.id === selectedEdgeId ? 'var(--studio-teal)' : 'var(--studio-blue)', strokeWidth: r.id === selectedEdgeId ? 3 : 1.6 },
        labelStyle: { fill: 'var(--ui-text)', fontSize: 12 },
    })), [relations, selectedEdgeId]);

    const onConnect = useCallback(({ source, target }: OnConnectArgs) => {
        setError(null);
        if (disabled || !source || !target) return;
        if (source === target) {
            setError(tr('studio_apps_tables.rel.self_link', 'A table cannot be linked to itself here — add the field in the designer if you really need that.'));
            return;
        }
        if (isWarehouseTable(tables.find((t) => t.id === source)) || tables.some((t) => t.id === target && t.layer === 'raw')) {
            setError(tr('studio_workspace.link_layer', 'Use Transform to link model tables by key. A raw table must be transformed first.'));
            return;
        }
        const res = addRelation(tables, { fromTableId: source, toTableId: target }, tr);
        if (res.error) { setError(res.error); return; }
        onChange(res.tables);
        const created = relationsOf(res.tables).find((link) => link.fromTableId === source && link.toTableId === target);
        setSelectedEdgeId(created?.id ?? null);
    }, [tables, onChange, disabled, tr]);

    const selected = relations.find((r) => r.id === selectedEdgeId) || null;
    const from = selected ? (tables || []).find((t) => t.id === selected.fromTableId) : null;
    const to = selected ? (tables || []).find((t) => t.id === selected.toTableId) : null;

    const dangling = relations.filter((r) => r.dangling);

    const deleteSelected = () => {
        if (!selected) return;
        const fillers = fillersOfRelation(connectors, selected.fromTableId, selected.fieldKey);
        if (fillers.length) {
            setError(tr('studio_apps_tables.rel.filled_by_connector', '“{name}” fills this link on every refresh. Stop it filling that table first.', { name: fillers[0].name || tr('studio_apps_tables.rel.a_connector_cap', 'A connector') }));
            return;
        }
        const next = removeRelation(tables, { tableId: selected.fromTableId, fieldId: selected.fieldId });
        const fieldsOf = (list: ModelTable[]) => list.find((tbl) => tbl.id === selected.fromTableId)?.fields || [];
        removal.apply(fieldsOf(tables), fieldsOf(next), savedTypesOf(savedTables, selected.fromTableId), () => {
            onChange(next);
            setSelectedEdgeId(null);
            setError(null);
        });
    };

    if (!(tables || []).length) {
        return (
            <p className="py-10 text-center text-sm text-[var(--text-tertiary)]">
                {tr('studio_apps_tables.rel.no_tables', 'No tables yet. Add one on the Tables tab, then come back to link them up.')}
            </p>
        );
    }

    return (
        <div className="studio-relations">
            <div className="studio-relation-canvas relative flex-1 rounded-lg border [border-color:var(--border-default)]">
                <ReactFlow
                    nodes={nodes}
                    edges={edges}
                    nodeTypes={nodeTypes}
                    onNodesChange={onNodesChange}
                    onConnect={onConnect}
                    onEdgeClick={(_, edge) => setSelectedEdgeId(edge.id)}
                    onPaneClick={() => setSelectedEdgeId(null)}
                    nodesConnectable={!disabled}
                    elementsSelectable
                    fitView
                    fitViewOptions={FIT_VIEW}
                    proOptions={{ hideAttribution: true }}
                >
                    <Background gap={16} />
                    <Controls showInteractive={false} />
                </ReactFlow>
                <button
                    type="button"
                    onClick={rearrange}
                    className="absolute right-2 top-2 z-10 inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs [border-color:var(--border-default)] [background:var(--bg-secondary)] [color:var(--text-secondary)]!"
                >
                    <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" /> {tr('studio_apps_tables.rel.rearrange', 'Re-arrange')}
                </button>
            </div>

            <aside className="studio-relation-sidebar">
                <RelationshipPicker tables={tables} links={relations} selected={selected?.id} onSelect={(id) => { setError(null); setSelectedEdgeId(id); }}
                    onAdd={onConnect} disabled={disabled} />
                {isWarehouseTable(from) ? (
                    <p className="text-sm">{tr('studio_workspace.link_layer', 'Use Transform to link model tables by key. A raw table must be transformed first.')}</p>
                ) : <CanvasSection selected={selected} from={from} to={to} tr={tr} disabled={disabled} onChange={onChange} tables={tables} deleteSelected={deleteSelected} dangling={dangling} error={error} />}
            </aside>
            {removal.confirmDialog}
        </div>
    );
}

function CanvasSection({ selected, from, to, tr, disabled, onChange, tables, deleteSelected, dangling, error }: { selected: RelationEdge | null; from: ModelTable | null | undefined; to: ModelTable | null | undefined; tr: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; disabled: boolean | undefined; onChange: (nextTables: ModelTable[]) => void; tables: ModelTable[]; deleteSelected: () => void; dangling: RelationEdge[]; error: string | null; }) {
    return <div className="min-w-0 flex flex-col gap-2">
        {selected && from && to ? (
            <div className="rounded-lg border p-3 flex flex-col gap-2 border-[var(--border-default)] bg-[var(--bg-secondary)]">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]">
                    <Link2 className="h-3.5 w-3.5 text-[var(--accent-primary)]" aria-hidden="true" />
                    {tr('studio_apps_tables.rel.the_link', 'The link')}
                </p>
                <p className="text-xs text-[var(--text-primary)]">
                    {tr('studio_apps_tables.rel.each_belongs_a', 'Each')} <strong>{from.name || from.key}</strong> {tr('studio_apps_tables.rel.each_belongs_b', 'belongs to one')}{' '}
                    <strong>{to.name || to.key}</strong>.
                </p>
                <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">{tr('studio_apps_tables.rel.column_name', 'Column name')}</span>
                    <input
                        className="w-full rounded-md border px-2 py-1.5 text-sm [border-color:var(--border-default)] [background:var(--bg-tertiary)] [color:var(--text-primary)]!"
                        value={selected.fieldName}
                        disabled={disabled}
                        aria-label={tr('studio_apps_tables.rel.column_name', 'Column name')}
                        onChange={(e) => onChange(renameRelation(tables, {
                            tableId: selected.fromTableId, fieldId: selected.fieldId, name: e.target.value,
                        }))} />
                    <span className="text-[11px] text-[var(--text-tertiary)]">
                        {tr('studio_apps_tables.rel.stored_in', 'Stored in')} <code>{from.key}.{selected.fieldKey}</code>. {tr('studio_apps_tables.rel.rename_note', 'Renaming the column key is a migration — that stays on the Tables tab.')}
                    </span>
                </label>
                <label className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">{tr('studio_apps_tables.rel.points_at', 'Points at')}</span>
                    <select
                        className="w-full rounded-md border px-2 py-1.5 text-sm [border-color:var(--border-default)] [background:var(--bg-tertiary)] [color:var(--text-primary)]!"
                        value={selected.toTableId || ''}
                        disabled={disabled}
                        aria-label={tr('studio_apps_tables.rel.related_table', 'Related table')}
                        onChange={(e) => onChange(retargetRelation(tables, {
                            tableId: selected.fromTableId, fieldId: selected.fieldId, toTableId: e.target.value,
                        }))}
                    >
                        {(tables || []).filter((t) => t.id !== selected.fromTableId && t.layer !== 'raw').map((t) => (
                            <option key={t.id} value={t.id}>{t.name || t.key}</option>
                        ))}
                    </select>
                </label>
                <button
                    type="button"
                    onClick={deleteSelected}
                    disabled={disabled}
                    className="inline-flex items-center gap-1.5 self-start text-xs text-[var(--error)]"
                >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> {tr('studio_apps_tables.rel.remove_link', 'Remove this link')}
                </button>
            </div>
        ) : (
            <div className="rounded-lg border p-3 border-[var(--border-default)] bg-[var(--bg-secondary)]">
                <p className="text-xs font-semibold text-[var(--text-secondary)]">{tr('studio_apps_tables.rel.link_two', 'Link two tables')}</p>
                <p className="mt-1 text-xs text-[var(--text-tertiary)]">
                    {tr('studio_workspace.link_drag', 'You can also drag from the top of the child table to the bottom of its parent.')}
                </p>
                <p className="mt-2 text-xs text-[var(--text-tertiary)]">
                    {tr('studio_apps_tables.rel.click_help', 'Click a line to rename, repoint or remove it. Connectors with follow-up steps draw their own links and keep them filled.')}
                </p>
                <p className="mt-2 text-[11px] text-[var(--text-tertiary)]">
                    {tr('studio_apps_tables.rel.layout_note', 'Where the cards sit is not saved — the layout is worked out from the links each time.')}
                </p>
            </div>
        )}

        {dangling.length ? (
            <p className="flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-xs [border-color:rgba(217,119,6,0.4)] [background:rgba(217,119,6,0.1)] [color:#d97706]!">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                    {dangling.length === 1
                        ? tr('studio_apps_tables.rel.dangling_one', '{n} relation column points at a table that no longer exists ({keys}). Fix them on the Tables tab — the model will not save until you do.', { n: dangling.length, keys: dangling.map((r) => r.fieldKey).join(', ') })
                        : tr('studio_apps_tables.rel.dangling_many', '{n} relation columns point at a table that no longer exists ({keys}). Fix them on the Tables tab — the model will not save until you do.', { n: dangling.length, keys: dangling.map((r) => r.fieldKey).join(', ') })}
                </span>
            </p>
        ) : null}

        {error ? (
            <p role="alert" className="flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-xs [border-color:color-mix(in_srgb,var(--error)_40%,transparent)] [background:color-mix(in_srgb,var(--error)_10%,transparent)] [color:var(--error)]!">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{error}</span>
            </p>
        ) : null}
    </div>;
}

export default function RelationshipsTab(props: CanvasProps) {
    return (
        <ReactFlowProvider>
            <Canvas {...props} />
        </ReactFlowProvider>
    );
}
