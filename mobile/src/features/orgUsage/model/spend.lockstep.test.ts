/** Spend's thresholds and budget colours follow the web's SpendTab, SpendHero and analyticsConfig. */

import { webSourceText } from '@/shared/testing/webModule';

import { OVERVIEW_COST_ALERT, SPEND_REPORTS, budgetPct, budgetTone, overBudget } from './spend';
import { SPEND_SUBS } from './tabs';

describe('spend rules', () => {
    it('warns above the web’s threshold, red above twice it', () => {
        expect(webSourceText('config/analyticsConfig.ts')).toContain(`OVERVIEW_COST_ALERT = ${OVERVIEW_COST_ALERT}`);
        const tab = webSourceText('pages/settings/usage/spend/SpendTab.tsx');
        expect(tab).toContain('const overBudget = cost > OVERVIEW_COST_ALERT;');
        expect(tab).toContain("severity={cost > OVERVIEW_COST_ALERT * 2 ? 'red' : 'amber'}");
        expect(overBudget(200)).toBe('none');
        expect(overBudget(200.01)).toBe('amber');
        expect(overBudget(400)).toBe('amber');
        expect(overBudget(400.01)).toBe('red');
    });

    it('colours the budget bar at the web’s 80 and 95 per cent', () => {
        const hero = webSourceText('pages/settings/usage/spend/SpendHero.tsx');
        expect(hero).toContain("if (pct >= 95) return 'var(--error)';");
        expect(hero).toContain("if (pct >= 80) return 'var(--warning)';");
        expect(hero).toContain('const pct = hasCap ? Math.min(100, (used / cap) * 100) : 0;');
        expect([50, 80, 94.9, 95].map(budgetTone)).toEqual(['success', 'warning', 'warning', 'error']);
        expect(budgetPct(30, 100)).toBe(30);
        expect(budgetPct(300, 100)).toBe(100);
        expect(budgetPct(5, null)).toBe(0);
    });

    it('reads a report for every sub-tab', () => {
        expect(Object.keys(SPEND_REPORTS)).toEqual([...SPEND_SUBS]);
    });
});
