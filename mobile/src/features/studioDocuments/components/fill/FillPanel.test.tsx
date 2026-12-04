/**
 * The fill-in form against canned answers: a suggestion taken over, "Check
 * and finish" running the assistant's check once and then finishing, a
 * remark's wording used, colleagues in a project asked by name, and Bee's
 * proposals from a meeting confirmed into the form.
 */

import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { FillPanel } from './FillPanel';

jest.setTimeout(30_000);

jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('@/core/auth/AuthProvider', () => ({ useCurrentUser: () => ({ id: 'me' }) }));
jest.mock('@/features/recording', () => ({ listTranscriptions: jest.fn(async () => [{ id: 'm1', title: 'Kick-off', status: 'completed' }]) }));
jest.mock('react-native-webview', () => ({ WebView: () => null }));

const FIELDS = [
    { key: 'client', label: 'Client', required: true, default: 'Walk-in' },
    { key: 'scope', label: 'Scope', required: true, summary: 'What we do' },
];
const doc = (settings: object, extra: object = {}) => ({ document: { name: 'Offer', docType: 'invoice', kind: 'document', contract: { parameters: FIELDS }, settings, ...extra } });
const progress = (extra: object = {}) => ({ values: {}, missingRequired: [], issues: [], rejected: [], complete: true, filled: 2, total: 2, finished: false, ...extra });

const get = api.get as jest.Mock;
const put = api.put as jest.Mock;
const post = api.post as jest.Mock;

beforeEach(() => {
    jest.clearAllMocks();
    get.mockImplementation((path: string) => {
        if (path === '/api/studio-documents/d1') return Promise.resolve(doc({ sampleValues: { scope: 'Design' } }));
        if (path === '/api/studio-documents/p1') return Promise.resolve(doc({ sampleValues: {} }, { projectId: 'proj' }));
        if (path === '/api/projects/proj/members') {
            return Promise.resolve({ ownerId: 'me', members: [{ sharedWithType: 'user', sharedWithId: 'u2', permission: 'editor' }], people: { u2: { name: 'Bram' } } });
        }
        return Promise.reject(new Error(`unexpected ${path}`));
    });
    put.mockResolvedValue(progress());
});

describe('FillPanel', () => {
    it('takes a suggestion over, then checks once and finishes', async () => {
        post.mockResolvedValue(progress({ review: { at: 'x', checked: 2, findings: [] } }));
        await renderScreen(<FillPanel documentId="d1" place="editor" />);
        expect(await screen.findByText('1 of 2 fields filled in')).toBeTruthy();
        fireEvent.press(screen.getByText('Accept'));
        await waitFor(() => expect(put).toHaveBeenCalledWith('/api/studio-documents/d1/values', { values: { client: 'Walk-in' } }), { timeout: 3000 });
        put.mockResolvedValue(progress({ finished: true }));
        fireEvent.press(await screen.findByText('Check and finish'));
        await waitFor(() => expect(post).toHaveBeenCalledWith('/api/studio-documents/d1/values/review', {}));
        await waitFor(() => expect(put).toHaveBeenLastCalledWith('/api/studio-documents/d1/values', { values: {}, finish: true }));
        expect(await screen.findByText('Finished')).toBeTruthy();
    });

    it('stops at the check’s remark, and uses its wording', async () => {
        post.mockResolvedValue(progress({ review: { at: 'x', checked: 2, findings: [{ key: 'scope', kind: 'rewrite', reason: 'Say what is built', suggestion: 'Design and build' }] } }));
        await renderScreen(<FillPanel documentId="d1" place="editor" />);
        fireEvent.changeText(await screen.findByLabelText('Client (required)'), 'ACME');
        await waitFor(() => expect(put).toHaveBeenCalledWith('/api/studio-documents/d1/values', { values: { client: 'ACME' } }), { timeout: 3000 });
        await act(async () => fireEvent.press(screen.getByText('Check and finish')));
        expect(await screen.findByText('Say what is built')).toBeTruthy();
        expect(put).not.toHaveBeenCalledWith('/api/studio-documents/d1/values', expect.objectContaining({ finish: true }));
        await act(async () => fireEvent.press(screen.getByText('Use this')));
        await waitFor(() => expect(put).toHaveBeenLastCalledWith('/api/studio-documents/d1/values', { values: { scope: 'Design and build' } }), { timeout: 3000 });
        expect(await screen.findByDisplayValue('Design and build')).toBeTruthy();
    });

    it('asks a colleague of the project, named and never by address', async () => {
        post.mockResolvedValue({ requests: [{ id: 'r1', fields: ['scope'], assigneeId: 'u2', requestedBy: 'me', message: '', createdAt: 'x' }] });
        await renderScreen(<FillPanel documentId="p1" place="chat" />);
        expect(await screen.findByText('With your colleagues')).toBeTruthy();
        const ask = (await screen.findAllByText('Ask a colleague'))[0]!;
        await act(async () => fireEvent.press(ask));
        await act(async () => fireEvent.press(screen.getByText('Bram')));
        await act(async () => fireEvent.press(screen.getByText('Client')));
        await act(async () => fireEvent.press(screen.getByText('Send request')));
        await waitFor(() => expect(post).toHaveBeenCalledWith('/api/studio-documents/p1/value-requests', { fields: ['client'], assigneeIds: ['u2'] }));
        expect(await screen.findByText('Waiting for Bram: Scope')).toBeTruthy();
    });

    it('lets Bee read a meeting, and confirms what it proposed', async () => {
        post.mockResolvedValue({ source: { kind: 'meeting', name: 'Kick-off' }, proposals: [{ key: 'client', value: 'ACME' }] });
        await renderScreen(<FillPanel documentId="d1" place="editor" />);
        const source = await screen.findByText('Let Bee fill in from a source');
        await act(async () => fireEvent.press(source));
        const meeting = await screen.findByText('Kick-off');
        await act(async () => fireEvent.press(meeting));
        await act(async () => fireEvent.press(screen.getByText('Let Bee read it')));
        await waitFor(() => expect(post).toHaveBeenCalledWith('/api/studio-documents/d1/values/propose', { source: { kind: 'meeting', id: 'm1' } }));
        expect(await screen.findByText('Proposed')).toBeTruthy();
        await act(async () => fireEvent.press(screen.getByText('Confirm')));
        await waitFor(() => expect(put).toHaveBeenCalledWith('/api/studio-documents/d1/values', { values: { client: 'ACME' } }), { timeout: 3000 });
        expect(screen.getByDisplayValue('ACME')).toBeTruthy();
    });
});
