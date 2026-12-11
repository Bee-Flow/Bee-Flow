import { describe, expect, it } from 'vitest';
import type { TranslateFn } from '@/hooks/useTranslation';
import { heldSentence, partText } from './partText';
import type { AppDefinition } from '../inspector/appDefinition';
import { namedObjectsOf } from './modelObjects';

// Dutch for the keys this test reads; anything else stays the English default.
const NL: Record<string, string> = {
    'studio_builders.held_part_toast': '{part} wacht op de eigenaar: {reasons}',
    'studio_builders.part_screen': 'Scherm {name}',
    'studio_builders.reason_code': 'De wijziging voegt code toe.',
};
const t = ((key: string, fallback?: unknown, params?: Record<string, unknown>) => {
    const text = NL[key] ?? (typeof fallback === 'string' ? fallback : key);
    return text.replace(/\{(\w+)\}/g, (m, k: string) => (params && k in params ? String(params[k]) : m));
}) as unknown as TranslateFn;

describe('heldSentence', () => {
    it('says at save time what waits for the owner and why, in the person\'s language', () => {
        const definition = { screens: [{ id: 'home', name: 'Start', sections: [] }], actions: {} } as unknown as AppDefinition;
        const held = { part: 'screen:home', reasons: ['The change adds code.'], reasonMsgs: [{ key: 'studio_builders.reason_code' }] };
        expect(heldSentence(t, held, definition)).toBe('Scherm Start wacht op de eigenaar: De wijziging voegt code toe.');
    });

    it('keeps the server\'s English line for a reason without a key', () => {
        const definition = { screens: [{ id: 'x', name: 'Lijst', sections: [] }], actions: {} } as unknown as AppDefinition;
        expect(heldSentence(t, { part: 'screen:x', reasons: ['Plain line.'] }, definition)).toBe('Scherm Lijst wacht op de eigenaar: Plain line.');
    });

    it('says that a save was added to the change of the part that already waits, with every reason', () => {
        const model = { tables: [{ id: 'tbl_1', name: 'Tickets' }] };
        expect(heldSentence(t, { part: 'model:table:tbl_1', reasons: ['A type changes.', 'A field goes.'], joined: true }, null, model))
            .toBe('Added to your change of Table Tickets that waits for the owner. Together they wait as one change: A type changes. A field goes.');
    });
});

describe('partText', () => {
    it('names actions, connections and measures by their names, and never shows an id', () => {
        const definition = { screens: [], actions: { a_send_83: { name: 'Send the offer' } } } as unknown as AppDefinition;
        const model = { tables: [{ id: 'tbl_1', name: 'Orders' }], connectors: [{ id: 'con_9', name: 'Accounting' }], measures: [{ id: 'm_4', name: 'Revenue' }] };
        expect(partText('action:a_send_83', definition, model, t)).toBe('Action Send the offer');
        expect(partText('model:connector:con_9', null, model, t)).toBe('Connection Accounting');
        expect(partText('model:measure:m_4', null, model, t)).toBe('Measure Revenue');
        expect(partText('model:table:tbl_gone', null, model, t)).not.toContain('tbl_gone');
        expect(partText('action:a_gone', definition, model, t)).not.toContain('a_gone');
        expect(partText('screen:scr_gone', definition, model, t)).not.toContain('scr_gone');
    });

    it('names a table removed in the edit by the name it had when the model was loaded', () => {
        const loaded = { tables: [{ id: 'tbl_old', name: 'Customers' }] };
        expect(partText('model:table:tbl_old', null, namedObjectsOf({ tables: [] }, loaded), t)).toBe('Table Customers');
    });
});
