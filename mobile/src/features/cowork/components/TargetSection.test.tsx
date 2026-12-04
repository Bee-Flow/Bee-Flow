/**
 * A task's target on its screen: saving a sentence has Cowork draft the check, the check is approved with the
 * fingerprint that was read, and removing the target asks first.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { TargetSection } from './TargetSection';

jest.setTimeout(60_000);
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

const FP = 'f'.repeat(64);
const GOAL = { sentence: 'Answer every supplier mail', targetPercent: 90, check: { readsOnly: true, fingerprint: FP, steps: [] }, approved: null, upToDate: false, count: null };

beforeEach(() => jest.clearAllMocks());

describe('TargetSection', () => {
    it('saves a new target and has Cowork draft its check', async () => {
        (api.get as jest.Mock).mockResolvedValue({ goal: null });
        (api.put as jest.Mock).mockResolvedValue({ goal: { ...GOAL, check: null } });
        (api.post as jest.Mock).mockResolvedValue({ summary: '', goal: GOAL });
        await renderScreen(<TargetSection scheduleId="c1" />);
        await fireEvent.changeText(screen.getByTestId('cowork-target-sentence'), ' Answer every supplier mail ');
        await fireEvent.press(screen.getByTestId('cowork-target-save'));
        await waitFor(() => expect(api.put).toHaveBeenCalledWith('/api/cowork/c1/goal', { sentence: 'Answer every supplier mail', targetPercent: 100 }));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/goal/check', {}, expect.anything()));
        expect(await screen.findByText('The check is ready. It only reads, it never changes anything. Approve it to start counting.')).toBeTruthy();
    });

    it('approves the check that was read', async () => {
        (api.get as jest.Mock).mockResolvedValue({ goal: GOAL });
        (api.post as jest.Mock).mockResolvedValue({ goal: { ...GOAL, approved: { fingerprint: FP }, upToDate: true } });
        await renderScreen(<TargetSection scheduleId="c1" />);
        await fireEvent.press(await screen.findByTestId('cowork-target-approve'));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/goal/approve', { fingerprint: FP }));
        expect(await screen.findByText('The check runs after every run. It only reads, it never changes anything.')).toBeTruthy();
    });

    it('removes the target only once confirmed', async () => {
        (api.get as jest.Mock).mockResolvedValue({ goal: GOAL });
        (api.delete as jest.Mock).mockResolvedValue({ goal: null });
        await renderScreen(<TargetSection scheduleId="c1" />);
        await fireEvent.press(await screen.findByTestId('cowork-target-remove'));
        expect(await screen.findByText('It stops counting, and what it counted is removed with it.')).toBeTruthy();
        expect(api.delete).not.toHaveBeenCalled();
        const buttons = screen.getAllByLabelText('Remove target');
        await fireEvent.press(buttons[buttons.length - 1]!);
        await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/api/cowork/c1/goal'));
    });
});
