/**
 * People on a task: Share lists colleagues by name, adds one as Can see, says before it moves Can answer away from
 * someone, and stops sharing; Give it away says what happens, hands it over only once confirmed, and goes back.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { PeopleSection } from './PeopleSection';

jest.setTimeout(60_000);

const mockBack = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: mockBack, navigate: jest.fn() }) }));
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

const COLLEAGUES = { colleagues: [{ id: 'u1', name: 'Ann' }, { id: 'u2', name: 'Bo' }, { id: 'u3', name: 'Cy' }], dropsStart: true };
const SHARES = { shares: [{ userId: 'u1', role: 'approver', name: 'Ann' }, { userId: 'u2', role: 'viewer', name: 'Bo' }] };

beforeEach(() => {
    jest.clearAllMocks();
    (api.get as jest.Mock).mockImplementation((path: string) =>
        Promise.resolve(path === '/api/cowork/c1/shares' ? SHARES : path === '/api/cowork/c1/hand-over/colleagues' ? COLLEAGUES : null),
    );
    (api.put as jest.Mock).mockImplementation((_path: string, body: { shares: unknown[] }) => Promise.resolve({ shares: body.shares }));
});

const draw = () => renderScreen(<PeopleSection id="c1" title="Weekly digest" />);

describe('PeopleSection', () => {
    it('says with whom it is shared, and shares it with one more colleague', async () => {
        await draw();
        expect(await screen.findByText('Ann, Bo')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('cowork-people-share'));
        await fireEvent.press(await screen.findByTestId('cowork-share-add-u3'));
        const grants = [{ userId: 'u1', role: 'approver' }, { userId: 'u2', role: 'viewer' }];
        await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/cowork/c1/shares', { shares: [...grants, { userId: 'u3', role: 'viewer' }], expected: grants }));
    });

    it('says first that the one who answered keeps Can see', async () => {
        await draw();
        await fireEvent.press(await screen.findByTestId('cowork-people-share'));
        await screen.findByTestId('cowork-share-u2');
        const answer = screen.getAllByLabelText('Can answer');
        await fireEvent.press(answer[answer.length - 1]!);
        expect(await screen.findByText('After confirmation, Bo will answer assignment questions. Ann will keep view access.')).toBeTruthy();
        expect(api.put).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('cowork-share-replace-confirm'));
        await waitFor(() =>
            expect(api.put).toHaveBeenCalledWith('/api/cowork/c1/shares', {
                shares: [{ userId: 'u1', role: 'viewer' }, { userId: 'u2', role: 'approver' }],
                expected: [{ userId: 'u1', role: 'approver' }, { userId: 'u2', role: 'viewer' }],
            }),
        );
    });

    it('stops sharing with a colleague', async () => {
        await draw();
        await fireEvent.press(await screen.findByTestId('cowork-people-share'));
        await fireEvent.press(await screen.findByTestId('cowork-share-stop-u1'));
        await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/cowork/c1/shares', expect.objectContaining({ shares: [{ userId: 'u2', role: 'viewer' }] })));
    });

    it('gives it away only once confirmed, says what does not go along, and goes back', async () => {
        (api.post as jest.Mock).mockResolvedValue({ itemId: 'n1' });
        await draw();
        await fireEvent.press(await screen.findByTestId('cowork-people-give'));
        await fireEvent.press(await screen.findByTestId('cowork-give-to-u3'));
        expect(screen.getByText("Give 'Weekly digest' to Cy? Cy gets a paused copy and approves its steps first. The assignment leaves your list, with its runs.")).toBeTruthy();
        expect(screen.getByText('How it starts does not go along: the new owner chooses that.')).toBeTruthy();
        expect(api.post).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByTestId('cowork-give-go'));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/hand-over', { toUserId: 'u3' }));
        await waitFor(() => expect(mockBack).toHaveBeenCalled());
    });
});
