import { describe, it, expect } from 'vitest';
import { groupAttention, reasonOf } from './attentionGroups';
import type { AttentionItem } from './attentionChecks.types';

const item = (source: string, code: string, targetId: string | null, over: Partial<AttentionItem['finding']> = {}, severity = 'warning'): AttentionItem => ({
    key: `${code}:${targetId}`,
    finding: { source, code, severity, kind: source === 'appValidation' ? 'app' : 'kb', targetId, targetTitle: null, message: 'x', remediation: null, deepLink: null, ...over },
    kind: (source === 'appValidation' ? 'app' : 'kb') as AttentionItem['kind'],
    severity, message: 'x', labelKey: null, labelFallback: null, remediation: null, deepLink: null,
});

describe('reasonOf', () => {
    it('maps a validator code to a plain reason by its family, never to the code', () => {
        expect(reasonOf('binding.table_missing')).toBe('binding');
        expect(reasonOf('action.step_field_invalid')).toBe('action');
        expect(reasonOf('formula.parse_error')).toBe('formula');
        expect(reasonOf('app.data_not_moved')).toBe('data_not_moved');
        expect(reasonOf('something.unheard_of')).toBe('other');
    });
});

describe('groupAttention', () => {
    it('folds the findings of one app into one entry and keeps the others single', () => {
        const entries = groupAttention([
            item('appValidation', 'binding.table_missing', 'a1', { targetTitle: 'Deals' }, 'error'),
            item('kbEmptyInUse', 'knowledge_base.empty_in_use', 'k1'),
            item('appValidation', 'binding.unknown_dataset', 'a1', { targetTitle: 'Deals' }),
            item('appValidation', 'formula.parse_error', 'a2', { targetTitle: 'Board' }),
        ]);
        expect(entries.map((e) => e.type)).toEqual(['app', 'single', 'app']);
        const [first, , last] = entries;
        expect(first).toMatchObject({ type: 'app', appId: 'a1', name: 'Deals', count: 2, severity: 'error', reasons: ['binding'], path: 'studio/apps/a1' });
        expect(last).toMatchObject({ appId: 'a2', count: 1, reasons: ['formula'] });
    });
});
