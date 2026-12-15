// The admin pages and tabs as places of the one search: built from the menu's
// own pages, under "Admin", found by name, description and the words people use.
import { Building2, Package, Users } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { matchPlaces } from '@/components/shell/searchPlaces';
import type { TranslateFn } from '@/hooks/useTranslation';
import EN_DEFAULTS from '@/i18n/en-defaults';
import { adminSearchPlaces } from './adminSearchPlaces';
import type { AdminMenuSide } from './adminPages';

const t = ((key: string, fallback?: string, vars?: Record<string, string>) => {
    const text = (EN_DEFAULTS as Record<string, string>)[key] ?? fallback ?? key;
    return Object.entries(vars ?? {}).reduce((out, [name, value]) => out.replace(`{${name}}`, value), text);
}) as TranslateFn;

const SIDES: AdminMenuSide[] = [
    {
        id: 'org',
        groups: [{
            id: 'organisation', label: 'Workspace', pages: [
                {
                    id: 'organisation', label: 'Organisation', description: 'Details, plan and seats.', icon: Building2, side: 'org', group: 'organisation',
                    tabs: [{ id: 'organisation/info', label: 'Organisation info', icon: Building2 }, { id: 'organisation/license', label: 'Licence & usage', icon: Building2, description: 'The plan and its seats.' }],
                },
                { id: 'people', label: 'People', icon: Users, side: 'org', group: 'organisation', tabs: [{ id: 'people', label: 'Users', icon: Users }] },
            ],
        }],
    },
    {
        id: 'instance',
        groups: [{ id: 'platform', label: 'Platform', pages: [{ id: 'modules', label: 'Modules', description: 'Optional extensions of this server.', icon: Package, side: 'instance', group: 'platform', tabs: [{ id: 'modules', label: 'Modules', icon: Package }] }] }],
    },
];

describe('adminSearchPlaces', () => {
    it('makes every page a place under Admin, going to its first tab, pages first in menu order', () => {
        const places = adminSearchPlaces(SIDES, t);
        expect(places.map(p => p.id)).toEqual([
            'admin-page:organisation', 'admin-page:people', 'admin-page:modules',
            'admin-tab:organisation/info', 'admin-tab:organisation/license',
        ]);
        expect(places[0]).toMatchObject({ label: 'Organisation', where: 'Admin', page: 'admin/organisation/info', description: 'Details, plan and seats.' });
        expect(places[2]).toMatchObject({ page: 'admin/modules' });
    });

    it('makes the tabs of a page of more than one tab places under "Admin · <page>"', () => {
        const tab = adminSearchPlaces(SIDES, t).find(p => p.id === 'admin-tab:organisation/license');
        expect(tab).toMatchObject({ label: 'Licence & usage', where: 'Admin · Organisation', page: 'admin/organisation/license', description: 'The plan and its seats.' });
        // A page of one tab is its own place, not a second one for the tab.
        expect(adminSearchPlaces(SIDES, t).some(p => p.id === 'admin-tab:people')).toBe(false);
    });

    it('finds the server settings by everyday and environment vocabulary only when the page is available', () => {
        const page = { id: 'server-settings', label: 'Server settings', icon: Package, group: 'platform' as const,
            side: 'instance' as const, tabs: [{ id: 'server-settings', label: 'Server settings', icon: Package }] };
        const places = adminSearchPlaces([{ id: 'instance', groups: [{ id: 'platform', label: 'Platform', pages: [page] }] }], t);
        for (const word of ['env', 'omgevingsvariabelen', 'limieten', 'paper size', 'bestandsgrootte', 'chatgebruik']) {
            expect(matchPlaces(places, word).map(p => p.page)).toEqual(['admin/server-settings']);
            expect(matchPlaces(adminSearchPlaces(SIDES, t), word)).toHaveLength(0);
        }
    });

    it('is found by name, by a word people use, and by its description', () => {
        const found = (query: string) => matchPlaces(adminSearchPlaces(SIDES, t), query).map(p => p.id);
        expect(found('peop')).toEqual(['admin-page:people']);
        expect(found('gebruikers')).toEqual(['admin-page:people']);
        expect(found('extensions')).toEqual(['admin-page:modules']);
        expect(found('xyz')).toEqual([]);
    });
});
