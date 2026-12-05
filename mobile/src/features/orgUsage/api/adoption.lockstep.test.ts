/**
 * The Adoption reads go where the web's go, with the web's query: a preset
 * period as a day count and the group, people paged 200 at a time and named
 * only with `reveal=true`. The plan the cost is read against comes from the
 * same subscription route as the web's.
 */

import { loadWebFunctions, webSourceText } from '@/shared/testing/webModule';

import { PEOPLE_PAGE, adoptionQuery } from './adoptionEndpoints';
import { USAGE_ALL_DAYS, RANGE_PRESETS } from '../model/range';

const web = loadWebFunctions<{
    adoptionQuery: (range: { days: number | null; startDate: string | null; endDate: string | null }, preset: string | undefined, group: string) => string;
}>('pages/settings/usage/adoption/AdoptionTab.tsx', ['adoptionQuery'], { USAGE_ALL_DAYS, URLSearchParams });

const queries = webSourceText('api/queries/usageAdoption.ts');

describe('adoption reads', () => {
    it('sends the web’s query for every preset the phone offers', () => {
        const days: Record<string, number | null> = { today: 1, '24h': 1, '7d': 7, '30d': 30, '90d': 90, all: null };
        for (const preset of RANGE_PRESETS) {
            for (const group of ['', 'g1']) {
                const mine = new URLSearchParams(Object.entries(adoptionQuery(preset, group)).map(([k, v]) => [k, String(v)])).toString();
                // A preset is never an absolute window, so the web’s call is the same as a relative one.
                expect(mine).toBe(web.adoptionQuery({ days: days[preset] ?? null, startDate: null, endDate: null }, preset, group));
            }
        }
    });

    it('reads the same routes, page size and reveal flag as the web', () => {
        expect(queries).toContain('const BASE = `${API_BASE}/api/usage/adoption`;');
        for (const path of ['/summary', '/areas', '/studio', '/groups', '/people']) expect(queries).toContain(`urlOf('${path}'`);
        expect(queries).toContain(`const PEOPLE_PAGE = ${PEOPLE_PAGE};`);
        expect(queries).toContain("if (reveal) extra.reveal = 'true';");
        expect(queries).toContain("res.status === 503");
        expect(queries).toContain("body?.code === 'audit_unavailable'");
    });

    it('reads the plan from the subscription route', () => {
        const usage = webSourceText('api/queries/settingsUsage.ts');
        expect(usage).toContain('${API_BASE}/api/subscriptions/orgs/${orgId}');
    });
});
