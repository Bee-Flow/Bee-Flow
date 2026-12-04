/** An answer that built a file with pictures: the pictures that went into it are folded after the file's card. */

import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import type { ChatMessage } from '@/features/chat/model/types';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { AnswerCards } from './AnswerCards';

jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').expoRouter());
jest.mock('@/core/api/server', () => ({ ...jest.requireActual('@/core/api/server'), getServerUrl: () => 'https://bee.example' }));

const message = (over: Partial<ChatMessage>): ChatMessage => ({
    id: 'a',
    role: 'assistant',
    content: '',
    files: [{ url: '/api/storage/files/q3.pptx', name: 'q3.pptx', kind: 'presentation' }],
    images: [
        { mimeType: 'image/png', url: '/api/storage/images/a.png', filename: 'a.png' },
        { mimeType: 'image/png', url: '/api/storage/images/b.png', filename: 'b.png' },
    ],
    tools: [{ id: 't', name: 'create_presentation', status: 'done', args: { slides: [{ image: '/api/storage/images/a.png' }] } }],
    ...over,
});

it('folds the pictures the file used under "Images used" and keeps the others as results', async () => {
    await renderScreen(<AnswerCards message={message({})} />);
    expect(screen.getByText('Images used (1)')).toBeTruthy();
    expect(screen.getAllByRole('imagebutton')).toHaveLength(1);
    await fireEvent.press(screen.getByText('Images used (1)'));
    expect(screen.getAllByRole('imagebutton')).toHaveLength(2);
});

it('shows no fold when the answer built no file', async () => {
    await renderScreen(<AnswerCards message={message({ files: [], tools: [] })} />);
    expect(screen.queryByText(/Images used/)).toBeNull();
    expect(screen.getAllByRole('imagebutton')).toHaveLength(2);
});
