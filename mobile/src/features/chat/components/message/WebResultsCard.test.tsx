/**
 * The web results card on the phone: the first sources and a row of the kept photos under the answer's steps, the
 * whole list with a filter in a sheet. Everything is narrowed on the phone, and only the member's own stored pictures
 * load, from this server with the session's headers.
 */

import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';
import { Linking } from 'react-native';

import type { ChatMessage } from '@/features/chat/model/types';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { WebResultsCard } from './WebResultsCard';

jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').expoRouter());
jest.mock('@/core/api/server', () => ({ ...jest.requireActual('@/core/api/server'), getServerUrl: () => 'https://bee.example' }));

const own = (name: string) => `/api/storage/file/users/u1/images/${name}.png`;
const message = (n: number): ChatMessage => ({
    id: 'a',
    role: 'assistant',
    content: 'Hier.',
    webSearches: [{
        query: 'bikes', mode: 'web', searchedAt: '2026-12-07T10:00:00.000Z',
        sources: Array.from({ length: n }, (_, i) => ({
            url: `https://site${i % 2}.nl/p${i}`, title: `Result ${i}`, host: `site${i % 2}.nl`, snippet: `About topic ${i}`,
            ...(i === 0 ? { image: { url: own('a'), width: 640, height: 480 } } : {}),
        })),
    }],
});

it('draws nothing without web results', async () => {
    await renderScreen(<WebResultsCard message={{ id: 'a', role: 'assistant', content: '' }} />);
    expect(screen.queryByText('Web results')).toBeNull();
});

it('shows the first three sources and the photo strip, from this server with the session headers', async () => {
    await renderScreen(<WebResultsCard message={message(5)} />);
    expect(screen.getByText('Web results')).toBeTruthy();
    expect(screen.getByText('5 sources · 1 photo')).toBeTruthy();
    expect(screen.getByText('Result 2')).toBeTruthy();
    expect(screen.queryByText('Result 3')).toBeNull();
    expect(screen.getByLabelText('Open photo: Result 0 (site0.nl)')).toBeTruthy();
    const [image] = screen.getAllByTestId('web-results-photo');
    expect(image?.props.source).toEqual([expect.objectContaining({ uri: `https://bee.example${own('a')}`, headers: expect.objectContaining({ 'X-Beeflow-Client': 'android' }) })]);
});

it('opens a source in the browser', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await renderScreen(<WebResultsCard message={message(2)} />);
    await fireEvent.press(screen.getByText('Result 1'));
    expect(open).toHaveBeenCalledWith('https://site1.nl/p1');
    open.mockRestore();
});

it('"Show all" opens the whole list, which the filter narrows on the phone', async () => {
    await renderScreen(<WebResultsCard message={message(6)} />);
    await fireEvent.press(screen.getByText('Show all 6'));
    expect(screen.getByText('Result 5')).toBeTruthy();
    await fireEvent.changeText(screen.getByPlaceholderText('Filter sources'), 'topic 4');
    expect(screen.queryByText('Result 5')).toBeNull();
    expect(screen.getByText('Result 4')).toBeTruthy();
    expect(screen.getByText('1 of 6 sources')).toBeTruthy();
});
