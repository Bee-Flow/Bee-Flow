import { describe, expect, it } from 'vitest';
import type { AppDefinition } from '../inspector/appDefinition';
import { CLIPBOARD_KIND, pasteNodes } from './clipboard';
import { findNode } from './definitionOps';
import { BLANK_APP, KITCHEN_SINK } from './sampleDefinitions';

const payload = (ids: string[]) => ({
    kind: CLIPBOARD_KIND,
    version: 1,
    nodes: ids.map((id) => structuredClone(findNode(KITCHEN_SINK, id)!.node)),
});

describe('pasteNodes — action references', () => {
    it('drops event slots the target app has no action for', () => {
        const { def, newIds } = pasteNodes(BLANK_APP as AppDefinition, payload(['cmp_refre1']), { screenId: 'scr_home01' });
        const pasted = findNode(def, newIds[0])!.node;
        expect(pasted.onClick).toBeUndefined();
        expect(pasted.props?.label).toBe('Refresh');
    });

    it('keeps a reference the target definition does have', () => {
        const withAction = { ...BLANK_APP, actions: { act_fetch1: KITCHEN_SINK.actions!.act_fetch1 } } as AppDefinition;
        const { def, newIds } = pasteNodes(withAction, payload(['cmp_refre1']), { screenId: 'scr_home01' });
        expect(findNode(def, newIds[0])!.node.onClick).toBe('act_fetch1');
    });

    it('strips row-action entries of nested nodes too', () => {
        const nodes = [{ id: 'cmp_a', type: 'card', children: [
            { id: 'cmp_b', type: 'data_grid', onRowClick: 'act_gone', props: { rowActions: [{ label: 'Go', actionId: 'act_gone' }], addRowActionId: 'act_gone' } },
        ] }];
        const { def, newIds } = pasteNodes(BLANK_APP as AppDefinition, { kind: CLIPBOARD_KIND, version: 1, nodes: nodes as never }, { screenId: 'scr_home01' });
        const grid = findNode(def, newIds[0])!.node.children![0];
        expect(grid.onRowClick).toBeUndefined();
        expect(grid.props?.rowActions).toEqual([]);
        expect(grid.props?.addRowActionId).toBeUndefined();
    });
});
