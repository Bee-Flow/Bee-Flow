/**
 * Start from a template: the organisation's templates with their brief, a note on one without a plan, and "Add to my
 * cowork", which starts the task and opens it. An empty list says how one is made.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { TemplatesSheet } from './TemplatesSheet';

jest.setTimeout(60_000);

const mockPush = jest.fn();
jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').expoRouter(() => mockPush));
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

const TEMPLATES = {
    templates: [
        { id: 't1', title: 'Weekly digest', brief: 'Summarise the week.', repeatInterval: 'weekly', hasPlan: true, mine: false },
        { id: 't2', title: 'Late orders', brief: 'Check the late orders.', repeatInterval: 'daily', hasPlan: false, mine: true },
    ],
};

beforeEach(() => jest.clearAllMocks());

describe('TemplatesSheet', () => {
    it('lists the templates and starts a task from one, then opens it', async () => {
        (api.get as jest.Mock).mockResolvedValue(TEMPLATES);
        (api.post as jest.Mock).mockResolvedValue({ item: { id: 'c9' }, planAttached: true, findings: [] });
        const onClose = jest.fn();
        await renderScreen(<TemplatesSheet visible onClose={onClose} />);
        expect(await screen.findByText('Summarise the week.')).toBeTruthy();
        expect(screen.getByText('No plan: it runs as a brief, with the apps you give it.')).toBeTruthy();
        await fireEvent.press(screen.getByTestId('cowork-template-add-t1'));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/templates/t1/use', {}));
        await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/cowork/c9'));
        expect(onClose).toHaveBeenCalled();
    });

    it('says how a template is made when there are none', async () => {
        (api.get as jest.Mock).mockResolvedValue({ templates: [] });
        await renderScreen(<TemplatesSheet visible onClose={jest.fn()} />);
        expect(await screen.findByText('Your organisation has no templates yet. Save one from the settings of a cowork.')).toBeTruthy();
    });
});
