// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AppDefinition, AppNode } from '../inspector/appDefinition';
import { removeAction, ensureIds } from '../state/definitionOps';
import { withoutUnknownActions } from '../state/nodeActionRefs';
import logicRows from './logicRows';

const command = (id: string, type: string, events: Record<string, string>): AppNode => ({
    id, type, props: type === 'code_component' ? { events, component: 'OrderForm' } : {
        block: { template: '<button data-emit="approve">OK</button>', events },
    },
});
const buttons = [
    command('nd_form', 'code_component', { confirmOrder: 'act_order', undo: 'act_undo' }),
    command('nd_summary', 'react_block', { recalculate: 'act_order' }),
    command('nd_line', 'custom_block', { approve: 'act_approve', dormant: 'act_unused' }),
];
const definition: AppDefinition = {
    screens: [{
        id: 'scr_main', sections: [{ id: 'sec_main', children: buttons }],
        events: { onOpen: ['act_open', 'act_undo'] }, timers: [{ id: 'clock', actionId: 'act_timer', everySeconds: 30 }],
    }],
    watchers: [{ id: 'onQuantity', actionId: 'act_watch' }],
    triggers: [{ id: 'night', kind: 'schedule', actionId: 'act_night', enabled: false }],
    actions: {
        ...Object.fromEntries(['order', 'undo', 'approve', 'open', 'timer', 'watch', 'night', 'unused']
            .map(name => ['act_' + name, { kind: 'toast', message: name }])),
        act_order: { kind: 'sequence', steps: [{ kind: 'condition', then: [{ kind: 'call_action', actionId: 'act_sub' }] }] },
        act_sub: { kind: 'sequence', steps: [{ kind: 'toast', onError: { steps: [{ kind: 'call_action', actionId: 'act_recover' }] } }] },
        act_recover: { kind: 'call_action', actionId: 'act_sub' },
    },
};

describe('Action origins', () => {
    it('matches frame events, screen triggers and indirect calls once per site even in an unfinished cycle', () => {
        const rows = logicRows(definition);
        const ofKind = (kind: string) => rows.filter(row => row.kind === kind).map(row => row.actionId);
        expect(ofKind('orphan_action')).toEqual(['act_unused']);
        expect(ofKind('screen_trigger')).toEqual(['act_open', 'act_undo', 'act_timer']);
        expect(ofKind('call')).toEqual(['act_sub', 'act_recover', 'act_sub']);
        expect(rows.find(row => row.kind === 'trigger')?.when).toContain('(off)');
        expect(rows.find(row => row.event === 'confirmOrder')).toMatchObject({ surfaceLabel: 'OrderForm', when: 'On “confirm Order”' });
        expect(rows.filter(row => row.actionId === 'act_order')).toHaveLength(2);
        expect(new Set(rows.map(row => row.key)).size).toBe(rows.length);
    });

    it('respects ordered button slots including repetition and never treats inherited object keys as actions', () => {
        const slots: Record<string, string[]> = { onClick: ['act_a', 'toString', 'act_a'] };
        const rows = logicRows({
            screens: [{ id: 'scr_a', sections: [{ children: [
                { id: 'nd_a', type: 'button', props: { label: 'Close ticket' }, ...slots },
            ] }] }],
            actions: { act_a: { kind: 'toast' } },
        });
        expect(rows.map(r => r.actionId)).toEqual(['act_a', 'toString', 'act_a']);
        expect(rows[1]).toMatchObject({ surfaceLabel: 'Close ticket', actionKind: null });
        expect(rows[1].what).toContain('no longer exists');
        expect(rows[2].when).toContain('3 of 3');
    });

    it('cleans up only explicit mappings, preserving unrelated actions, source and dormant props', () => {
        const removed = removeAction(definition, 'act_order');
        const nodes = removed.screens?.[0].sections?.[0].children;
        expect(nodes?.[0].props?.events).toEqual({ undo: 'act_undo' });
        expect(nodes?.[1].props?.block).toEqual({ template: '<button data-emit="approve">OK</button>', events: {} });
        expect(nodes?.[2]).toBe(buttons[2]);
        expect(removeAction(definition, 'act_night').triggers).toBeUndefined();
        expect(buttons[0].props?.events).toMatchObject({ confirmOrder: 'act_order' });
        expect(withoutUnknownActions(buttons[2], { act_approve: {} }).props?.block).toMatchObject({ events: { approve: 'act_approve' } });
        const plain = { ...buttons[0], type: 'text' };
        expect(withoutUnknownActions(plain, {})).toBe(plain);
    });

    it('remaps renamed actions on imported code components', () => {
        const { def } = ensureIds({
            screens: [{ id: 'scr_main', sections: [{ id: 'sec_box', children: [command('nd_form', 'code_component', { save: 'a b' })] }] }],
            actions: { 'a b': { kind: 'toast' } },
        });
        const [row] = logicRows(def).filter(r => r.event === 'save');
        expect(row.actionId).not.toBe('a b');
        expect(row.actionKind).toBe('toast');
    });
});
