/**
 * The budget field parses like the web's, and the server accepts what it sends
 * (a positive number or null) on exactly the two routes the web writes.
 */

import fs from 'node:fs';
import path from 'node:path';

import { loadWebModule, webSourceText } from '@/shared/testing/webModule';

import { budgetAmount, costLimitToInput, parseCostLimitInput } from './budget';

const web = loadWebModule<{
    costLimitToInput: (v: unknown) => string;
    parseCostLimitInput: (t: string) => number | null | undefined;
}>('components/admin/org/userManagement/costLimitInput.ts');

const SERVER = path.resolve(__dirname, '../../../../../server');

describe('budget field', () => {
    it('shows a stored value as the web does', () => {
        for (const v of [null, undefined, 0, -3, 12, 12.5, Number.NaN, Number.POSITIVE_INFINITY, '5', {}]) {
            expect(costLimitToInput(v)).toBe(web.costLimitToInput(v));
        }
    });

    it('parses typed text as the web does', () => {
        for (const text of ['', '  ', '0', '-1', '12', '12,5', '12.50', ' 7 ', 'abc', '1e3', '0,0']) {
            expect(parseCostLimitInput(text)).toBe(web.parseCostLimitInput(text));
        }
    });

    it('shows a limit only above zero', () => {
        expect([null, undefined, 0, -1, 5].map(budgetAmount)).toEqual([null, null, null, null, 5]);
    });

    it('is the web’s label and the two routes it writes', () => {
        const editor = webSourceText('components/admin/org/orgUsers/BudgetEditor.tsx');
        expect(editor).toContain("t('admin_org.cost_limit_placeholder', 'No limit')");
        expect(editor).toContain("t('admin_org.cost_limit_invalid', 'Enter a budget above zero, or leave the field empty.')");
        expect(webSourceText('components/admin/org/useOrgMemberRoles.ts')).toContain('body: { monthlyCostLimit: value }');
        expect(webSourceText('components/admin/org/useOrgGroups.ts')).toContain('body: { perUserCostLimit: value }');
        expect(webSourceText('components/admin/org/orgUsers/OrgMemberRow.tsx')).toContain('{isSelfHosted && (');
        expect(webSourceText('components/admin/org/orgUsers/GroupSettings.tsx')).toContain('{isSelfHosted && (');
        const users = fs.readFileSync(path.join(SERVER, 'auth/admin/userSupportRoutes.js'), 'utf8');
        const groups = fs.readFileSync(path.join(SERVER, 'auth/admin/groupRoleRoutes.js'), 'utf8');
        expect(users).toContain("'monthlyCostLimit'");
        expect(groups).toContain('perUserCostLimit: costLimit()');
    });
});
