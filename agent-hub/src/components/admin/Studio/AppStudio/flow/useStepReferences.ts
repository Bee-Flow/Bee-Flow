import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import {
    actionRefOptions, automationOptions, collectModals, connectorOptions, datasetOptions, documentOptions,
    screenOptions, tableOptions,
} from './stepReferences';
import type { DocumentSource } from './stepReferences';
import { collectNodes } from './nodeRefOptions';
import useAutomationApi from '@/hooks/useAutomationApi';
import useTranslation from '@/hooks/useTranslation';
import { listTemplates } from '@/pages/documents/documentsApi';
import useAppTables, { fieldsForTable } from '../bi/useAppTables';
import useConnectors from '../bi/useConnectors';
import { useEditorChrome } from '../editor/EditorChromeContext';
import type { AppDefinition } from '../inspector/appDefinition';
import { RefusedError } from '@/api/mutate';
import { apiRequest } from '@/api/typedRequest';

type DatasetSource = NonNullable<Parameters<typeof datasetOptions>[0]>;
type AutomationSource = NonNullable<Parameters<typeof automationOptions>[0]>;

/**
 * Everything a step can point at, loaded once and shared by the step settings
 * panel and the flow canvas.
 *
 * The appId comes from the editor chrome, the same way BindingField's data
 * pickers get it. Outside the editor shell (a per-kind inspector smoke test)
 * there is no appId: every network-backed list stays empty and the pickers
 * degrade to a plain text field, which is exactly what they were before.
 *
 * Nothing here throws. A missing data model, a plan without automations, a 403 on
 * connectors — each resolves to an empty list, because a builder editing a
 * `toast` step should never see an error about automations.
 */

/** Saved datasets, read-only. useDatasets also brings CRUD this has no use for. */
async function fetchDatasets(appId: string | null): Promise<DatasetSource> {
    let res: Response;
    try {
        res = await apiRequest('GET /api/studio-apps/{id}/datasets', { params: { id: String(appId) } });
    } catch (err) {
        if (!(err instanceof RefusedError)) throw err;
        return [];
    }
    let body: { datasets?: DatasetSource } | null = null;
    try { body = await res.json(); } catch { return []; }
    return Array.isArray(body?.datasets) ? body.datasets : [];
}

export default function useStepReferences(definition: AppDefinition | null | undefined, actionId: string | null = null) {
    const { t } = useTranslation();
    const chrome = useEditorChrome();
    const appId = chrome?.appId || null;

    const { tables } = useAppTables(appId);
    const { connectors } = useConnectors(appId);

    const datasetQuery = useQuery({
        queryKey: ['studio-app-datasets', appId],
        queryFn: () => fetchDatasets(appId),
        enabled: !!appId,
        staleTime: 30_000,
        retry: false,
    });

    // The owner's designed documents — what a fill_document step points at.
    // Owner-scoped server-side, so this is the editing user's own list; an
    // app is edited by its owner.
    const documentQuery = useQuery({
        queryKey: ['studio-app-step-documents'],
        queryFn: async (): Promise<DocumentSource[]> => {
            try { return await listTemplates(); } catch { return []; }
        },
        enabled: !!appId,
        staleTime: 60_000,
        retry: false,
    });

    // Automations are a separately licensed feature: a 403 is a legitimate answer,
    // not a failure to report here.
    const automationApi = useAutomationApi();
    const automationQuery = useQuery({
        queryKey: ['studio-app-step-automations'],
        queryFn: async () => {
            try {
                const r = await automationApi.listAutomations<{ automations?: AutomationSource }>();
                return Array.isArray(r?.automations) ? r.automations : [];
            } catch { return []; }
        },
        // Gated on the editor shell like the rest: a per-kind inspector test
        // mounts this panel with no app around it, and it should stay offline.
        enabled: !!appId,
        staleTime: 60_000,
        retry: false,
    });

    const rawTables = tables;
    return useMemo(() => {
        const options = {
            screen: screenOptions(definition?.screens),
            modal: collectModals(definition),
            table: tableOptions(rawTables),
            dataset: datasetOptions(datasetQuery.data),
            automation: automationOptions(automationQuery.data),
            connector: connectorOptions(connectors),
            // http_request: only a REST connection gives a step its host.
            restConnector: connectorOptions(connectors.filter((c) => c.kind === 'rest')),
            // send_view: the owner's mailbox sends the report.
            mailboxConnector: connectorOptions(connectors.filter((c) => c.kind === 'mailbox')),
            document: documentOptions(documentQuery.data, t),
            // call_action: the other actions of this app (never the one being edited).
            action: actionRefOptions(definition?.actions, actionId),
            // focus, scroll_to, set_ui: every component; StepField narrows it per step (./nodeRefOptions.ts).
            node: collectNodes(definition, t),
        };
        return {
            options,
            tables: rawTables,
            /** Raw column fields for a table, for the record-values picker. */
            fieldsFor: (tableRef: string | null | undefined) => fieldsForTable(rawTables, tableRef),
            /** A document's placeholders, for the values editor's rows. */
            placeholdersFor: (documentId: unknown) => (
                (documentQuery.data || []).find(d => d && d.id === documentId)?.placeholders || []
            ),
            appId,
        };
    }, [definition, rawTables, datasetQuery.data, automationQuery.data, connectors, documentQuery.data, appId, t, actionId]);
}
