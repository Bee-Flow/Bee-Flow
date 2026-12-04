/**
 * The tabs, the deep-link resolver and the licence gate follow the monitoring
 * pages (monitoring.constants.ts) and the three tabs' sub-tab lists.
 */

import { webSourceText } from '@/shared/testing/webModule';

import { ADOPTION_SUBS, QUALITY_SUBS, REPORT_TABS, SPEND_SUBS, activeTab, resolveReport, seedSub, visibleTabs } from './tabs';

const PAGES_FILE = 'components/admin/monitoring/monitoring.constants.ts';

describe('report tabs', () => {
    it('lists the web’s pages that the phone has as tabs, with their keys and fallbacks, in its order', () => {
        const source = webSourceText(PAGES_FILE);
        const block = /export const PAGES = \[([\s\S]*?)\n\];/.exec(source)?.[1] ?? '';
        const web = [...block.matchAll(/id: '(\w+)', labelKey: '([\w.]+)', label: '([^']+)'/g)].map((m) => ({
            id: m[1],
            labelKey: m[2],
            label: m[3],
        }));
        const mine = REPORT_TABS.filter(({ id }) => id !== 'quality').map(({ id, labelKey, labelFallback }) => ({ id, labelKey, label: labelFallback }));
        expect(web.filter(({ id }) => mine.some((tab) => tab.id === id))).toEqual(mine);
        expect(web.map(({ id }) => id)).toEqual(expect.arrayContaining(['feedback', 'terminations']));
    });

    it('resolves a deep link like the web’s pages', () => {
        const source = webSourceText(PAGES_FILE);
        expect(source).toContain("{ usage: 'spend' }");
        for (const id of ['overview', 'adoption', 'spend']) expect(resolveReport(id)).toEqual({ tab: id });
        expect(resolveReport('usage')).toEqual({ tab: 'spend' });
        expect(resolveReport('feedback')).toEqual({ tab: 'quality', sub: 'feedback' });
        expect(resolveReport('terminations')).toEqual({ tab: 'quality', sub: 'terminations' });
        for (const id of ['safety', 'integrations', '']) expect(resolveReport(id)).toBeNull();
    });

    it('shows only Overview without advanced_usage_monitoring, as the web does', () => {
        const source = webSourceText(PAGES_FILE);
        expect(source).toContain("ADVANCED_PAGES_FEATURE = 'advanced_usage_monitoring'");
        expect(source).toContain("pageId === 'overview' || hasAdvanced");
        expect(visibleTabs(false).map((tab) => tab.id)).toEqual(['overview']);
        expect(visibleTabs(true)).toEqual(REPORT_TABS);
        expect(activeTab('spend', false)).toBe('overview');
        expect(activeTab('spend', true)).toBe('spend');
    });

    it('opens the sub-tabs the web has, in its order, falling back like it', () => {
        expect(webSourceText('pages/settings/usage/adoption/AdoptionTab.tsx')).toContain("const SUB_IDS = ['studio', 'people', 'groups', 'areas'] as const;");
        expect(webSourceText('pages/settings/usage/spend/SpendTab.tsx')).toContain("const SUB_TABS: SpendSubTab[] = ['models', 'people', 'agents', 'sources', 'services'];");
        expect(webSourceText('pages/settings/usage/quality/QualityTab.tsx')).toContain("{ id: 'feedback', label:");
        expect([...ADOPTION_SUBS]).toEqual(['studio', 'people', 'groups', 'areas']);
        expect([...SPEND_SUBS]).toEqual(['models', 'people', 'agents', 'sources', 'services']);
        expect([...QUALITY_SUBS]).toEqual(['feedback', 'terminations']);
        expect(seedSub(ADOPTION_SUBS, 'groups', 'studio')).toBe('groups');
        expect(seedSub(ADOPTION_SUBS, 'nope', 'studio')).toBe('studio');
        expect(seedSub(SPEND_SUBS, undefined, 'models')).toBe('models');
    });
});
