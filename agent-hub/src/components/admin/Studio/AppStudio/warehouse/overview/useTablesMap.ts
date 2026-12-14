// The reads behind the Tables tab: for the owner of an app whose warehouse is on, the data graph
// (under the model tables' key, so a change to a model table reads it again), the model tables and
// the sources; for everyone else the app's own tables. Idle without an app id or a QueryClientProvider.

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useOptionalQueryClient } from '@/api/queries/optionalQueryClient';
import type { WarehouseApi } from '@/api/studioWarehouse';
import type { ModelTablesApi, ModelTablesView } from '@/api/studioWarehouseModels';
import useAppTables from '../../bi/useAppTables';
import { useModelTables } from '../models/modelTableQueries';
import { useWarehouse } from '../warehouseQueries';
import { hasDraft } from '../query/recipeDraft';
import { mapFromAppTables, mapFromGraph, withDrafts } from './tablesMapModel';
import type { TablesMap } from './tablesMapModel';

export interface TablesMapRead {
    /** Null while it loads. */
    map: TablesMap | null;
    models: ModelTablesView | null;
    error: unknown;
    modelsError?: unknown;
}

function wantsFields(owner: boolean, nodes?: { kind: string }[]) {
    return !owner || nodes?.some((n) => n.kind === 'app');
}

export function useTablesMap(api: ModelTablesApi, runsApi: WarehouseApi, appId: string | undefined, owner: boolean): TablesMapRead {
    const { client, attached } = useOptionalQueryClient();
    const graph = useQuery({
        queryKey: ['studio-warehouse-models', appId ?? '', 'graph'],
        queryFn: () => api.graph(appId as string),
        enabled: attached && !!appId && owner,
        staleTime: 5_000,
        retry: false,
    }, client);
    const models = useModelTables(api, owner ? appId : undefined);
    const warehouse = useWarehouse(runsApi, owner ? appId : undefined);
    // The graph contains links and counts. Use the same viewer-readable field catalogue as the designer.
    const app = useAppTables(attached && wantsFields(owner, graph.data?.nodes) ? appId : null, client);
    const map = useMemo(() => {
        if (owner) return graph.data ? mapFromGraph(graph.data, models.data, warehouse.data, app.tables) : null;
        return app.isLoading ? null : mapFromAppTables(app.tables);
    }, [owner, graph.data, models.data, warehouse.data, app.isLoading, app.tables]);
    // A draft is kept in the tab (recipeDraft.ts), not in a query: read at every render, so a draft made on a
    // table's screen shows on its card as soon as the screen closes, and after a reload.
    const shown = map && owner && appId ? withDrafts(map, (id) => hasDraft(appId, id)) : map;
    return { map: shown, models: owner ? models.data ?? null : null, error: owner ? graph.error : app.error, modelsError: models.error };
}
