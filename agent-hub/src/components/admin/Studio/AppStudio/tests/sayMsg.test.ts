// A sentence the server sends as a key with values, said in the person's language: nested sentences
// and lists first, the server's English when there is no key.

import { describe, expect, it } from 'vitest';
import type { TranslateFn } from '@/hooks/useTranslation';
import { tParams } from '@/test/i18n';
import { sayMsg, sayValue } from './sayMsg';

const DUTCH: Record<string, string> = {
    'x.outer': 'Weg sinds de laatste publicatie: {thing}.',
    'x.thing': 'de tabel “{name}”',
    'x.everyone': 'iedereen',
};

/** A translator over a small dictionary: the dictionary's sentence, else the fallback, with the values filled. */
const t = ((key: string, fallback?: string, values?: Record<string, unknown>) => tParams(key, DUTCH[key] ?? fallback, values)) as TranslateFn;

describe('sayMsg', () => {
    it('says a nested sentence first, in the person language', () => {
        const m = { key: 'x.outer', values: { thing: { key: 'x.thing', values: { name: 'Orders' } } } };
        expect(sayMsg(t, m, 'Gone since the last publication: the table “Orders”.')).toBe('Weg sinds de laatste publicatie: de tabel “Orders”.');
    });

    it('joins a list with commas, each part said', () => {
        expect(sayValue(t, [{ key: 'x.everyone' }, 'Admin', 3])).toBe('iedereen, Admin, 3');
    });

    it('falls back to the server English when there is no message', () => {
        expect(sayMsg(t, null, 'English')).toBe('English');
        expect(sayMsg(t, { key: 42 } as never, 'English')).toBe('English');
    });

    it('a key the dictionary lacks reads as the server English', () => {
        expect(sayMsg(t, { key: 'x.unknown' }, 'English sentence')).toBe('English sentence');
    });
});
