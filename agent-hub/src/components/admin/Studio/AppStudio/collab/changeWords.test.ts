import { describe, expect, it } from 'vitest';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { AppDefinition } from '../inspector/appDefinition';
import { changeLines } from './changeLines';
import { appPartTitle, changeSentence } from './changeWords';

const t = ((key: string, fallback?: unknown, params?: Record<string, unknown>) => {
    const text = typeof fallback === 'string' ? fallback : key;
    return text.replace(/\{(\w+)\}/g, (m, k: string) => (params && k in params ? String(params[k]) : m));
}) as unknown as TranslateFn;

const definition = { screens: [{ id: 'scr_gls5c2', name: 'Report a fault', sections: [] }], actions: {} } as unknown as AppDefinition;
const objects = { tables: [{ id: 'tbl_1', name: 'Assets' }], roles: [{ key: 'tech', label: 'Technician' }] };
const ctx = { t, definition, objects };
const said = (before: unknown, after: unknown) => changeLines(before, after).map((l) => changeSentence(l, ctx));

describe('changeSentence', () => {
    it('says a change of who may use a table\'s rows as a sentence, by who and what, never as a path', () => {
        const before = { access: { default: 'role', roles: { tech: { read: 'own' } } } };
        const after = { access: { default: 'role', roles: { tech: { read: 'all' }, public: { read: 'all', create: false, delete: 'none' } } } };
        const lines = said(before, after);
        expect(lines).toEqual(expect.arrayContaining([
            'People with the role Technician may see all rows.',
            'Visitors without an account may see all rows.',
            'Visitors without an account may not add rows.',
            'Visitors without an account may not delete any rows.',
        ]));
        expect(lines.join(' ')).not.toMatch(/access|roles|›|public|tech\b/);
    });

    it('names the screens visitors can open by their names, not their ids', () => {
        const lines = said({}, { publicAccess: { entryScreenId: 'scr_gls5c2', screenIds: ['scr_gls5c2'] } });
        expect(lines).toEqual(['Visitors without an account start on “Report a fault”.', 'Visitors without an account can open: “Report a fault”.']);
        expect(lines.join(' ')).not.toContain('scr_gls5c2');
    });

    it('keeps the path of any other line, with an id in a value shown by its name', () => {
        expect(said({ homeScreenId: 'x' }, { homeScreenId: 'scr_gls5c2' })).toEqual(['homeScreenId: “x” becomes “Report a fault”']);
    });
});

describe('appPartTitle', () => {
    it('titles a change of the app settings by the one kind of setting it changes', () => {
        expect(appPartTitle(changeLines({}, { publicAccess: { screenIds: ['scr_gls5c2'] } }), t)).toBe('What visitors without an account can open');
        expect(appPartTitle(changeLines({}, { publicAccess: { screenIds: ['a'] }, design: { font: 'x' } }), t)).toBeNull();
    });
});
