/**
 * A task's desk: nothing for a task on no desk; an invitation is accepted (saying how its start went) or declined; on
 * a desk the owner sends each result to the colleague's task that asks for it, or stops that, chooses which role
 * decides its questions, and takes it off the desk only once confirmed.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { DeskSection } from './DeskSection';

jest.setTimeout(60_000);
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

const INVITED = { desk: { id: 'd1', name: 'Orders', accepted: false, deskRole: null, invitedBy: 'Ann', plannedAfter: { id: 'a1', title: 'Collect orders', ownerName: 'Ann' } } };
const ON_DESK = { desk: { id: 'd1', name: 'Orders', accepted: true, deskRole: null, invitedBy: null, plannedAfter: null } };
const VIEW = {
    desk: { id: 'd1', name: 'Orders', isOwner: false, ownerName: 'Ann' },
    members: [
        { scheduleId: 'c1', title: 'Digest', ownerName: 'Me', mine: true, accepted: true, after: null, deskRole: null, handOff: null, decidesHandOff: false },
        { scheduleId: 'f1', title: 'Invoice', ownerName: 'Bo', mine: false, accepted: true, after: 'c1', deskRole: null, handOff: 'waiting', decidesHandOff: true },
        { scheduleId: 'f2', title: 'Archive', ownerName: 'Cy', mine: false, accepted: true, after: 'c1', deskRole: null, handOff: 'allowed', decidesHandOff: true },
    ],
    roles: [{ role: 'Finance', holderId: 'u2', holderName: 'Bo' }],
    colleagues: [],
};

function serve(itemDesk: unknown) {
    (api.get as jest.Mock).mockImplementation((path: string) => Promise.resolve(path === '/api/cowork/c1/desk' ? itemDesk : path === '/api/cowork/desks/d1' ? VIEW : null));
}

beforeEach(() => jest.clearAllMocks());

const draw = () => renderScreen(<DeskSection id="c1" title="Digest" />);

describe('DeskSection', () => {
    it('shows nothing for a task on no desk', async () => {
        serve({ desk: null });
        await draw();
        await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/cowork/c1/desk', expect.anything()));
        expect(screen.queryByText('Work on this together')).toBeNull();
    });

    it('accepts an invitation with the start it carries, and says how that went', async () => {
        serve(INVITED);
        (api.post as jest.Mock).mockResolvedValue({ plannedStart: { afterTitle: 'Collect orders', applied: true, reason: null } });
        await draw();
        expect(await screen.findByText('Ann invited this assignment to the desk “Orders”')).toBeTruthy();
        expect(screen.getByText('Accept, and start "Digest" after Ann\'s "Collect orders"')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('cowork-desk-accept'));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/desks/d1/members/c1/accept', {}));
        expect(await screen.findByText('Accepted. It starts after "Collect orders" now.')).toBeTruthy();
    });

    it('declines an invitation', async () => {
        serve(INVITED);
        await draw();
        await fireEvent.press(await screen.findByTestId('cowork-desk-decline'));
        await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/api/cowork/desks/d1/members/c1'));
    });

    it('sends each result to a colleague who asks, and stops sending to another', async () => {
        serve(ON_DESK);
        await draw();
        expect(await screen.findByText("Bo's assignment 'Invoice' asks for each result of this assignment.")).toBeTruthy();
        expect(screen.getByText("Each result goes to Cy's assignment 'Archive'.")).toBeTruthy();
        await fireEvent.press(screen.getByTestId('cowork-desk-allow-f1'));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/desks/d1/members/f1/hand-off', {}));
        await fireEvent.press(screen.getByTestId('cowork-desk-withdraw-f2'));
        await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/api/cowork/desks/d1/members/f2/hand-off'));
    });

    it('chooses the role that decides its questions', async () => {
        serve(ON_DESK);
        await draw();
        await fireEvent.press(await screen.findByTestId('cowork-desk-role-Finance'));
        await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/cowork/desks/d1/members/c1', { deskRole: 'Finance' }));
    });

    it('takes it off the desk only once confirmed', async () => {
        serve(ON_DESK);
        await draw();
        await fireEvent.press(await screen.findByTestId('cowork-desk-leave'));
        expect(await screen.findByText('It leaves the desk “Orders”. Colleagues’ assignments no longer get its results.')).toBeTruthy();
        expect(api.delete).not.toHaveBeenCalled();
        const buttons = screen.getAllByLabelText('Take it off the desk');
        await fireEvent.press(buttons[buttons.length - 1]!);
        await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/api/cowork/desks/d1/members/c1'));
    });
});
