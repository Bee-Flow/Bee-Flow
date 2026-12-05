/** The Skill store against canned answers: tabs, search, Make a copy and Add to agent. */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { renderWithProviders } from '@/shared/testing/renderWithProviders';
import { ToastProvider } from '@/shared/ui';

import { SkillStoreScreen } from './SkillStoreScreen';

jest.setTimeout(30_000);

const mockPush = jest.fn();
jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').expoRouter(() => mockPush));
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('@/core/auth/AuthProvider', () => ({ useAuth: () => ({ user: { id: 'u1', isAdmin: false } }) }));
jest.mock('@/core/access', () => ({ useHasPermission: () => true, useHasAnyPermission: () => true }));

const ANSWERS: Record<string, unknown> = {
    '/api/skills': [
        { id: 'a', userId: 'u2', name: 'Alpha', description: 'First', category: 'Sales' },
        { id: 'b', userId: 'u1', name: 'Beta', description: 'Second' },
    ],
    '/api/skills/store-stats': { stats: { a: { uses: 5, lastUsedByMeAt: null }, b: { uses: 9, lastUsedByMeAt: null } } },
    '/agents': [{ id: 'ag1', name: 'Helper', owner_id: 'u1' }],
    '/agents/ag1': { can_edit: true, rev: 2, config: {} },
};

beforeEach(() => {
    jest.resetAllMocks();
    (api.get as jest.Mock).mockImplementation((path: string) => Promise.resolve(ANSWERS[path] ?? null));
});

const render = () => renderWithProviders(<ToastProvider><SkillStoreScreen /></ToastProvider>);

describe('SkillStoreScreen', () => {
    it('shows the popular skills, most used first, and a tab per category', async () => {
        await render();
        await screen.findByText('Beta');
        const names = screen.getAllByText(/^(Alpha|Beta)$/).map((n) => n.props.children);
        expect(names).toEqual(['Beta', 'Alpha']);
        await fireEvent.press(screen.getByText('Sales'));
        expect(screen.queryByText('Beta')).toBeNull();
        expect(screen.getByText('Alpha')).toBeTruthy();
    });

    it('makes a copy of a skill that is not yours and opens it', async () => {
        (api.post as jest.Mock).mockResolvedValue({ id: 'new' });
        await render();
        await fireEvent.press(await screen.findByText('Alpha'));
        await fireEvent.press(await screen.findByText('Make a copy'));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/skills/a/copy', { name: 'Alpha (copy)' }, { retry: false }));
        await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/skills/new'));
    });

    it('offers no copy of your own skill, and adds a skill to your agent', async () => {
        (api.put as jest.Mock).mockResolvedValue({});
        await render();
        await fireEvent.press(await screen.findByText('Beta'));
        expect(screen.queryByText('Make a copy')).toBeNull();
        await fireEvent.press(await screen.findByText('Add to agent'));
        await fireEvent.press(await screen.findByText('Helper'));
        await waitFor(() => expect(api.put).toHaveBeenCalledWith('/agents/ag1', { config: { attachedSkillIds: ['b'] }, baseVersion: 2 }, { retry: false }));
    });
});
