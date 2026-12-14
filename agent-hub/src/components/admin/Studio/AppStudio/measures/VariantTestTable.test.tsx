import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import VariantTestTable from './VariantTestTable';

/**
 * The test table right after the first measure of an app is saved: the calendar that save made is still being
 * built, so the read answers "calendar_building". The table says it is counting and fills once the calendar is
 * there, instead of saying the numbers could not be counted.
 */

const MEASURE = { key: 'omzet', name: 'Omzet', table: 'facturen', agg: { fn: 'sum' as const, field: 'bedrag' }, dateField: 'datum' };
const MODEL = { calendar: { timeZone: 'Europe/Amsterdam' }, measures: [MEASURE] };
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

afterEach(() => vi.restoreAllMocks());

describe('VariantTestTable', () => {
    it('waits while the calendar is being built and then shows the months', async () => {
        const fetchSpy = vi.spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(json({ results: [{ id: 'table', ok: false, status: 409, code: 'calendar_building', error: 'The app\'s calendar is being built; this report reads it in a moment.' }] }))
            .mockResolvedValue(json({ results: [{ id: 'table', ok: true, data: { columns: [], rows: [{ month: '2026-11', omzet: 1200 }] } }] }));
        renderWithClient(<VariantTestTable appId="app-1" measure={MEASURE} model={MODEL} variants={[]} onDrill={() => {}} />);
        await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
        expect(await screen.findByText('Counting…')).toBeInTheDocument();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(await screen.findByTestId('variant-cell', undefined, { timeout: 4000 })).toHaveTextContent('1,200');
        expect(screen.queryByRole('alert')).toBeNull();
    });
});
