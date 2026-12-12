import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as typedRequest from '@/api/typedRequest';
import { queryWrapper } from '@/test/queryWrapper';
import ModelChangesByWhom, { linesByWhom } from './ModelChangesByWhom';
import { collabApi } from './collabApi';
import type { BuildPerson } from './collabApi';

const people: BuildPerson[] = [{ userId: 'u-o', role: 'owner', name: 'Olga', email: null }, { userId: 'u-b', role: 'builder', name: 'Bram', email: null }];
const lines = [
    { area: 'measure', id: 'model:measure:m1', change: 'changed', text: 'The measure "Revenue" changed.' },
    { area: 'access', id: 'model:table:t1', change: 'changed', text: 'Table "Orders" gives the role "viewer" more access.' },
];
const parts = { 'model:measure:m1': { revision: 3, by: 'u-b', at: null }, 'model:table:t1': { revision: 2, by: 'u-o', at: null } };

describe('the data model changes in the publication dialog', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    it('names who last saved each changed object', () => {
        expect(linesByWhom(lines, parts, people).map((l) => l.by)).toEqual(['Bram', 'Olga']);
        expect(linesByWhom(lines, {}, people).map((l) => l.by)).toEqual([null, null]);
    });

    it('names everyone who changed the object since the publication, not only who saved it last', () => {
        const authors = { 'model:measure:m1': ['u-b', 'u-o'] };
        expect(linesByWhom(lines, parts, people, authors).map((l) => l.by)).toEqual(['Bram, Olga', 'Olga']);
    });

    it('says each line in the person\'s language, from its key and values', async () => {
        const said = [{ ...lines[0], msg: { key: 'studio_golive.change_changed', values: { thing: { key: 'studio_golive.thing_measure', values: { name: 'Revenue' } } } } }];
        vi.spyOn(typedRequest, 'apiJson').mockResolvedValue({ impact: { sections: { dataModel: said } } });
        vi.spyOn(collabApi, 'getModelParts').mockResolvedValue({ model: {}, modelVersion: 3, parts, role: 'owner' });
        vi.spyOn(collabApi, 'listBuilders').mockResolvedValue({ role: 'owner', people });
        render(<ModelChangesByWhom appId="a1" />, { wrapper: queryWrapper() });
        expect(await screen.findByText(/^Changed: the measure .Revenue./)).toBeTruthy();
        expect(screen.queryByText('The measure "Revenue" changed.')).toBeNull();
    });

    it('shows a changed measure and wider access with who did it', async () => {
        vi.spyOn(typedRequest, 'apiJson').mockResolvedValue({ impact: { sections: { dataModel: lines } } });
        const read = vi.spyOn(collabApi, 'getModelParts').mockResolvedValue({ model: {}, modelVersion: 3, parts, role: 'owner' });
        vi.spyOn(collabApi, 'listBuilders').mockResolvedValue({ role: 'owner', people });
        render(<ModelChangesByWhom appId="a1" />, { wrapper: queryWrapper() });
        expect(await screen.findByText('The measure "Revenue" changed.')).toBeTruthy();
        expect(await screen.findByText('(by Bram)')).toBeTruthy();
        expect(await screen.findByText('(by Olga)')).toBeTruthy();
        expect(read).toHaveBeenCalledWith('a1', { authors: 'publication' });
    });
});
