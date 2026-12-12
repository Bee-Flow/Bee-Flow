import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import type { KeyMapPreview, ModelPlanApi } from '@/api/studioWarehouseModelPlan';
import { canAddSource, filledBy, firstDraft, inputOfKeyMap, sourceOn } from './keyMapModel';
import type { KeyMapTable } from './keyMapModel';
import KeyMapPanel from './KeyMapPanel';

/**
 * One table of things from several sources: the draft of two sources, the request it sends (columns
 * filled by name by default, a mapping table only once it is complete), the numbers before it is
 * made, and the request of the Make button.
 */

const BOOKS: KeyMapTable = { id: 'tbl_raw010', name: 'Debtors (raw)', fields: [{ key: 'debtor_no', name: 'Debtor no.', type: 'text' }, { key: 'name', name: 'Name', type: 'text' }, { key: 'city', name: 'City', type: 'text' }] };
const CRM: KeyMapTable = { id: 'tbl_raw011', name: 'Accounts (raw)', fields: [{ key: 'account', name: 'Account', type: 'text' }, { key: 'name', name: 'Name', type: 'text' }, { key: 'town', name: 'Town', type: 'text' }] };
const IDS: KeyMapTable = { id: 'tbl_mod012', name: 'Id map', fields: [{ key: 'crm_id', name: 'CRM id', type: 'text' }, { key: 'debtor', name: 'Debtor', type: 'text' }] };
const TABLES = [BOOKS, CRM, IDS];
const PREVIEW: KeyMapPreview = { errors: [], rows: 8, capped: false, cap: 0, things: 5, inSeveral: 2, unknownRows: 1, sources: [{ label: 'Debtors', rows: 4, only: 1 }, { label: 'Accounts', rows: 4, only: 2 }] };
const fakeApi = (preview: KeyMapPreview = PREVIEW) => ({
    shape: vi.fn<ModelPlanApi['shape']>(),
    makeModel: vi.fn<ModelPlanApi['makeModel']>(),
    keyMapPreview: vi.fn<ModelPlanApi['keyMapPreview']>(async () => preview),
    keyMap: vi.fn<ModelPlanApi['keyMap']>(async () => ({ tableId: 'tbl_mod099', jobId: '1' })),
});

describe('keyMapModel', () => {
    it('drafts two sources and sends nothing until every source has a table, a key and a label, and the table a name', () => {
        const d = firstDraft(TABLES, 'Unknown');
        expect(d.sources.map((s) => [s.table, s.key, s.label])).toEqual([['tbl_raw010', 'debtor_no', 'Debtors'], ['tbl_raw011', 'account', 'Accounts']]);
        expect(inputOfKeyMap(d, TABLES)).toBeNull();
        const named = { ...d, name: 'Customers', columns: ['name', 'city'] };
        expect(filledBy(named.sources[1], 'name', CRM)).toBe('name');
        expect(filledBy(named.sources[1], 'city', CRM)).toBe('');
        expect(inputOfKeyMap(named, TABLES)).toEqual({
            name: 'Customers', columns: ['name', 'city'], match: 'clean', unknown: 'Unknown',
            sources: [
                { table: 'tbl_raw010', key: 'debtor_no', label: 'Debtors', columns: { name: 'name', city: 'city' } },
                { table: 'tbl_raw011', key: 'account', label: 'Accounts', columns: { name: 'name' } },
            ],
        });
        const town = { ...named, sources: [named.sources[0], { ...named.sources[1], columns: { city: 'town' }, map: { table: 'tbl_mod012', from: 'crm_id', to: '' } }] };
        expect(inputOfKeyMap(town, TABLES)?.sources[1]).toEqual({ table: 'tbl_raw011', key: 'account', label: 'Accounts', columns: { name: 'name', city: 'town' } });
        const mapped = { ...town, sources: [town.sources[0], { ...town.sources[1], map: { table: 'tbl_mod012', from: 'crm_id', to: 'debtor' } }] };
        expect(inputOfKeyMap(mapped, TABLES)?.sources[1].map).toEqual({ table: 'tbl_mod012', from: 'crm_id', to: 'debtor' });
        expect(inputOfKeyMap({ ...named, sources: [named.sources[0], { ...named.sources[1], label: ' ' }] }, TABLES)).toBeNull();
        expect(canAddSource({ ...named, sources: [sourceOn(BOOKS), sourceOn(CRM), sourceOn(IDS)] })).toBe(true);
        expect(canAddSource({ ...named, sources: [sourceOn(BOOKS), sourceOn(CRM), sourceOn(IDS), sourceOn(BOOKS)] })).toBe(false);
    });
});

describe('KeyMapPanel', () => {
    it('asks for a name before it counts anything', () => {
        const api = fakeApi();
        renderWithClient(<KeyMapPanel appId="app-1" tables={TABLES} api={api} onClose={vi.fn()} onMade={vi.fn()} />);
        expect(screen.getByText('Pick a table, a key and a label for every source, and a name.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Make the table' })).toBeDisabled();
        expect(api.keyMapPreview).not.toHaveBeenCalled();
    });

    it('counts things, things in several sources and rows without a key, and sends what was chosen', async () => {
        const api = fakeApi();
        const onMade = vi.fn();
        renderWithClient(<KeyMapPanel appId="app-1" tables={TABLES} api={api} onClose={vi.fn()} onMade={onMade} />);
        await userEvent.type(screen.getByLabelText('Name'), 'Customers');
        await screen.findByText('5 rows in the new table; 2 are in more than one source');
        expect(screen.getByText('Only in Accounts: 2')).toBeInTheDocument();
        expect(screen.getByText('1 rows have no key: they go under the Unknown row.')).toBeInTheDocument();
        await userEvent.click(screen.getByLabelText('exactly the same'));
        await waitFor(() => expect(api.keyMapPreview).toHaveBeenLastCalledWith('app-1', expect.objectContaining({ match: 'same' })));
        await userEvent.click(screen.getByRole('button', { name: 'Make the table' }));
        await waitFor(() => expect(api.keyMap).toHaveBeenCalledWith('app-1', {
            name: 'Customers', columns: [], match: 'same', unknown: 'Unknown',
            sources: [{ table: 'tbl_raw010', key: 'debtor_no', label: 'Debtors' }, { table: 'tbl_raw011', key: 'account', label: 'Accounts' }],
        }));
        await waitFor(() => expect(onMade).toHaveBeenCalledWith('tbl_mod099'));
    });

    it('shows the refusal of the server instead of numbers', async () => {
        const api = fakeApi({ ...PREVIEW, errors: ['A source key column is unknown.'] });
        renderWithClient(<KeyMapPanel appId="app-1" tables={TABLES} api={api} onClose={vi.fn()} onMade={vi.fn()} />);
        await userEvent.type(screen.getByLabelText('Name'), 'Customers');
        await screen.findByText('A source key column is unknown.');
        expect(screen.getByRole('button', { name: 'Make the table' })).toBeDisabled();
    });
});
