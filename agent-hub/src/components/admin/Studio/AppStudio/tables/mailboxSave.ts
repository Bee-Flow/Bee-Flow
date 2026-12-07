/**
 * What a save does for a mailbox connector the person has not finished by hand.
 *
 *   - A mailbox connector without a messages table gets one, with the standard columns
 *     (the catalog's mailbox table templates, the same "Set up a table" builds). The import of
 *     attached files needs it: a file is imported once, when its message is not in that table yet
 *     (server/appStudio/mailboxFileImportRun.mts). So nobody has to build it first.
 *   - A file import that has no table yet stays in the draft but is not sent: the server refuses
 *     an import without a table, and the person may first want to look at a file to make one
 *     from. Until a table is chosen and saved, nothing is imported.
 *
 * Pure: the caller fetches the templates and does the save.
 */
import { mailboxSyncPlan } from '../bi/sync/syncModel';
import type { DataModel, ModelConnector, ModelTable } from './tablesManagerModel';
import { withProposedTables } from './tablesManagerModel';
import { retargetImport } from '../bi/connectors/mailboxFileImport';
import type { FileImportSetting } from '../bi/connectors/mailboxFileImport';

type Templates = Parameters<typeof mailboxSyncPlan>[0];

/** Mailbox connectors that have no table for their messages yet. */
export function mailboxesWithoutTable(model: DataModel | null | undefined): ModelConnector[] {
    return (model?.connectors || []).filter((c) => c?.kind === 'mailbox' && !c.sync?.tableId);
}

/** The model with a messages table (or conversations + messages) for every mailbox connector without one. */
export function withMailboxTables(model: DataModel, templates: Templates): { model: DataModel; added: ModelTable[] } {
    let next = model;
    const added: ModelTable[] = [];
    for (const connector of mailboxesWithoutTable(model)) {
        const plan = mailboxSyncPlan(templates, connector.groupIntoThreads === true, next.tables || []);
        const before = new Set((next.tables || []).map((t) => t.id));
        next = withProposedTables(next, connector.id, plan.tables as ModelTable[], plan.sync);
        added.push(...(next.tables || []).filter((t) => !before.has(t.id)));
    }
    return { model: next, added };
}

/** The model as it is sent: every file import without a table left out. */
export function withoutPendingImports(model: DataModel): DataModel {
    const pending = (c: ModelConnector) => c?.kind === 'mailbox' && !!c.fileImport && !c.fileImport.tableId;
    if (!(model.connectors || []).some(pending)) return model;
    return {
        ...model,
        connectors: (model.connectors || []).map((c) => {
            if (!pending(c)) return c;
            const { fileImport: _pending, ...rest } = c;
            return rest as ModelConnector;
        }),
    };
}

/**
 * The model with a table made from an attached file, and the connector's file import pointing at
 * it with the column mapping, in ONE update (a fileImport whose table does not resolve would make
 * the model unsaveable in between).
 */
export function withImportTable(model: DataModel, connectorId: string, table: ModelTable, columns: Record<string, string>): DataModel {
    const tables = [...(model.tables || []), table];
    return {
        ...model,
        tables,
        connectors: (model.connectors || []).map((c) => {
            if (c.id !== connectorId) return c;
            // Keys and the file-name field of a table chosen before are dropped where the new table lacks them.
            const fileImport: FileImportSetting = { ...retargetImport(c.fileImport || {}, table.id, table), columns };
            return { ...c, fileImport };
        }),
    };
}
