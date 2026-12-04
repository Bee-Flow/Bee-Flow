import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import LogicView from './LogicView';

/** The run log answers with an empty list: these tests are about which tabs the view shows. */
function serveEmptyRuns() {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ runs: [], nextCursor: null, retentionDays: 30 }), { headers: { 'Content-Type': 'application/json' } })));
}

afterEach(() => vi.unstubAllGlobals());

describe('<LogicView>', () => {
    it('has the Logic and Runs tabs, starting on the logic table', () => {
        serveEmptyRuns();
        renderWithClient(<LogicView appId="app1" actionIds={[]} logic={<div>logic-table</div>} />);
        expect(screen.getByRole('radio', { name: 'Logic' })).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'Runs' })).toBeInTheDocument();
        expect(screen.getByText('logic-table')).toBeInTheDocument();
    });

    it('runs-only mode shows the run log with no tabs and no logic table', async () => {
        serveEmptyRuns();
        renderWithClient(<LogicView appId="app1" actionIds={[]} logic={<div>logic-table</div>} runsOnly />);
        expect(screen.queryByRole('radio', { name: 'Logic' })).not.toBeInTheDocument();
        expect(screen.queryByText('logic-table')).not.toBeInTheDocument();
        await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    });
});
