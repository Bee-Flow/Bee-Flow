// What a save does for an unfinished mailbox connector: a messages table it did not have yet, a
// file import without a table left out of what is sent, and a table made from a file.
import { describe, expect, it } from 'vitest';
import { mailboxesWithoutTable, withImportTable, withMailboxTables, withoutPendingImports } from './mailboxSave';
import type { DataModel } from './tablesManagerModel';

const TEMPLATES = {
    message: { name: 'Messages', fields: [{ key: 'provider_message_id', type: 'text', unique: true }, { key: 'subject', type: 'text' }] },
    thread: { name: 'Conversations', fields: [{ key: 'thread_key', type: 'text', unique: true }] },
};

function model(connectors: DataModel['connectors'], tables: DataModel['tables'] = []): DataModel {
    return { modelVersion: 1, tables, roles: [], roleMapping: { default: 'app', byGroup: {} }, connectors };
}

describe('mailboxSave', () => {
    it('gives a mailbox connector without a table its messages table and the sync that fills it', () => {
        const m = model([
            { id: 'conn_a', kind: 'mailbox', provider: 'outlook' },
            { id: 'conn_b', kind: 'mailbox', provider: 'gmail', sync: { tableId: 'tbl_x' } },
            { id: 'conn_c', kind: 'rest', url: 'https://x' },
        ], [{ id: 'tbl_x', key: 'messages' }]);
        expect(mailboxesWithoutTable(m).map((c) => c.id)).toEqual(['conn_a']);
        const { model: next, added } = withMailboxTables(m, TEMPLATES);
        expect(added).toHaveLength(1);
        expect(added[0].key).toBe('messages_2');
        expect(added[0].fields?.map((f) => f.key)).toEqual(['provider_message_id', 'subject']);
        const a = next.connectors?.find((c) => c.id === 'conn_a');
        expect(a?.sync?.tableId).toBe(added[0].id);
        expect(a?.sync?.keyField).toBe('provider_message_id');
        expect(a?.sync?.retentionDays).toBeGreaterThan(0);
        expect(next.connectors?.find((c) => c.id === 'conn_b')?.sync?.tableId).toBe('tbl_x');
        expect(mailboxesWithoutTable(next)).toEqual([]);
    });

    it('a connector that groups conversations gets both tables', () => {
        const { added } = withMailboxTables(model([{ id: 'conn_a', kind: 'mailbox', groupIntoThreads: true }]), TEMPLATES);
        expect(added.map((t) => t.name)).toEqual(['Conversations', 'Messages']);
    });

    it('leaves a file import without a table out of what is sent, and keeps every other connector as it is', () => {
        const pending = { id: 'conn_a', kind: 'mailbox', sync: { tableId: 't' }, fileImport: { nameContains: 'order' } };
        const ready = { id: 'conn_b', kind: 'mailbox', sync: { tableId: 't' }, fileImport: { tableId: 'tbl_o' } };
        const m = model([pending, ready]);
        const sent = withoutPendingImports(m);
        expect(sent.connectors?.[0]).toEqual({ id: 'conn_a', kind: 'mailbox', sync: { tableId: 't' } });
        expect(sent.connectors?.[1]).toBe(ready);
        expect(withoutPendingImports(model([ready]))).toEqual(model([ready]));
    });

    it('adds a table made from a file and points the import at it in one update', () => {
        const m = model([{ id: 'conn_a', kind: 'mailbox', fileImport: { nameContains: 'order' } }]);
        const next = withImportTable(m, 'conn_a', { id: 'tbl_new', key: 'orders', name: 'Orders', fields: [] }, { order_nr: 'Order nr' });
        expect(next.tables.map((t) => t.id)).toEqual(['tbl_new']);
        expect(next.connectors?.[0].fileImport).toEqual({ nameContains: 'order', tableId: 'tbl_new', columns: { order_nr: 'Order nr' } });
    });

    it('a table made from a file does not keep the key fields or file-name field of a table chosen before', () => {
        const m = model([{ id: 'conn_a', kind: 'mailbox', fileImport: { tableId: 'tbl_old', matchOn: ['article'], fileNameField: 'source' } }]);
        const table = { id: 'tbl_new', key: 'orders', name: 'Orders', fields: [{ key: 'order_nr', name: 'Order nr', type: 'text' }] };
        const next = withImportTable(m, 'conn_a', table, { order_nr: 'Order nr' });
        expect(next.connectors?.[0].fileImport).toEqual({ tableId: 'tbl_new', columns: { order_nr: 'Order nr' } });
    });
});
