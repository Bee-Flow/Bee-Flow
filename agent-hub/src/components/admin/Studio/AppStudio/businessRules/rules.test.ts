import { describe, expect, it } from 'vitest';
import { base, childId, context, errors, mainId, preview, promote, snapshot, total } from './rules.testkit';
import { fixtureError, nextRow, suggested } from './exampleData';
import type { Approval, Check, Rule } from './rules';
import { fieldsOf, KINDS, NUMERIC, operators, ownedTables, replaceRule, ruleItems, startRule, verified, withDraft } from './rules';
import { ruleError } from './ruleValidation';
import { impact } from './ruleImpact';

const ctx = context(snapshot().model);
const approval: Approval = {
    ...base, kind: 'approval', roles: ['manager'], status: 'state', approved: 'Accepted',
    pending: 'Pending', released: 'Final', limit: 50,
};
const check: Check = { ...base, kind: 'check', field: 'value', op: 'eq', value: 0 };
const ops = operators({ type: 'number' });
const rules: Rule[] = [
    ...ops.map(op => ({ ...check, op })),
    { ...check, otherField: 'cap', value: undefined, op: 'lt' },
    { ...check, field: 'category', value: 'A', op: 'ne' },
    { ...check, field: 'day', value: '2026-01-02' },
    { ...check, field: 'stamp', value: '2026-01-01T10:00', op: 'ne' },
    { ...check, field: 'state', value: 'Final' },
    { ...base, kind: 'transition', field: 'state', from: 'Pending', to: 'Accepted', roles: ['manager'] },
    { ...base, kind: 'related', tableId: childId, field: 'amount', relation: 'parent', relatedField: 'value', op: 'lte' },
    total,
    { ...total, field: 'computed', group: 'category', limit: 0.1 },
    { ...approval, field: 'value' },
    { ...approval, lines: { tableId: childId, relation: 'parent', field: 'amount' } },
];

describe('Business rules · editor to server contract', () => {
    it.each(rules)('passes validation, runs both outcomes and activates $kind $field $op', rule => {
        expect(ruleError(rule, ctx)).toBeNull();
        const examples = suggested(rule, ctx);
        expect(fixtureError({ ...rule, examples }, ctx)).toBeNull();
        const set = [{ ...rule, examples }];
        const draft = withDraft(snapshot(), set);
        expect(errors(draft)).toEqual([]);
        const report = preview(draft);
        expect(report.tests.map(test => test.allowed)).toEqual([true, false]);
        expect(verified(set, report)).toBe(true);
        expect(promote(draft)).toMatchObject({ settings: { active: set, activeVersion: 8 } });
    });

    it('never promotes a missing, partial or failed result, or a full report with a conflict', () => {
        const [allow, refuse] = suggested(total, ctx);
        const rules = [{ ...total, examples: [allow, refuse] }];
        const { tests } = preview(withDraft(snapshot(), rules));
        const conflicts = [{ ruleId: total.id, message: total.message }];
        expect(verified(rules, { tests: tests.slice(0, 1), conflicts: [] })).toBe(false);
        expect(verified(rules, { tests: [tests[0], tests[0]], conflicts: [] })).toBe(false);
        expect(verified(rules, { tests, conflicts })).toBe(false);
        expect(verified(rules, { tests: [tests[0], { ...tests[1], allowed: true }], conflicts: [] })).toBe(false);
        expect(verified([total], { tests: [], conflicts: [] })).toBe(false);
        expect(verified([], { tests: [], conflicts: [] })).toBe(true);
    });

    it('keeps the active set and audit information unchanged when a draft is edited or cancelled', () => {
        const active = { active: [total], activeVersion: 5, activatedBy: 'owner', activatedAt: '2026-01-03T10:00:00.000Z' };
        const before = snapshot(active);
        const changed = withDraft(before, replaceRule(active.active, check));
        expect(changed.model.businessRules).toEqual({ ...active, draft: [check] });
        expect(before.model.businessRules).toEqual(active);
        expect(withDraft(changed, undefined)).toEqual(before);
        expect(ruleItems({ ...active, draft: [] })[0].change).toBe('remove');
        expect(ruleItems({ ...active, draft: [{ ...total }] })[0].change).toBe('active');
    });

    it('presents the eligible saved fields and roles only', () => {
        const model = snapshot().model;
        model.roles.push({ key: 'public' });
        const tables = ownedTables(model);
        expect(tables.map(t => t.id)).toEqual([mainId, childId]);
        expect(fieldsOf(tables[0], NUMERIC).map(f => f.key)).toEqual(['value', 'cap', 'computed']);
        expect(fieldsOf(tables[0], ['relation'])).toEqual([]);
        expect([...context(model).roles.keys()]).toEqual(['owner', 'manager', 'member']);
        expect(operators({ type: 'text' })).toEqual(['eq', 'ne']);
        for (const kind of KINDS) expect(ruleError(startRule(base, kind), ctx)).toBeTruthy();
        expect(ruleError({ ...approval, field: 'cap', roles: ['removed'] }, ctx)).toMatch(/current app role/);
        expect(ruleError({ ...check, field: 'temporary' }, ctx)).toBeTruthy();
        expect(ruleError({ ...total, tableId: 'tbl_linked' }, ctx)).toBeTruthy();
    });

    it('traces changed and removed tables into regular bindings and action events, including cycles', () => {
        const items = ruleItems({ active: [total], draft: [{ ...total, tableId: childId }] });
        const result = impact(items, ctx.tables, {
            screens: [
                { id: 'a', name: 'Table', sections: [{ id: 's1', children: [{ id: 'n1', type: 'grid', props: { source: { tableId: childId } } }] }] },
                { id: 'b', name: 'Actions', sections: [{ id: 's2', children: [{ id: 'n2', type: 'code_component', props: { events: { save: 'act_save' } } }] }] },
                { id: 'c', name: 'Unrelated' },
            ],
            actions: { act_save: { kind: 'update_record', tableId: mainId, action: 'act_save' } },
        });
        expect(result).toEqual({ tables: ['Entries', 'Details'], screens: ['Table', 'Actions'] });
    });

    it('reuses the identity of the corresponding sample record, including after removal', () => {
        expect(nextRow([{ id: 'r1' }], [{ id: 'r1' }, { id: 'r9', state: 'x' }])).toEqual({ id: 'r9', state: 'x' });
        expect(nextRow([{ id: 'r2' }], [])).toEqual({ id: 'r1' });
    });

    it('restores a removed rule without reordering the draft', () => {
        const second = { ...total, id: 'rule_2' };
        const added = { ...total, id: 'rule_3' };
        const active = [total, second];
        expect(replaceRule([second], total, active)).toEqual(active);
        expect(replaceRule([total, added], second, active)).toEqual([...active, added]);
    });

    it('does not count a no-op as proof that an approval works', () => {
        const rule = { ...approval, field: 'value' };
        const [pass, fail] = suggested(rule, ctx);
        const noOp = { ...pass, rows: pass.before || {} };
        const set = [{ ...rule, examples: [noOp, fail] }];
        const draft = withDraft(snapshot(), set);
        const report = preview(draft);
        expect(report.tests.map(t => t.allowed)).toEqual([true, false]);
        expect(verified(set, report)).toBe(false);
        expect(promote(draft).error).toBeTruthy();
        const empty = { ...rule, examples: [{ ...pass, rows: { [childId]: [{ id: 'r1' }] } }] };
        expect(fixtureError(empty, ctx)).toMatch(/After the change/);
        expect(errors(withDraft(snapshot(), [empty]))).not.toEqual([]);
    });
});
