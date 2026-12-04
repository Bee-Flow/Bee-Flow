/** "You ask this every Monday": the offer opens Cowork with the message, or goes away. */

import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { renderScreen } from '@/shared/testing/renderWithProviders';

import { CoworkHabitChip } from './CoworkHabitChip';

const mockPush = jest.fn();
jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').expoRouter(() => mockPush));

beforeEach(() => mockPush.mockReset());

it('names the day and opens Cowork with the message as the brief', async () => {
    await renderScreen(<CoworkHabitChip weekday={1} brief="Send me the weekly totals" />);
    expect(screen.getByText('You ask this every Monday. Make this an assignment?')).toBeTruthy();
    await fireEvent.press(screen.getByText('Make this an assignment'));
    expect(mockPush).toHaveBeenCalledWith('/cowork?brief=Send%20me%20the%20weekly%20totals&weekday=1');
    expect(screen.queryByText('Make this an assignment')).toBeNull();
});

it('goes away without opening anything on Not now', async () => {
    await renderScreen(<CoworkHabitChip weekday={5} brief="Send me the weekly totals" />);
    expect(screen.getByText('You ask this every Friday. Make this an assignment?')).toBeTruthy();
    await fireEvent.press(screen.getByText('Not now'));
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.queryByText('Not now')).toBeNull();
});

it('offers nothing for an empty message', async () => {
    await renderScreen(<CoworkHabitChip weekday={2} brief="  " />);
    expect(screen.queryByText('Make this an assignment')).toBeNull();
});
