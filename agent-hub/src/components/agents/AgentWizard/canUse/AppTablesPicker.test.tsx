/**
 * The app-table picker: ticking a table of an app writes `config.tools.appTables` on "Apply",
 * and leaves every other section of the tools config alone. The lists come from the query
 * cache, seeded here, so nothing goes over the network.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, afterEach } from 'vitest';
import AppTablesPicker from './AppTablesPicker';
import type { TranslateParams } from '@/hooks/useTranslation';
import type { ReactNode } from 'react';

const t = (key: string, fallback?: string | TranslateParams) => (typeof fallback === 'string' ? fallback : key);

function withCache(children: ReactNode) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['agentWizard', 'studioApps'], [{ id: 'app-1', name: 'Pricing' }]);
    client.setQueryData(['agentWizard', 'studioAppTables', 'app-1'], [{ id: 'tbl_a', name: 'Price list' }, { id: 'tbl_b', name: 'Suppliers' }]);
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

afterEach(() => cleanup());

describe('AppTablesPicker', () => {
    it('writes the ticked table to config.tools.appTables on Apply and keeps the rest', async () => {
        const user = userEvent.setup();
        const onCommit = vi.fn();
        const onClose = vi.fn();
        const toolsConfig = { gmail: { actions: ['gmail_search'] } };
        render(withCache(<AppTablesPicker t={t} toolsConfig={toolsConfig} onCommit={onCommit} onClose={onClose} />));
        await user.click(screen.getByText('Pricing'));
        const boxes = screen.getAllByTestId('agent-app-tables-table');
        expect(boxes).toHaveLength(2);
        await user.click(boxes[0]);
        await user.click(screen.getByTestId('agent-app-tables-apply'));
        expect(onCommit).toHaveBeenCalledWith({
            gmail: { actions: ['gmail_search'] },
            appTables: { 'app-1/tbl_a': { scope: 'all', columns: '*' } },
        });
        expect(onClose).toHaveBeenCalled();
    });

    it('opens with the granted tables ticked, and unticking removes the grant', async () => {
        const user = userEvent.setup();
        const onCommit = vi.fn();
        const toolsConfig = { appTables: { 'app-1/tbl_b': { scope: 'all', columns: '*' } } };
        render(withCache(<AppTablesPicker t={t} toolsConfig={toolsConfig} onCommit={onCommit} onClose={() => {}} />));
        await user.click(screen.getByText('Pricing'));
        const boxes = screen.getAllByTestId('agent-app-tables-table') as HTMLInputElement[];
        expect(boxes.map(b => b.checked)).toEqual([false, true]);
        await user.click(boxes[1]);
        await user.click(screen.getByTestId('agent-app-tables-apply'));
        expect(onCommit).toHaveBeenCalledWith({});
    });

    it('read-only: no Apply', async () => {
        render(withCache(<AppTablesPicker t={t} ro toolsConfig={{}} onCommit={() => {}} onClose={() => {}} />));
        expect(screen.queryByTestId('agent-app-tables-apply')).toBeNull();
    });
});
