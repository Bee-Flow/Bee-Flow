import { useMemo } from 'react';
import { useToolCatalogQuery } from '@/api/queries/agentWizardFacts';
import { useMyCoworkPolicy } from '@/api/coworkPolicy';
import { useReadableTables } from '@/api/coworkStart';
import { useEntitlements } from '../licensing/EntitlementsContext';

export type ExampleId = 'meetings' | 'mail' | 'files' | 'alert';
interface App { id: string; label: string; available: boolean | null }
export const mailApps = new Set(['gmail', 'outlook', 'outlook-readonly', 'nextcloud-mail']);

function eligibleExamples(apps: App[], hasMail: boolean, hasTables: boolean, canWrite: boolean) {
    const ids = new Set<ExampleId>();
    if (apps.some(app => app.id === 'fireflies')) ids.add('meetings');
    if (hasMail) ids.add('mail');
    if (hasTables) ids.add('alert');
    if (canWrite && apps.some(app => app.id === 'nextcloud')) ids.add('files');
    return ids;
}

/** Only the overlap of the server's runnable tools and the unattended policy may be offered to Bee. */
export function useCoworkCatalog(enabled: boolean) {
    const catalog = useToolCatalogQuery<App>(enabled);
    const policy = useMyCoworkPolicy();
    const allowed = policy.data?.unattendedApps;
    const policyKnown = policy.isSuccess && !policy.data.unreadable && (allowed === null || Array.isArray(allowed));
    const known = catalog.isSuccess && !catalog.data.degraded && policyKnown;
    const unavailable = catalog.isError || policy.isError || (policy.isSuccess && !policyKnown) || !!catalog.data?.degraded;
    const rows = catalog.data?.apps;
    const readOnly = policy.data?.readOnly;
    const checking = catalog.isFetching || policy.isFetching;
    const refreshTools = catalog.refetch;
    const refreshPolicy = policy.refetch;
    return useMemo(() => {
        const permits = (id: string) => policyKnown && (allowed === null || !!allowed?.includes(id));
        const apps = known && rows ? rows.filter(app => app.available === true && permits(app.id)) : [];
        const refresh = () => { void refreshTools(); void refreshPolicy(); };
        return { apps, known, unavailable, permits, readOnly, checking, refresh };
    }, [known, unavailable, allowed, rows, readOnly, policyKnown, checking, refreshTools, refreshPolicy]);
}

export function useExampleAccess(enabled: boolean) {
    const { apps, permits, readOnly } = useCoworkCatalog(enabled);
    const canReadTables = useEntitlements().can('datatables') && permits('datatables');
    const tableQuery = useReadableTables(enabled && canReadTables);
    const tables = canReadTables && tableQuery.isSuccess ? tableQuery.data : [];
    const writable = tables.filter(table => !table.managedKind && (table.grade === 'owner' || table.grade === 'editor'));
    const mail = apps.filter(app => mailApps.has(app.id));
    const ids = eligibleExamples(apps, mail.length > 0, tables.length > 0, writable.length > 0 && readOnly === false);
    return { ids, mail, tables, writable };
}
export type ExampleAccess = ReturnType<typeof useExampleAccess>;
