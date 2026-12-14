import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import type { LinkCheck, LinksApi } from '@/api/studioWarehouseLinks';
import type { ModelTablesApi } from '@/api/studioWarehouseModels';
import toast from '@/components/shared/Toast';
import { ApiError } from '@/api/client';
import LinkPanel, { unmatchedText } from './LinkPanel';
import { LIST, modelApi, TABLE } from './modelTables.testkit';

/**
 * The link panel of a model table: the links it has, and a new one checked before it is saved (the counts,
 * the values without a match unless a column holds personal data, a tidy-up offered as a proposal).
 */

const LINES = TABLE({ id: 'tbl_mod001', name: 'Sales lines', fields: [{ key: 'region_code', name: 'Region code', type: 'text' }, { key: 'amount', name: 'Amount', type: 'number' }] });
const REGIONS = TABLE({ id: 'tbl_mod002', key: 'regions', name: 'Regions', steps: [{ kind: 'from', body: 'tbl_raw002' }], fields: [{ key: 'code', name: 'Code', type: 'text' }, { key: 'region', name: 'Region', type: 'text' }] });
const VIEW = LIST({ tables: [LINES, REGIONS] });

const RESULT = (over: Partial<LinkCheck> = {}): LinkCheck => ({
    rows: 120, matched: 100, unmatched: 20, empty: 4, targetRows: 12, duplicateKeys: 1, oneToOne: false,
    tidy: null, sample: [{ value: 'nl-n', rows: 9 }, { value: 'XX', rows: 7 }], personal: false, ...over,
});

function linksOf(result: LinkCheck): LinksApi {
    return {
        check: vi.fn(async () => result),
        save: vi.fn(async () => ({ tableId: 'tbl_mod001', field: 'region_code', linked: true })),
        remove: vi.fn(async () => ({ tableId: 'tbl_mod001', field: 'region_code', linked: false })),
    };
}

async function chooseAndCheck(user: ReturnType<typeof userEvent.setup>) {
    await user.selectOptions(screen.getByRole('combobox', { name: 'Column here' }), 'region_code');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Other table' }), 'tbl_mod002');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Column there' }), 'code');
    await user.click(screen.getByRole('button', { name: 'Check' }));
    return screen.findByTestId('link-check');
}

