import { describe, expect, it } from 'vitest';
import {
    columnChoice, fileRowsByField, repeatModeOf, withRepeatMode,
    importTargetTables, mailAccountsFrom, providerOptions, retargetImport, sheetFromInput, signedInAccountName, withImportKey,
} from './mailboxFileImport';
import type { Connector } from './connectorModel';

describe('which mail accounts may be named', () => {
    const accounts = (inUse: string[], offered: string[] = ['google', 'microsoft'], known = true) => mailAccountsFrom({ known, inUse, offered });

    it('lists the account the person signed in with, and nothing else', () => {
        expect(providerOptions(accounts(['microsoft']), undefined)).toEqual(['outlook']);
        expect(providerOptions(accounts(['google']), undefined)).toEqual(['gmail']);
        expect(signedInAccountName(accounts(['microsoft']))).toBe('Microsoft');
    });

    it('falls back to the accounts the organisation lets them connect, and keeps the one already chosen', () => {
        expect(providerOptions(accounts([], ['microsoft']), undefined)).toEqual(['outlook']);
        expect(providerOptions(accounts(['microsoft']), 'gmail')).toEqual(['outlook', 'gmail']);
    });

    it('names nothing before the settings read has answered, and no account when there are two', () => {
        expect(providerOptions(accounts([], ['google', 'microsoft'], false), undefined)).toEqual([]);
        expect(providerOptions(null, 'outlook')).toEqual(['outlook']);
        expect(signedInAccountName(accounts(['google', 'microsoft']))).toBeNull();
        expect(signedInAccountName(null)).toBeNull();
        expect(accounts(['nextcloud']).inUse).toEqual([]);
    });
});

describe('the import setting', () => {
    it('drops a key when its value is empty, so the server never sees an empty optional', () => {
        expect(withImportKey({ tableId: 't1', nameContains: 'x' }, 'nameContains', '')).toEqual({ tableId: 't1' });
        expect(withImportKey({ tableId: 't1' }, 'fileTypes', [])).toEqual({ tableId: 't1' });
        expect(withImportKey({ tableId: 't1', columns: { a: 'A' } }, 'columns', {})).toEqual({ tableId: 't1' });
        expect(withImportKey({}, 'headerRow', 2)).toEqual({ headerRow: 2 });
    });

    it('reads a typed sheet as a position when it is a whole number, else as a name', () => {
        expect(sheetFromInput('2')).toBe(2);
        expect(sheetFromInput(' Lines ')).toBe('Lines');
        expect(sheetFromInput('2024')).toBe(2024);
        expect(sheetFromInput('02')).toBe('02');
        expect(sheetFromInput('')).toBeUndefined();
    });

    it('offers every table but the ones the mail itself goes into', () => {
        const connector = { id: 'c', kind: 'mailbox', sync: { tableId: 'mail', children: [{ tableId: 'files' }] } } as unknown as Connector;
        const tables = [{ id: 'mail', key: 'mail' }, { id: 'files', key: 'files' }, { id: 'orders', key: 'orders' }];
        expect(importTargetTables(connector, tables).map((t) => t.id)).toEqual(['orders']);
    });

    it('pointed at another table, keeps the keys, columns and file-name field that table has and drops the rest', () => {
        const invoices = { id: 'tbl_inv', key: 'invoices', fields: [
            { key: 'number', name: 'Number', type: 'text' }, { key: 'amount', name: 'Amount', type: 'number' }, { key: 'scan', name: 'Scan', type: 'file' },
        ] };
        const setting = {
            tableId: 'tbl_orders', nameContains: 'week', matchOn: ['order_no', 'number'],
            columns: { order_no: 'Order', amount: 'Total', scan: 'Scan' }, fileNameField: 'source', removeMissing: true,
        };
        expect(retargetImport(setting, 'tbl_inv', invoices)).toEqual({
            tableId: 'tbl_inv', nameContains: 'week', matchOn: ['number'], columns: { amount: 'Total' }, removeMissing: true,
        });
        expect(retargetImport({ ...setting, matchOn: ['order_no'] }, 'tbl_inv', invoices).matchOn, 'no key of the new table: none').toBeUndefined();
        expect(retargetImport({ ...setting, fileNameField: 'number' }, 'tbl_inv', invoices).fileNameField).toBe('number');
        expect(retargetImport(setting, '', null), 'no table chosen: the rest waits as it is').toEqual({ ...setting, tableId: undefined });
    });
});

describe('a file that comes again', () => {
    it('reads the mode from the setting, and remembers "update" until a field is ticked', () => {
        expect(repeatModeOf({})).toBe('add');
        expect(repeatModeOf({}, 'update')).toBe('update');
        expect(repeatModeOf({ matchOn: ['nr'] })).toBe('update');
        expect(repeatModeOf({ matchOn: ['nr'], removeMissing: true })).toBe('replace');
        expect(repeatModeOf({ removeMissing: true }, 'update')).toBe('replace');
    });

    it('writes a mode: "add" forgets the match and the removal, "update" only the removal', () => {
        const whole = { tableId: 't', matchOn: ['nr'], removeMissing: true };
        expect(withRepeatMode(whole, 'add')).toEqual({ tableId: 't' });
        expect(withRepeatMode(whole, 'update')).toEqual({ tableId: 't', matchOn: ['nr'] });
        expect(withRepeatMode({ tableId: 't' }, 'replace')).toEqual({ tableId: 't', removeMissing: true });
    });
});

describe('the column a field takes', () => {
    const file = {
        header: ['Nr', '', 'Price', 'Nr'], rows: [['A-1', 'x', '12,50', 'dup']],
        fit: [{ column: 'Nr', field: 'nr' }, { column: 'Price', field: null }],
    };

    it('is typed until a file was looked at', () => {
        expect(columnChoice('nr', {}, null)).toBeNull();
        expect(columnChoice('nr', {}, { header: [] })).toBeNull();
    });

    it('offers the named columns of the file once, and shows the column a field takes by itself with its first value', () => {
        expect(columnChoice('nr', undefined, file)).toEqual({ value: '', auto: 'Nr', options: ['Nr', 'Price'], example: 'A-1' });
        expect(columnChoice('price', undefined, file)).toEqual({ value: '', auto: null, options: ['Nr', 'Price'], example: '' });
    });

    it('a set column wins, stays listed when the file lacks it, and is no longer another field\'s own', () => {
        expect(columnChoice('price', { price: 'Price' }, file)).toEqual({ value: 'Price', auto: null, options: ['Nr', 'Price'], example: '12,50' });
        expect(columnChoice('price', { price: 'Prijs' }, file)).toEqual({ value: 'Prijs', auto: null, options: ['Prijs', 'Nr', 'Price'], example: '' });
        expect(columnChoice('nr', { other: 'Nr' }, file)?.auto).toBeNull();
    });

    it('reads the file rows by field key, through the column each field takes', () => {
        const table = { id: 'tbl_p', key: 'p', fields: [{ key: 'nr', type: 'text' }, { key: 'price', type: 'number' }, { key: 'scan', type: 'file' }] };
        const two = { ...file, rows: [['A-1', 'x', '12,50', 'dup'], ['A-2', 'y', '3', 'dup']] };
        expect(fileRowsByField(table, { price: 'Price' }, two)).toEqual([{ nr: 'A-1', price: '12,50' }, { nr: 'A-2', price: '3' }]);
        expect(fileRowsByField(table, {}, null)).toEqual([]);
    });
});

