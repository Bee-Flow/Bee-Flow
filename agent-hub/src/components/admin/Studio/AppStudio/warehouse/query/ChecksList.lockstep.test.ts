import { describe, expect, it } from 'vitest';
import type { CheckView } from '@/api/studioWarehouseModels';
import { checkText } from './ChecksList';

// A file of its own: it reads the server's list of check kinds (server/appStudio/warehouse/modelChecks.mts).
describe('every kind of check the server knows has a sentence on the screen', () => {
    const view = (kind: string): CheckView => ({ kind, severity: 'warn', name: null, field: 'amount', fields: ['order_no'], label: null, values: [1], min: 1, max: 2, expr: 'amount > 0', table: 'customers', toField: 'id' });
    // The key of the sentence, so a kind without one shows as the fallback key.
    const keyOf = (kind: string) => checkText(view(kind), (ref) => ref, String, (key?: string) => key ?? '');

    it('lists the server\'s kinds against the screen\'s sentences', async () => {
        const server = await import('../../../../../../../../server/appStudio/warehouse/modelChecks.mts');
        expect(server.CHECK_KINDS.length).toBeGreaterThan(0);
        const without = server.CHECK_KINDS.filter((kind: string) => keyOf(kind) === 'studio_table.check.unknown');
        expect(without).toEqual([]);
        expect(keyOf('no_such_kind')).toBe('studio_table.check.unknown');
    });

    it('says what one row is, with the words for a row when the check has them', () => {
        const t = (_key: string, fallback: string, v: Record<string, string | number> = {}) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(v[k] ?? ''));
        expect(checkText({ ...view('grain'), fields: ['order_no'] }, (r) => r, String, t)).toBe('One row per order_no: every order_no occurs once');
        expect(checkText({ ...view('grain'), label: 'an order' }, (r) => r, String, t)).toBe('One row is an order: every order_no occurs once');
    });
});
