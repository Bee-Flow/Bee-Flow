import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/api/typedRequest';
import type { MeasureModel } from './measuresModel';

/**
 * The app's data model for the measures view and the picker (GET /schema, read-only). Keyed
 * under the schema's own key, so an AI turn that invalidates ['studio-app-schema', appId]
 * (chat/builderPaneModel.ts) refreshes it as well. A 404 (no data model yet) reads as none.
 * The server's `hiddenMeasures` (per role, the measures it cannot see) rides along on the model.
 */
/** The query key of an app's data model as the measures read it. */
export const measureModelKey = (appId: string | null | undefined) => ['studio-app-schema', appId, 'measures'] as const;

export default function useMeasureModel(appId: string | null | undefined) {
    return useQuery<MeasureModel | null>({
        queryKey: measureModelKey(appId),
        queryFn: async () => {
            const res = await apiFetch('GET /api/studio-apps/{id}/schema', { params: { id: String(appId) } });
            if (res.status === 404) return null;
            if (!res.ok) throw new Error(`The data model could not be read (${res.status}).`);
            const body = await res.json() as { model?: unknown; hiddenMeasures?: unknown };
            if (!body || !body.model || typeof body.model !== 'object') return null;
            const hidden = body.hiddenMeasures && typeof body.hiddenMeasures === 'object' ? { hiddenMeasures: body.hiddenMeasures as Record<string, string[]> } : {};
            return { ...(body.model as MeasureModel), ...hidden };
        },
        enabled: !!appId,
        staleTime: 30_000,
        retry: false,
    });
}
