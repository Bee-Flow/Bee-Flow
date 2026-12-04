import { QueryClient, QueryClientContext } from '@tanstack/react-query';
import { useCallback, useContext, useMemo } from 'react';
import useAppTables from '../bi/useAppTables';
import useAutomationTitles from '../editor/automationTitles';
import type { AppDefinition } from './appDefinition';

/** What the sentence builders need beyond the definition: automation titles and table names, as `describeEffect` takes them. */
export interface EffectLookups {
    titleFor: (automationId?: string | null) => string | null;
    tableName: (tableId?: string | null) => string | null;
}

// For panels that render outside a QueryClientProvider (their tests); without an app id it never fetches.
const SPARE_CLIENT = new QueryClient();

/**
 * The automation titles and table names that make a sentence specific ("starts the automation
 * “Notify the manager”", "adds a row to Requests"). Titles come from the shared, cached
 * automations list and are only requested when some action runs an automation; the tables are the
 * ones the Data view lists. Until they arrive the sentence says it generically.
 */
export default function useEffectLookups(definition: AppDefinition | null | undefined, appId: string | null | undefined): EffectLookups {
    const actions = definition?.actions;
    const runsAutomation = useMemo(() => !!actions && JSON.stringify(actions).includes('"run_automation"'), [actions]);
    const titles = useAutomationTitles(runsAutomation);
    const { tables } = useAppTables(appId, useContext(QueryClientContext) ?? SPARE_CLIENT);
    const titleFor = useCallback((id?: string | null) => (id && titles?.[id]) || null, [titles]);
    const tableName = useCallback((id?: string | null) => {
        const table = id ? tables.find((row) => row.id === id) : null;
        return table?.name ?? null;
    }, [tables]);
    return useMemo(() => ({ titleFor, tableName }), [titleFor, tableName]);
}
