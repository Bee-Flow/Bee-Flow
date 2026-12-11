// The tables of the data model with a builder's change that waits for the owner (collab/WaitingChanges):
// the designer marks them, so a builder who reopens a table sees why their change is not in it yet,
// and the owner sees which table has something to decide. The Connectors tab says the same of a
// connection with a waiting change. The same list as the waiting changes.

import { useQuery } from '@tanstack/react-query';
import { Clock } from 'lucide-react';
import { useMemo } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { useMayDo } from '../collab/buildRights';
import { collabApi } from '../collab/collabApi';
import type { PendingChange } from '../collab/collabApi';
import { PENDING_KEY, WAITING_POLL_MS } from '../collab/useWaitingCount';
import useAppTables from '../bi/useAppTables';
import type { ModelTable } from './tablesManagerModel';

/** A table's own object and its recipe, and a connection (server: appStudio/dataModelParts.mts). */
const TABLE_PARTS = ['model:table:', 'model:recipe:'];
const CONNECTOR_PARTS = ['model:connector:'];

/** The ids of the objects of these kinds that a waiting change of the data model is about. */
function heldIds(changes: readonly PendingChange[] | undefined, parts: readonly string[]): Set<string> {
    const ids = new Set<string>();
    for (const c of changes ?? []) {
        if (c.status !== 'pending' || c.target !== 'data_model') continue;
        const prefix = parts.find((p) => c.part.startsWith(p));
        if (prefix) ids.add(c.part.slice(prefix.length));
    }
    return ids;
}

/** The ids of the tables a waiting change of the data model is about. */
export const heldTableIds = (changes: readonly PendingChange[] | undefined): Set<string> => heldIds(changes, TABLE_PARTS);
/** The ids of the connections a waiting change of the data model is about. */
export const heldConnectorIds = (changes: readonly PendingChange[] | undefined): Set<string> => heldIds(changes, CONNECTOR_PARTS);

export interface HeldTables {
    ids: ReadonlySet<string>;
    /** The connections with a change that waits for the owner. */
    connectorIds: ReadonlySet<string>;
    /** Asks again, after a save that may have held a change. */
    refetch: () => void;
}

function useHeldTables(appId: string | null | undefined): HeldTables {
    const pending = useQuery({
        queryKey: PENDING_KEY(appId ?? ''), queryFn: () => collabApi.listPendingChanges(appId ?? ''),
        enabled: !!appId, retry: false, staleTime: 10_000, refetchInterval: WAITING_POLL_MS,
    });
    const changes = pending.data?.changes;
    const ids = useMemo(() => heldTableIds(changes), [changes]);
    const connectorIds = useMemo(() => heldConnectorIds(changes), [changes]);
    const { refetch } = pending;
    return { ids, connectorIds, refetch: () => { if (appId) void refetch(); } };
}

/** The tables as saved, and the held ones: asked again together after a save of the data model. */
export function useSavedTables(appId: string) {
    const { tables, refetch } = useAppTables(appId) as { tables: ModelTable[]; refetch: () => unknown };
    const held = useHeldTables(appId);
    return { savedTables: tables, refetchSaved: refetch, held, afterSave: () => { refetch(); held.refetch(); } };
}

/** Above the designer of a table with a waiting change: what waits, for whom. */
export function HeldTableNote() {
    const { t } = useTranslation();
    const decides = useMayDo('decide_changes');
    return (
        <p className="mb-3 flex items-start gap-1.5 text-xs text-[var(--text-secondary)]" role="note" data-testid="table-held-note">
            <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{decides
                ? t('studio_apps_tables.manager.held_owner', 'A builder’s change to this table waits for your decision, under Roles, Builders. Until then the table is shown as it is.')
                : t('studio_apps_tables.manager.held_builder', 'A change to this table waits for the owner of the app. Until they confirm it, the table is shown as it is.')}</span>
        </p>
    );
}

/** Above the connections: one line per connection with a waiting change, by its name. */
export function HeldConnectorsNote({ connectors, held }: { connectors: ReadonlyArray<{ id?: string; name?: string }> | undefined; held: ReadonlySet<string> }) {
    const { t } = useTranslation();
    const decides = useMayDo('decide_changes');
    const waiting = (connectors ?? []).filter((c) => c.id && held.has(c.id));
    if (!waiting.length) return null;
    return (
        <div className="mb-3 flex flex-col gap-1" role="note" data-testid="connector-held-note">
            {waiting.map((c) => {
                const name = c.name || t('studio_apps_tables.manager.a_connector', 'A connector');
                return (
                    <p key={c.id} className="flex items-start gap-1.5 text-xs text-[var(--text-secondary)]">
                        <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{decides
                            ? t('studio_apps_tables.manager.held_connector_owner', 'A builder’s change to the connection “{name}” waits for your decision, under Roles, Builders. Until then the connection is shown as it is.', { name })
                            : t('studio_apps_tables.manager.held_connector_builder', 'A change to the connection “{name}” waits for the owner of the app. Until they confirm it, the connection is shown as it is.', { name })}</span>
                    </p>
                );
            })}
        </div>
    );
}
