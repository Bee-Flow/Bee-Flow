/** The activity card: a run of finished image steps folds to one line that opens to its steps. */

import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import type { ChatMessage, ToolActivity } from '@/features/chat/model/types';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { ActivityCard } from './ActivityCard';

const crop = (id: string, status: ToolActivity['status'] = 'done'): ToolActivity => ({ id, name: 'crop_image', status, args: { image: `img-${id}.png` }, result: { filename: `crop-${id}.png` } });

const card = (tools: ToolActivity[]): ChatMessage => ({ id: 'a', role: 'assistant', content: '', tools });

it('folds nine finished crops into one line and opens to the steps', async () => {
    await renderScreen(<ActivityCard message={card(Array.from({ length: 9 }, (_, i) => crop(String(i))))} />);
    expect(screen.getByText('Cropped 9 images')).toBeTruthy();
    expect(screen.queryByText('Cropped an image')).toBeNull();
    await fireEvent.press(screen.getByText('Cropped 9 images'));
    expect(screen.getAllByText('Cropped an image')).toHaveLength(9);
});

it('keeps its own line for a step that did not finish', async () => {
    await renderScreen(<ActivityCard message={card([crop('1'), crop('2'), crop('3', 'error')])} />);
    expect(screen.getByText('Cropped 2 images')).toBeTruthy();
    expect(screen.getByText('Cropped an image')).toBeTruthy();
});
