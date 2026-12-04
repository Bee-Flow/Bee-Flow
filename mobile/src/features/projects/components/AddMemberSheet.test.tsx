/**
 * Inviting someone into a project searches the project's own organisation
 * (GET /api/projects/:id/principals), never the administrators' directory,
 * never offers a raw id field, and never shows an e-mail address — not even
 * one a payload carried by mistake. Someone the server will not let invite
 * is told to ask the owner.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { ApiError, api } from '@/core/api/client';
import { renderWithProviders } from '@/shared/testing/renderWithProviders';

import { AddMemberSheet } from './AddMemberSheet';

jest.setTimeout(30_000);

jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

const PRINCIPALS = {
    users: [
        { id: 'u7', name: 'Ann de Vries', email: 'ann@example.test', avatar: null },
        { id: 'u2', name: 'Annet Already', avatar: null },
    ],
    groups: [{ id: 'g1', name: 'Anniversaries', memberCount: 3 }],
};

async function draw() {
    const onClose = jest.fn();
    await renderWithProviders(
        <AddMemberSheet projectId="p1" visible taken={new Set(['user:me', 'user:u2'])} onClose={onClose} />,
    );
    return { onClose };
}

beforeEach(() => {
    jest.clearAllMocks();
    (api.get as jest.Mock).mockImplementation((path: string) => {
        if (path === '/api/projects/p1/principals') return Promise.resolve(PRINCIPALS);
        if (path.startsWith('/auth/')) return Promise.resolve([{ id: 'u9', email: 'bob@example.test' }]);
        return Promise.resolve(null);
    });
});

describe('AddMemberSheet', () => {
    it('searches the project people by name, without the directory, an id field or an address', async () => {
        await draw();
        expect(screen.queryByPlaceholderText('00000000-0000-0000-0000-000000000000')).toBeNull();
        expect(screen.getByText('Type at least 2 characters')).toBeTruthy();

        await fireEvent.changeText(screen.getByPlaceholderText('Type a name…'), 'an');
        expect(await screen.findByText('Ann de Vries')).toBeTruthy();
        expect(screen.getByText('Anniversaries')).toBeTruthy();
        expect(screen.getByLabelText('Anniversaries').props.accessibilityHint).toBe('group · 3 people');
        // Already on the project: not offered again.
        expect(screen.queryByText('Annet Already')).toBeNull();
        expect(screen.queryByText(/@example\.test/)).toBeNull();

        expect(api.get).toHaveBeenCalledWith('/api/projects/p1/principals', expect.objectContaining({ query: { q: 'an' } }));
        expect((api.get as jest.Mock).mock.calls.some(([path]) => String(path).startsWith('/auth/'))).toBe(false);
    });

    it('invites the chosen person as an editor unless Viewer is chosen', async () => {
        (api.post as jest.Mock).mockResolvedValue({ shareId: 's9', shares: [] });
        const { onClose } = await draw();
        await fireEvent.changeText(screen.getByPlaceholderText('Type a name…'), 'ann');
        await fireEvent.press(await screen.findByText('Ann de Vries'));
        await fireEvent.press(screen.getByText('Invite'));
        await waitFor(() => expect(onClose).toHaveBeenCalled());
        expect(api.post).toHaveBeenCalledWith('/api/projects/p1/share', {
            sharedWithType: 'user',
            sharedWithId: 'u7',
            permission: 'editor',
        });
    });

    it('tells someone who may not invite to ask the owner', async () => {
        (api.get as jest.Mock).mockRejectedValue(new ApiError('Forbidden', { status: 403 }));
        await draw();
        await fireEvent.changeText(screen.getByPlaceholderText('Type a name…'), 'an');
        expect(await screen.findByText('Ask the owner to invite people.')).toBeTruthy();
    });
});
