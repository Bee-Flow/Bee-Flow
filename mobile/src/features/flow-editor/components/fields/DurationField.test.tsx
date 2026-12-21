import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { renderWithProviders } from '@/shared/testing/renderWithProviders';

import { DurationField, durationSeconds } from './DurationField';

describe('Callback waiting time', () => {
    it('opens a week as seven days and saves the chosen unit in seconds', async () => {
        const onChange = jest.fn();
        await renderWithProviders(<DurationField callback value={604800} onChange={onChange} />);
        const input = screen.getByLabelText('Callback timeout');
        expect(input.props.value).toBe('7');
        expect(screen.getByRole('tab', { name: 'days' }).props.accessibilityState.selected).toBe(true);
        expect(onChange).not.toHaveBeenCalled();
        await fireEvent.press(screen.getByRole('tab', { name: 'hours' }));
        expect(onChange).toHaveBeenLastCalledWith(7 * 3600);
        await fireEvent.changeText(input, '3,5');
        expect(onChange).toHaveBeenLastCalledWith(12600);
    });

    it('keeps the original duration limit and applies the callback bounds only to callbacks', () => {
        expect(durationSeconds('48', 'hours')).toBe(86400);
        expect(durationSeconds('1', 'seconds', true)).toBe(60);
        expect(durationSeconds('91', 'seconds', true)).toBe(91);
        expect(durationSeconds('40', 'days', true)).toBe(30 * 86400);
    });
});