describe('LinkPanel', () => {
    it('checks a new link, shows the counts and the values without a match, and saves it', async () => {
        const user = userEvent.setup();
        const links = linksOf(RESULT());
        renderWithClient(<LinkPanel api={modelApi(VIEW) as unknown as ModelTablesApi} appId="app-1" view={VIEW} table={LINES} links={links} />);
        const result = await chooseAndCheck(user);
        expect(links.check).toHaveBeenCalledWith('app-1', 'tbl_mod001', { field: 'region_code', toTable: 'tbl_mod002', toField: 'code' });
        expect(within(result).getByText('100 of 120 rows find a row in Regions.')).toBeInTheDocument();
        expect(within(result).getByText('20 rows find none (4 of them are empty): a split by a column of Regions counts them under Unknown.')).toBeInTheDocument();
        expect(within(result).getByText('1 values occur more than once in Code of Regions: the link reads one of those rows.')).toBeInTheDocument();
        expect(within(screen.getByTestId('link-sample')).getByText('nl-n')).toBeInTheDocument();
        await user.click(within(result).getByRole('button', { name: 'Save link' }));
        await waitFor(() => expect(links.save).toHaveBeenCalledWith('app-1', 'tbl_mod001', { field: 'region_code', toTable: 'tbl_mod002', toField: 'code' }));
    });

    it('shows only the counts when a column holds personal data', async () => {
        const user = userEvent.setup();
        renderWithClient(<LinkPanel api={modelApi(VIEW) as unknown as ModelTablesApi} appId="app-1" view={VIEW} table={LINES} links={linksOf(RESULT({ sample: null, personal: true }))} />);
        const result = await chooseAndCheck(user);
        expect(within(result).getByText(/are not shown: one of the columns holds personal data/)).toBeInTheDocument();
        expect(screen.queryByTestId('link-sample')).toBeNull();
    });

    it('offers the tidy-up as a proposal and adds the derived column to the recipe only when asked', async () => {
        const user = userEvent.setup();
        const api = modelApi(VIEW) as unknown as ModelTablesApi;
        const tidy = { matched: 118, otherSide: false, steps: [{ tableId: 'tbl_mod001', column: 'region_code_tidy', step: { derive: { region_code_tidy: 'upper(trim(region_code))' } } }] };
        renderWithClient(<LinkPanel api={api} appId="app-1" view={VIEW} table={LINES} links={linksOf(RESULT({ tidy }))} />);
        await chooseAndCheck(user);
        const proposal = screen.getByTestId('link-tidy');
        expect(within(proposal).getByText(/118 rows would find a row/)).toBeInTheDocument();
        expect(within(proposal).getByText('Add the column region_code_tidy to Sales lines.')).toBeInTheDocument();
        expect(api.setRecipe).not.toHaveBeenCalled();
        await user.click(within(proposal).getByRole('button', { name: 'Add the tidy column' }));
        await waitFor(() => expect(api.setRecipe).toHaveBeenCalledWith('app-1', 'tbl_mod001', [{ from: 'tbl_raw001' }, { derive: { region_code_tidy: 'upper(trim(region_code))' } }]));
    });

    it('lists the links the table has and removes one', async () => {
        const user = userEvent.setup();
        const linked = TABLE({ ...LINES, fields: [{ key: 'region_code', name: 'Region code', type: 'relation', link: { table: 'tbl_mod002', on: 'code' } } as LINES_FIELD, LINES.fields[1]] });
        const links = linksOf(RESULT());
        renderWithClient(<LinkPanel api={modelApi(VIEW) as unknown as ModelTablesApi} appId="app-1" view={LIST({ tables: [linked, REGIONS] })} table={linked} links={links} />);
        expect(screen.getByText('Region code → Regions, Code')).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Remove' }));
        await waitFor(() => expect(links.remove).toHaveBeenCalledWith('app-1', 'tbl_mod001', 'region_code'));
    });

    it('counts one row as one: "1 row", "1 of them is empty"', () => {
        const t = (_k: string, fallback: string, v?: Record<string, unknown>) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(v?.[k] ?? ''));
        expect(unmatchedText({ unmatched: 1, empty: 0 }, 'Regions', t)).toMatch(/^1 row finds none: .* counts it under Unknown\.$/);
        expect(unmatchedText({ unmatched: 1, empty: 1 }, 'Regions', t)).toMatch(/^1 row finds none, and it is empty/);
        expect(unmatchedText({ unmatched: 5, empty: 1 }, 'Regions', t)).toMatch(/^5 rows find none \(1 of them is empty\)/);
        expect(unmatchedText({ unmatched: 5, empty: 2 }, 'Regions', t)).toMatch(/^5 rows find none \(2 of them are empty\)/);
    });

    it('a refused save says why in its toast', async () => {
        const links = linksOf(RESULT({ sample: [{ value: 'XX', rows: 1 }] }));
        vi.mocked(links.save).mockRejectedValueOnce(new ApiError('The column lines.region_code cannot change from text to relation in place.', { status: 422, body: { details: { errors: [] } } }));
        const error = vi.spyOn(toast, 'error');
        const user = userEvent.setup();
        renderWithClient(<LinkPanel api={modelApi(VIEW) as unknown as ModelTablesApi} appId="app-1" view={VIEW} table={LINES} links={links} />);
        const check = await chooseAndCheck(user);
        expect(within(check).getByText('1 row')).toBeInTheDocument();
        await user.click(within(check).getByRole('button', { name: 'Save link' }));
        await waitFor(() => expect(error).toHaveBeenCalledWith('The link could not be saved. The column lines.region_code cannot change from text to relation in place.'));
    });
});

type LINES_FIELD = (typeof LINES.fields)[number];
