/**
 * The error card: what each kind of failure says and offers, and the report
 * to the administrator.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { TranscriptActionsContext } from '@/features/chat/hooks/transcriptActions';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { ErrorCard } from './ErrorCard';

jest.setTimeout(30_000);

jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

beforeEach(() => (api.post as jest.Mock).mockReset().mockResolvedValue({}));

it('tells a service fault in plain words, with the technical text behind Details', async () => {
    const onRetry = jest.fn();
    await renderScreen(<ErrorCard error="mistral API error 401" onRetry={onRetry} />);
    expect(screen.getByText('Bee could not answer')).toBeTruthy();
    expect(screen.queryByText('mistral API error 401')).toBeNull();
    await fireEvent.press(screen.getByText('Details'));
    expect(screen.getByText('mistral API error 401')).toBeTruthy();
    await fireEvent.press(screen.getByText('Try again'));
    expect(onRetry).toHaveBeenCalled();
});

it('keeps the server sentence of an account problem visible and offers no retry', async () => {
    await renderScreen(<ErrorCard error="You reached the monthly message limit." onRetry={jest.fn()} />);
    expect(screen.getByText('Monthly Message Limit Reached')).toBeTruthy();
    expect(screen.getByText('You reached the monthly message limit.')).toBeTruthy();
    expect(screen.queryByText('Try again')).toBeNull();
    expect(screen.queryByText('Details')).toBeNull();
});

it('says how far a turn got after actions ran and offers no retry', async () => {
    await renderScreen(<ErrorCard error="stream closed" completedTools={2} onRetry={jest.fn()} />);
    expect(screen.getByText('Stopped after 2 actions')).toBeTruthy();
    expect(screen.getByText('The steps above were carried out. Bee stopped before it could finish.')).toBeTruthy();
    expect(screen.queryByText('Try again')).toBeNull();
});

it('sends a report to the administrator, with the conversation only when added', async () => {
    const messages = [{ id: 'm1', role: 'user', content: 'Hello' }];
    await renderScreen(
        <TranscriptActionsContext.Provider value={{ feedback: { conversationId: 'c1', source: 'direct' }, conversation: () => messages as never }}>
            <ErrorCard error="boom" />
        </TranscriptActionsContext.Provider>,
    );
    await fireEvent.press(screen.getByText('Report to my administrator'));
    await fireEvent.changeText(screen.getByDisplayValue(''), 'The answer never came');
    await fireEvent.press(screen.getByText('Send to my administrator'));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const [path, body] = (api.post as jest.Mock).mock.calls[0];
    expect(path).toBe('/api/feedback/report');
    expect(body).toMatchObject({ comment: 'The answer never came', conversationId: 'c1', conversation: null, screen: 'chat' });
});

it('adds the conversation when the person chooses to', async () => {
    const messages = [{ id: 'm1', role: 'user', content: 'Hello', createdAt: '2026-12-07T10:00:00Z', modelId: 'm-1' }];
    await renderScreen(
        <TranscriptActionsContext.Provider value={{ feedback: { conversationId: 'c1', source: 'direct' }, conversation: () => messages as never }}>
            <ErrorCard error="boom" />
        </TranscriptActionsContext.Provider>,
    );
    await fireEvent.press(screen.getByText('Report to my administrator'));
    await fireEvent.changeText(screen.getByDisplayValue(''), 'It failed');
    await fireEvent.press(screen.getByText('Add this conversation'));
    await fireEvent.press(screen.getByText('Send to my administrator'));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const body = (api.post as jest.Mock).mock.calls[0][1];
    // Exactly the keys the report route accepts: it refuses any other (an id, a model) with a 400.
    expect(body.conversation).toEqual([{ role: 'user', content: 'Hello', timestamp: '2026-12-07T10:00:00Z' }]);
});
