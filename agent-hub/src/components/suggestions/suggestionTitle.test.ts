import { describe, expect, it } from 'vitest';
import type { Suggestion } from '@/api/queries/suggestions';
import type { TranslateFn } from '@/hooks/useTranslation';
import { suggestionTitle } from './suggestionTitle';

const t = ((_id: string, fallback: string, params?: Record<string, string>) =>
    Object.entries(params || {}).reduce((text, [k, v]) => text.replace(`{${k}}`, v), fallback)) as unknown as TranslateFn;
const p = (text?: string) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] });
const suggestion = (before: unknown[], after: unknown[]) => ({
    id: 's', batchId: 'b', kind: 'text', status: 'open', anchor: { quote: '', prefix: '', suffix: '' }, before, after,
    summary: 'Rewrote paragraph', authorKind: 'ai', createdAt: '2026-12-01T10:00:00Z',
}) as unknown as Suggestion;

describe('suggestionTitle', () => {
    it('calls text in an empty paragraph added, not rewritten', () => {
        expect(suggestionTitle(t, suggestion([p()], [p('We start on Monday.')]))).toBe('Add: We start on Monday.');
    });
    it('says what is removed, rewritten or only laid out differently', () => {
        expect(suggestionTitle(t, suggestion([p('Old line')], []))).toBe('Remove: Old line');
        expect(suggestionTitle(t, suggestion([p('Old line')], [p('New line')]))).toBe('Rewrite: Old line');
        expect(suggestionTitle(t, suggestion([p('Same')], [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Same' }] }]))).toBe('Change the layout of: Same');
    });
});
