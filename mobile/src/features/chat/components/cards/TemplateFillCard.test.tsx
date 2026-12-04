/**
 * The fill-in form under an answer: found from the turn's template-fill
 * steps (live result or saved preview), shown under the newest answer about
 * the document only, and nothing under an answer that filled nothing in.
 */

import { screen } from '@testing-library/react-native';
import React from 'react';
import { View } from 'react-native';

import { api } from '@/core/api/client';
import type { ChatMessage } from '@/features/chat/model/types';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { TemplateFillCard } from './TemplateFillCard';

jest.setTimeout(30_000);

jest.mock('expo-router', () => jest.requireActual('@/shared/testing/screenMocks').expoRouter());
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('@/core/auth/AuthProvider', () => ({ useCurrentUser: () => ({ id: 'me' }) }));
jest.mock('react-native-webview', () => ({ WebView: () => null }));

const get = api.get as jest.Mock;

const answer = (id: string, createdAt: string | undefined, tools: ChatMessage['tools']): ChatMessage => ({ id, role: 'assistant', content: 'Done.', createdAt, tools });

beforeEach(() => {
    jest.clearAllMocks();
    get.mockResolvedValue({
        document: { name: 'Offer ACME', docType: 'invoice', kind: 'document', contract: { parameters: [{ key: 'client', label: 'Client', required: true }] }, settings: { sampleValues: {} } },
    });
});

describe('TemplateFillCard', () => {
    it('shows the form under the newest answer about the document, and points there from an earlier one', async () => {
        const earlier = answer('a1', '2026-11-01T10:00:00Z', [{ id: 't1', name: 'template_fill_start', status: 'done', resultPreview: '{"documentId":"d1","fields":[' }]);
        const live = answer('a2', undefined, [
            { id: 't2', name: 'web_search', status: 'done', result: 'x' },
            { id: 't3', name: 'template_fill_set_values', status: 'done', result: { documentId: 'd1', filled: 0 } },
        ]);
        await renderScreen(
            <View>
                <TemplateFillCard message={earlier} />
                <TemplateFillCard message={live} />
            </View>,
        );
        expect(await screen.findByText('Offer ACME')).toBeTruthy();
        expect(screen.getByText('The form continues under a later answer')).toBeTruthy();
        expect(get).toHaveBeenCalledWith('/api/studio-documents/d1', expect.anything());
        expect(get).toHaveBeenCalledTimes(1);
    });

    it('shows nothing under an answer that filled nothing in', async () => {
        await renderScreen(<TemplateFillCard message={answer('a3', undefined, [{ id: 't', name: 'web_search', status: 'done', result: { documentId: 'x' } }])} />);
        expect(screen.queryByText('Fill in')).toBeNull();
        expect(get).not.toHaveBeenCalled();
    });
});
