// Deleting a table of the data model (useDataModel): asked first, and refused where something fills it.

import toast from '@/components/shared/Toast';
import type { TranslateFn } from '@/hooks/useTranslation';
import { fillersOf, isSourceConnector } from './tablesManagerModel';
import type { DataModel, ModelTable } from './tablesManagerModel';
import type { ManagerTab } from './useDataModel';

interface TableDeleteDeps {
    model: DataModel | null; tables: ModelTable[]; selectedId: string | null; setSelectedId: (id: string | null) => void;
    patchModel: (tables: ModelTable[]) => void; confirmDeleteId: string | null; setConfirmDeleteId: (id: string | null) => void;
    setActiveTab: (tab: ManagerTab) => void; t: TranslateFn;
}

/**
 * Deleting a table, asked first. A connector that fills the table would be left pointing at
 * nothing, which the model validator rejects — so the screen says which connector and sends the
 * person where it is stopped, before the delete is asked, instead of failing the whole save after
 * the fact. A source's raw table goes with the source, on the Sources tab; any other connector is
 * stopped on the Connectors tab.
 */
export function useTableDelete(d: TableDeleteDeps) {
    const { model, t } = d;
    const refuseFilled = (id: string, openSources?: () => void): boolean => {
        const fillers = fillersOf(model, id);
        if (!fillers.length) return false;
        const source = fillers.find(isSourceConnector);
        if (source) {
            toast.error(t('studio_apps_tables.manager.filled_by_source', '“{name}” is a source of this app and loads into this table. Remove the source on the Sources tab: its table goes with it.', { name: source.name || t('studio_apps_tables.manager.a_source', 'A source') }));
            openSources?.();
            return true;
        }
        d.setActiveTab('connectors');
        toast.error(t('studio_apps_tables.manager.filled_by_connector', '“{name}” fills this table. Stop it filling the table first, then delete it.', { name: fillers[0].name || t('studio_apps_tables.manager.a_connector', 'A connector') }));
        return true;
    };
    return {
        askDelete: (id: string, openSources?: () => void) => {
            if (!refuseFilled(id, openSources)) d.setConfirmDeleteId(id);
        },
        deleteTable: () => {
            const id = d.confirmDeleteId;
            d.setConfirmDeleteId(null);
            if (!id || refuseFilled(id)) return;
            const next = d.tables.filter((tbl) => tbl.id !== id);
            d.patchModel(next);
            if (d.selectedId === id) d.setSelectedId(next[0]?.id || null);
        },
    };
}
