/**
 * Drafts of a mail task: the counts, each draft by subject only with what became of it and the figures to check, and
 * a try with an example mail that sends the trimmed subject and text.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import React from 'react';

import { api } from '@/core/api/client';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { MailDraftsSection } from './MailDraftsSection';

jest.setTimeout(60_000);
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());

const OVERVIEW = {
    drafts: [
        { runId: 'r2', startedAt: '2026-12-03T10:00:00Z', subject: 'Order 4411', webLink: 'https://outlook.example/d2', inThread: true, unverified: ['€ 1,250'], status: 'waiting' },
        { runId: 'r1', startedAt: '2026-12-02T10:00:00Z', subject: null, webLink: null, inThread: true, unverified: [], status: 'sent_unchanged' },
    ],
    totals: { drafts: 2, waiting: 1, sentUnchanged: 1, sentEdited: 0, gone: 0, withFiguresToCheck: 1 },
};

beforeEach(() => jest.clearAllMocks());

describe('MailDraftsSection', () => {
    it('lists the drafts by subject, with what became of them and what to check', async () => {
        (api.get as jest.Mock).mockResolvedValue(OVERVIEW);
        await renderScreen(<MailDraftsSection id="c1" />);
        expect(await screen.findByText('2 drafts · 1 sent as written · 1 in Drafts')).toBeTruthy();
        expect(screen.getByText('Order 4411')).toBeTruthy();
        expect(screen.getByText('(no subject)')).toBeTruthy();
        expect(screen.getByText('Check: € 1,250 (not in the mail)')).toBeTruthy();
        expect(screen.getAllByText('Open in Outlook')).toHaveLength(1);
    });

    it('says when there are none yet', async () => {
        (api.get as jest.Mock).mockResolvedValue({ drafts: [], totals: {} });
        await renderScreen(<MailDraftsSection id="c1" />);
        expect(await screen.findByText('No drafts yet. They appear here once a mail has started this assignment.')).toBeTruthy();
    });

    it('tries the task with an example mail', async () => {
        (api.get as jest.Mock).mockResolvedValue({ drafts: [], totals: {} });
        (api.post as jest.Mock).mockResolvedValue({ runId: 'r9' });
        await renderScreen(<MailDraftsSection id="c1" />);
        await fireEvent.press(await screen.findByTestId('cowork-draft-try'));
        await fireEvent.changeText(screen.getByTestId('cowork-draft-try-subject'), ' Late order ');
        await fireEvent.changeText(screen.getByTestId('cowork-draft-try-body'), '  Where is my order?  ');
        await fireEvent.press(screen.getByTestId('cowork-draft-try-go'));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/cowork/c1/mail-drafts/try', { subject: 'Late order', body: 'Where is my order?' }));
        expect(await screen.findByText('The try is running. The draft it would save appears under Runs; nothing goes to Outlook.')).toBeTruthy();
    });
});
