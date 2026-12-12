import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { deriveStatusKey } from '@/api/queries/studioDerive';
import { startDeriveRun } from '@/api/studioDerive';
import { useMayDo } from '../../collab/buildRights';

import { deriveOf } from './deriveModel';
import type { SplitRequest } from './deriveModel';
import { detailsSetsOf } from './detailsTable';
import type { DataModelState } from '../useDataModel';
import type { ModelTable } from '../tablesManagerModel';

type Save = DataModelState['save'];

/** What a table's rules are, as text: its own rules and its details sets. */
const rulesText = (tb: ModelTable) => JSON.stringify([deriveOf(tb), detailsSetsOf(tb)]);
const snapshotOf = (tables: ModelTable[]) => new Map(tables.map((tb) => [tb.id, rulesText(tb)]));
const hasRules = (tb: ModelTable) => deriveOf(tb).length > 0 || detailsSetsOf(tb).length > 0;
const NO_RULES = rulesText({ id: '', key: '' });

/**
 * What the tables manager keeps for derived fields: the open "Split a column" request, and the
 * save that fills the stored rows. After a save that changed a table's rules, the run over its
 * stored rows starts by itself; a run that could not start (one is going on) leaves the offer to
 * start it by hand. After a reload the server says what is not filled yet (DerivedFieldsSection).
 * Filling the stored rows is the owner's (`data_manage`): a builder's save starts no run.
 */
export function useDeriveWiring(data: Pick<DataModelState, 'model' | 'tables' | 'save'>, appId: string | null) {
    const queryClient = useQueryClient();
    const fills = useMayDo('data_manage');
    const [split, setSplit] = useState<SplitRequest | null>(null);
    const [splitEpoch, setSplitEpoch] = useState(0);
    const [backfillIds, setBackfillIds] = useState<Set<string>>(() => new Set());
    // The rules as the server has them: taken when the model loads, renewed on every save.
    const [baseline, setBaseline] = useState<Map<string, string> | null>(null);
    if (data.model && baseline === null) setBaseline(snapshotOf(data.model.tables || []));

    const fill = async (tableId: string) => {
        try {
            await startDeriveRun(appId || '', tableId);
        } catch {
            setBackfillIds((prev) => new Set([...prev, tableId]));
        }
        await queryClient.invalidateQueries({ queryKey: deriveStatusKey(appId || '', tableId) });
    };

    const save: Save = async (opts) => {
        const tables = data.tables;
        const changed = tables.filter((tb) => (baseline?.get(tb.id) ?? NO_RULES) !== rulesText(tb) && hasRules(tb)).map((tb) => tb.id);
        const ok = await data.save(opts);
        if (ok) {
            setBaseline(snapshotOf(tables));
            if (appId && fills) await Promise.all(changed.map(fill));
        }
        return ok;
    };

    return {
        split,
        /** A fresh wizard every time it opens (its draft starts from the model as it is then). */
        splitKey: splitEpoch,
        openSplit: (request: SplitRequest) => { setSplitEpoch((n) => n + 1); setSplit(request); },
        closeSplit: () => setSplit(null),
        offersBackfill: (tableId: string) => backfillIds.has(tableId),
        save,
    };
}
