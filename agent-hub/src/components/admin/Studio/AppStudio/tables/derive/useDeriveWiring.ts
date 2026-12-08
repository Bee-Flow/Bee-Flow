import { useState } from 'react';

import { deriveOf } from './deriveModel';
import type { SplitRequest } from './deriveModel';
import type { DataModelState } from '../useDataModel';
import type { ModelTable } from '../tablesManagerModel';

type Save = DataModelState['save'];

const snapshotOf = (tables: ModelTable[]) => new Map(tables.map((tb) => [tb.id, JSON.stringify(deriveOf(tb))]));

/**
 * What the tables manager keeps for derived fields: the open "Split a column" request,
 * and which tables had their rules changed by the last save (those offer to apply the
 * rules to the rows already stored). `save` is the model's save that notes the latter.
 */
export function useDeriveWiring(data: Pick<DataModelState, 'model' | 'tables' | 'save'>) {
    const [split, setSplit] = useState<SplitRequest | null>(null);
    const [splitEpoch, setSplitEpoch] = useState(0);
    const [backfillIds, setBackfillIds] = useState<Set<string>>(() => new Set());
    // The rules as the server has them: taken when the model loads, renewed on every save.
    const [baseline, setBaseline] = useState<Map<string, string> | null>(null);
    if (data.model && baseline === null) setBaseline(snapshotOf(data.model.tables || []));

    const save: Save = async (opts) => {
        const tables = data.tables;
        const changed = tables.filter((tb) => (baseline?.get(tb.id) ?? '[]') !== JSON.stringify(deriveOf(tb))).map((tb) => tb.id);
        const ok = await data.save(opts);
        if (ok) {
            setBaseline(snapshotOf(tables));
            if (changed.length) setBackfillIds((prev) => new Set([...prev, ...changed]));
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
