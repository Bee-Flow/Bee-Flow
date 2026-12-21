/**
 * A spec field's empty-state words: an example with data in it reads as its
 * pills will ("‹Previous step ▸ Delta›"), never as the `{{…}}` under them,
 * and a list to pick points at Insert data rather than showing a path.
 */

import { fireEvent, screen } from '@testing-library/react-native';
import React from 'react';

import type { FlowNode } from '@/features/flow-editor/bindings';
import { renderWithProviders } from '@/shared/testing/renderWithProviders';

import { renderEditor } from '../testing';
import { ForEachRow } from './rows/ForEachRow';

jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.setTimeout(30_000);

describe('a spec field’s example', () => {
    it('reads as its pills will in a text field', async () => {
        await renderEditor({ id: 'e1', type: 'stop_error', message: '' } as unknown as FlowNode);
        expect(await screen.findByPlaceholderText('Budget exceeded by ‹Previous step ▸ Delta›')).toBeTruthy();
    });

    it('reads as its pill will in a path field', async () => {
        await renderEditor({ id: 'd1', type: 'datetime', op: 'diff', input: '' } as unknown as FlowNode);
        expect(await screen.findByPlaceholderText('‹Trigger ▸ Ends at›')).toBeTruthy();
    });
});

describe('webhook response', () => {
    it('previews a literal public code, warns for errors and drops the body on 204', async () => {
        const h = await renderEditor({ id: 'reply', type: 'webhook_response', replyStatus: 200, replyCode: 'ready' });
        const input = await screen.findByLabelText('Public code');
        expect(input.props).toMatchObject({ autoCapitalize: 'none', autoCorrect: false, maxLength: 64 });
        expect(screen.getByText('200 {"code":"ready"}')).toBeTruthy();
        await fireEvent.changeText(input, '{{trigger.output.name}}');
        expect(screen.queryByText('Response preview')).toBeNull();
        await fireEvent.changeText(input, 'duplicate');
        await fireEvent.press(screen.getByRole('button', { name: 'HTTP status: 200' }));
        await fireEvent.press(screen.getByText('409'));
        expect(screen.getByText('409 {"code":"duplicate"}')).toBeTruthy();
        expect(screen.getByText(/Some senders retry requests/)).toBeTruthy();
        expect(h.patch()).toMatchObject({ replyStatus: 409, replyCode: 'duplicate' });
        await fireEvent.press(screen.getByRole('button', { name: 'HTTP status: 409' }));
        await fireEvent.press(screen.getByText('204'));
        expect(screen.queryByLabelText('Public code')).toBeNull();
        expect(screen.getByText('This status sends an empty response.')).toBeTruthy();
        expect(h.patch()).toMatchObject({ replyStatus: 204, replyCode: null });
    });
});

describe('ForEachRow', () => {
    it('asks for the list with Insert data, not with a path', async () => {
        await renderWithProviders(<ForEachRow value={{ overRef: '', itemVar: 'item', maxIterations: 100 }} onChange={jest.fn()} sampleRoot={null} />);
        expect(screen.getByPlaceholderText('Tap Insert data to pick a list')).toBeTruthy();
    });
});
