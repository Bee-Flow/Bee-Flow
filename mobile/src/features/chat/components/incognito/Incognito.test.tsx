/** The incognito switch of a new chat, and the banner that says what it means. */

import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import { renderScreen } from '@/shared/testing/renderWithProviders';

import { IncognitoBanner } from './IncognitoBanner';
import { IncognitoToggle } from './IncognitoToggle';

it('turns incognito on from the switch, and says what it does', async () => {
    const onChange = jest.fn();
    await renderScreen(<IncognitoToggle on={false} onChange={onChange} />);
    await fireEvent.press(screen.getByText('Incognito chat'));
    expect(onChange).toHaveBeenCalledWith(true);
    expect(screen.getByA11yHint('Start an incognito chat: nothing is saved and no memory is used')).toBeTruthy();
});

it('turns incognito off again before the first message', async () => {
    const onChange = jest.fn();
    await renderScreen(<IncognitoToggle on onChange={onChange} />);
    await fireEvent.press(screen.getByText('Incognito chat'));
    expect(onChange).toHaveBeenCalledWith(false);
});

it('tells the person nothing is saved, no memory is used, and the chat ends when they leave', async () => {
    await renderScreen(<IncognitoBanner />);
    expect(screen.getByText('Incognito chat')).toBeTruthy();
    expect(screen.getByText('Not saved, no memory, and it ends when you leave this chat.')).toBeTruthy();
});
