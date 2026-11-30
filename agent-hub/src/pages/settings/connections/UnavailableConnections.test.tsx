import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

    it('names each system with what it does and the contact who can switch it on', async () => {
        serve('IT desk, ext. 200');
        render(withQueryClient(<UnavailableConnections systems={['microsoft', 'google']} />));
        expect(await screen.findByText('Only IT desk, ext. 200 can switch these on for you.')).toBeInTheDocument();
        expect(screen.getByText('Outlook, Teams and Microsoft 365')).toBeInTheDocument();
        expect(screen.getByText('Gmail and Google Workspace')).toBeInTheDocument();
        expect(screen.queryByTestId('connection-unavailable-nextcloud')).toBeNull();
    });

    it('names the administrator when no contact is set, and offers to ask', async () => {
        serve(null);
        const writeText = vi.fn().mockResolvedValue(undefined);
        vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
        const { rerender } = render(withQueryClient(<UnavailableConnections systems={['microsoft']} />));
        expect(await screen.findByText("Your organisation's administrator can switch these on for you.")).toBeInTheDocument();
        await userEvent.click(screen.getByTestId('connection-ask-microsoft'));
        expect(writeText).toHaveBeenCalledOnce();
        expect(await screen.findByText('The request is copied. Send it to your administrator.')).toBeInTheDocument();
        rerender(withQueryClient(<UnavailableConnections systems={[]} />));
        expect(screen.queryByTestId('connections-unavailable')).toBeNull();
    });
});
