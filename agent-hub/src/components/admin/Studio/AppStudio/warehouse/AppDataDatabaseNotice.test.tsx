import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@/test/render';
import type { AppDataDatabaseStatus } from '@/api/appDataDatabase';
import AppDataDatabaseNotice from './AppDataDatabaseNotice';

/**
 * The platform admin's notices about where App Studio keeps app data: the warning above 20 GB of
 * warehouse data in the core database, an app database that does not answer, and nothing at all
 * while all is well or when the status cannot be read. The api is handed in.
 */

const GIB = 1024 * 1024 * 1024;
const STATUS = (over: Partial<AppDataDatabaseStatus> = {}): AppDataDatabaseStatus => ({
    separate: false, reachable: true, moving: false, apps: { core: 3, app: 0, failed: 0 },
    warehouseBytesOnCore: 2 * GIB, warnBytes: 20 * GIB, warn: false, role: null, roleWarning: false, modelTablesAllowed: true, ...over,
});
const apiOf = (status: AppDataDatabaseStatus) => ({ status: vi.fn(async () => status) });

describe('AppDataDatabaseNotice', () => {
    it('warns above 20 GB of warehouse data in the core database, with the size and the setting to use', async () => {
        renderWithClient(<AppDataDatabaseNotice api={apiOf(STATUS({ warehouseBytesOnCore: 21 * GIB, warn: true }))} />);
        const notice = await screen.findByRole('status');
        expect(notice.textContent).toContain('21.00 GB');
        expect(notice.textContent).toContain('20.00 GB');
        expect(notice.textContent).toContain('STUDIO_APP_DATABASE_URL');
    });

    it('says when the app database does not answer, and when apps could not be moved', async () => {
        renderWithClient(<AppDataDatabaseNotice api={apiOf(STATUS({ separate: true, reachable: false, apps: { core: 2, app: 5, failed: 2 } }))} />);
        const lines = await screen.findAllByRole('status');
        expect(lines.map((l) => l.textContent)).toEqual([
            expect.stringContaining('does not answer'),
            expect.stringContaining('2 apps could not be moved'),
        ]);
    });

    it('draws nothing while all is well, nor when the status cannot be read', async () => {
        const quiet = apiOf(STATUS());
        const { container } = renderWithClient(<AppDataDatabaseNotice api={quiet} />);
        await waitFor(() => expect(quiet.status).toHaveBeenCalled());
        expect(container.textContent).toBe('');

        const broken = { status: vi.fn(async () => { throw new Error('HTTP 404'); }) };
        const other = renderWithClient(<AppDataDatabaseNotice api={broken} />);
        await waitFor(() => expect(broken.status).toHaveBeenCalled());
        expect(other.container.textContent).toBe('');
    });
});
