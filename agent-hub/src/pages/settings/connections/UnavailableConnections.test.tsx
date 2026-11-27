import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeFakeApi } from '@/components/projects/workspace/workspaceTestApi';
import { withQueryClient } from '@/test/queryWrapper';
import { IntegrationRow } from '../IntegrationPrimitives';
import UnavailableConnections from './UnavailableConnections';

// Settings → Connections: every tile says where it stands, and a member who
// cannot connect a main system is told who can switch it on.
afterEach(() => { vi.unstubAllGlobals(); });

describe('a Connections tile', () => {
    it('says Connected, Not connected or Managed by your organisation', () => {
        const { rerender } = render(<IntegrationRow icon={null} name="Nextcloud" description="Lets Bee read the files you choose from Nextcloud." connected />);
        expect(screen.getByTestId('connection-state')).toHaveTextContent('Connected');
        rerender(<IntegrationRow icon={null} name="Nextcloud" description="d" connected={false} />);
        expect(screen.getByTestId('connection-state')).toHaveTextContent('Not connected');
        rerender(<IntegrationRow icon={null} name="Nextcloud" description="d" connected managed />);
        expect(screen.getByTestId('connection-state')).toHaveTextContent('Managed by your organisation');
        expect(screen.getByText('d')).toBeInTheDocument();
    });
});

describe('UnavailableConnections', () => {
    const serve = (contact: string | null) => {
        const api = makeFakeApi({ 'GET /ai/help-contact': { contact } });
        vi.stubGlobal('fetch', vi.fn(api.fetchImpl));
    };

    it('names the organisation\'s contact as the one who can switch them on', async () => {
        serve('IT desk, ext. 200');
        render(withQueryClient(<UnavailableConnections systems={['Microsoft 365', 'Google Workspace']} />));
        expect(await screen.findByText('Microsoft 365, Google Workspace. Ask IT desk, ext. 200 to switch this on for you.')).toBeInTheDocument();
    });

    it('names the administrator when no contact is set, and draws nothing without systems', async () => {
        serve(null);
        const { rerender } = render(withQueryClient(<UnavailableConnections systems={['Microsoft 365']} />));
        expect(await screen.findByText("Microsoft 365. Your organisation's administrator can switch this on for you.")).toBeInTheDocument();
        rerender(withQueryClient(<UnavailableConnections systems={[]} />));
        expect(screen.queryByTestId('connections-unavailable')).toBeNull();
    });
});
