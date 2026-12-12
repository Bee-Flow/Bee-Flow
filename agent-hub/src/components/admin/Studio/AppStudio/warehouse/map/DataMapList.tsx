/**
 * The Map tab of the Data view, as a list: every source and table of the app, by layer, with what it
 * reads, what reads it and the screens that show it (server: GET …/warehouse/graph, modelGraph.mts
 * dataGraph). A drawn map comes later; this list holds the same facts.
 */
import { useQuery } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import { modelTablesApi } from '@/api/studioWarehouseModels';
import type { DataGraph, ModelTablesApi } from '@/api/studioWarehouseModels';
import useTranslation from '@/hooks/useTranslation';
import { refusalText } from '../sourcesModel';

type T = ReturnType<typeof useTranslation>['t'];
type Node = DataGraph['nodes'][number];
const LAYERS: Node['kind'][] = ['source', 'raw', 'model', 'app'];
const MUTED = 'text-xs text-[var(--text-tertiary)]';

function layerTitle(kind: Node['kind'], t: T): string {
    if (kind === 'source') return t('studio_warehouse.map.sources', 'Sources');
    if (kind === 'raw') return t('studio_warehouse.map.raw', 'Raw data');
    if (kind === 'model') return t('studio_warehouse.map.models', 'Model tables');
    return t('studio_warehouse.map.app', 'App tables');
}

/** The lines under one node: where it is loaded from or into, what it reads, what reads it, the screens on it. */
function nodeLines(graph: DataGraph, node: Node, t: T): string[] {
    const name = (id: string) => graph.nodes.find((n) => n.id === id)?.name ?? id;
    const names = (kind: 'loads' | 'reads', dir: 'in' | 'out') => graph.edges
        .filter((e) => e.kind === kind && (dir === 'in' ? e.to === node.id : e.from === node.id))
        .map((e) => name(dir === 'in' ? e.from : e.to)).join(', ');
    const screens = graph.screens.filter((s) => s.tables.includes(node.id)).map((s) => s.name).join(', ');
    const lines: Array<[string, string, string]> = [
        ['studio_warehouse.map.loaded_from', 'Loaded from: {names}', names('loads', 'in')],
        ['studio_warehouse.map.loads_into', 'Loads into: {names}', names('loads', 'out')],
        ['studio_warehouse.map.reads', 'Reads: {names}', names('reads', 'in')],
        ['studio_warehouse.map.read_by', 'Read by: {names}', names('reads', 'out')],
        ['studio_warehouse.map.screens', 'On screens: {names}', screens],
    ];
    return lines.filter(([, , value]) => value).map(([key, english, value]) => t(key, english, { names: value }));
}

export default function DataMapList({ appId, api = modelTablesApi }: { appId: string | undefined; api?: ModelTablesApi }) {
    const { t } = useTranslation();
    const { client, attached } = useOptionalQueryClient();
    const q = useQuery({
        queryKey: ['studio-warehouse-graph', appId ?? ''],
        queryFn: () => api.graph(appId as string),
        enabled: attached && !!appId,
        staleTime: 5_000,
        retry: false,
    }, client);
    if (q.error) return <p className="p-4 text-xs text-[var(--text-secondary)]" role="alert">{refusalText(q.error, t)}</p>;
    if (!q.data) return <p className={`p-4 ${MUTED}`}>{t('studio_warehouse.map.loading', 'Loading the map of the data…')}</p>;
    const graph = q.data;
    return (
        <div className="flex flex-col gap-4 p-4" data-testid="data-map">
            <p className={MUTED}>{t('studio_warehouse.map.intro', 'Where the data of this app comes from and where it goes: each source, table and model table, what it reads and which screens show it.')}</p>
            {LAYERS.map((kind) => {
                const nodes = graph.nodes.filter((n) => n.kind === kind);
                if (!nodes.length) return null;
                return (
                    <section key={kind} aria-label={layerTitle(kind, t)} className="flex flex-col gap-2">
                        <h3 className="text-xs font-medium uppercase tracking-wide text-[var(--text-secondary)]">{layerTitle(kind, t)}</h3>
                        <ul className="flex flex-col gap-2">
                            {nodes.map((n) => (
                                <li key={n.id} className="flex flex-col gap-0.5 border-t pt-2 border-[var(--border-default)]" data-node-kind={n.kind}>
                                    <span className="text-sm text-[var(--text-primary)]">{n.name}</span>
                                    {nodeLines(graph, n, t).map((line) => <span key={line} className={MUTED}>{line}</span>)}
                                </li>
                            ))}
                        </ul>
                    </section>
                );
            })}
        </div>
    );
}
