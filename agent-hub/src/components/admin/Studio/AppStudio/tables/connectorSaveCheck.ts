/**
 * The connector check before a data model save (useDataModel): a connector the server would refuse
 * (422 for the whole save) stops the save in the browser, with the sentence that says which one.
 */
import type { DataModel } from './tablesManagerModel';
import type { TranslateFn } from '@/hooks/useTranslation';
import toast from '@/components/shared/Toast';
import { connectorProblem } from '../bi/ConnectorsManager';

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

/** A connector that cannot be saved as it is: its tab opens and says why. */
export function connectorBlocks(m: DataModel, t: TranslateFn, showConnectors: () => void): boolean {
    const problem = firstConnectorProblem(m, t);
    if (!problem) return false;
    showConnectors();
    toast.error(problem);
    return true;
}
