import { describe, expect, it } from 'vitest';
import { extraReads, relationChoices } from './relationChoices';
import { CANDIDATE_LIMIT } from './comboBox';

const props = { tableId: 'projects', displayField: 'title', filter: 'item.region == vars.region' };
const rows = [{ id: 'a', title: 'Depot', region: 'east' }];
const scope = { vars: { region: 'east' } };

describe('relation lookup beyond the initial page', () => {
    it('sends bounded text and selected-id reads without sending a client-side expression', () => {
        const { search, picked } = extraReads(props, rows, 'Harbour', ['a', 'b']);
        expect(search).toEqual({ kind: 'records', tableId: 'projects', search: { value: 'Harbour', fields: ['title'] }, limit: CANDIDATE_LIMIT });
        expect(picked).toEqual({ kind: 'records', tableId: 'projects', filter: [{ field: 'id', op: 'in', value: ['b'] }], limit: 1 });
        expect(extraReads(props, rows, '', ['a'])).toEqual({ search: null, picked: null });
    });
    it('deduplicates matches and applies the same formula to the resolved selections', () => {
        const choices = relationChoices([...rows, ...rows, { id: 'b', title: 'Harbour', region: 'west' },
            { id: 'c', title: 'Tower', region: 'east' }], props, scope);
        expect(choices).toEqual([{ id: 'a', label: 'Depot' }, { id: 'c', label: 'Tower' }]);
        expect(relationChoices(rows, { ...props, filter: 'invalid((' }, scope)).toEqual([]);
    });
    it('uses the display column where present and keeps nested labels on the client', () => {
        expect(extraReads({ tableId: 'a' }, rows, 'Depot', []).search?.search?.fields).toEqual(['title']);
        expect(extraReads({ ...props, displayField: 'job.name' }, rows, 'Depot', []).search).toBeNull();
    });
});
