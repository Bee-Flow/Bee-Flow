import { describe, expect, it } from 'vitest';
import {
    importTargetTables, mailAccountsFrom, providerOptions, sheetFromInput, signedInAccountName, withImportKey,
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
});
