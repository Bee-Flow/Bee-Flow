import { describe, expect, it } from 'vitest';
import { restoredTurnChange } from './restoredChange';
import type { AppDefinition } from '../inspector/appDefinition';

const def = { screens: [{ id: 'scr_1', sections: [{ id: 'sec_1', children: [{ id: 'cmp_1', type: 'chart' }] }] }] } as unknown as AppDefinition;

describe('restoredTurnChange', () => {
    it('gives back the "What changed" card of the last reply after a reload, against the draft as it is now', () => {
        const messages = [
            { role: 'user' as const, content: 'Add a chart' },
            { role: 'assistant' as const, content: 'Done.', changes: { added: ['cmp_1'], changed: ['scr_1'] } },
        ];
        const change = restoredTurnChange(messages, def);
        expect(change && [...change.diff.addedIds]).toEqual(['cmp_1']);
        expect(change && [...change.diff.changedIds]).toEqual(['scr_1']);
        expect(change?.finalDef).toBe(def);
    });

    it('only the last reply counts; a reply without a record, or no draft, gives none', () => {
        const older = { role: 'assistant' as const, content: 'Done.', changes: { added: ['cmp_1'], changed: [] } };
        expect(restoredTurnChange([older, { role: 'user', content: 'Thanks' }, { role: 'assistant', content: 'You are welcome.' }], def)).toBeNull();
        expect(restoredTurnChange([older], null)).toBeNull();
        expect(restoredTurnChange([{ role: 'assistant', content: 'x', changes: { added: [], changed: [7] } }], def)).toBeNull();
    });

    it.each(['menu', 'order', 'both'])('restores a menu-only change (%s) with no node ids', menu => {
        const change = restoredTurnChange([{ role: 'assistant', changes: { menu } }], def);
        expect(change?.diff.menu).toBe(menu);
        expect(change?.diff.changedIds.size).toBe(0);
        expect(restoredTurnChange([{ role: 'assistant', changes: { menu: 'made-up' } }], def)).toBeNull();
    });

    it('leaves out what was removed or undone since, so the card never shows a bare id', () => {
        const messages = [{ role: 'assistant' as const, content: 'Done.', changes: { added: ['cmp_1', 'cmp_gone'], changed: [] } }];
        expect([...(restoredTurnChange(messages, def)?.diff.addedIds ?? [])]).toEqual(['cmp_1']);
        expect(restoredTurnChange([{ role: 'assistant', content: 'Done.', changes: { added: ['cmp_gone'], changed: [] } }], def)).toBeNull();
    });
});

it('accepts only known design areas, even when there is no canvas id to select', () => {
    const changes = { areas: ['parts', 'unknown.key', 'parts', 'private/file.tsx', 'layout'] };
    const change = restoredTurnChange([{ role: 'assistant', changes }], def);
    expect(change?.diff.areas).toEqual(['parts', 'layout']);
    expect(restoredTurnChange([{ role: 'assistant', changes: { areas: ['unknown'] } }], def)).toBeNull();
});
