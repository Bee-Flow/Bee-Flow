/**
 * A built file's button says what it does: this workspace's file goes to the
 * share sheet, so it reads "Share or save…" (not "Download", which the phone
 * never did); a file elsewhere opens in the browser and says so. A download
 * that fails says why, and a link that will not open says that.
 */

import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useRouter } from 'expo-router';
import React from 'react';
import { Linking } from 'react-native';

import { ApiError, api } from '@/core/api/client';
import { shareServerFile } from '@/core/api/shareFile';
import { ChatPlaceContext } from '@/features/chat/hooks/chatPlace';
import type { GeneratedFile } from '@/features/chat/model/types';
import { renderScreen } from '@/shared/testing/renderWithProviders';

import { FileCard } from './FileCard';

jest.mock('expo-router', () => ({ ...jest.requireActual('@/shared/testing/screenMocks').expoRouter(), useRouter: jest.fn(() => ({ push: jest.fn() })) }));
jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('@/core/api/shareFile', () => ({ shareServerFile: jest.fn() }));
jest.mock('@/core/api/server', () => ({ ...jest.requireActual('@/core/api/server'), getServerUrl: () => 'https://bee.example' }));

const DECK = { url: '/api/storage/files/q3.pptx', name: 'q3.pptx', kind: 'presentation' };

let openURL: jest.SpyInstance;
beforeEach(() => {
    jest.mocked(shareServerFile).mockReset();
    openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
});
afterEach(() => openURL.mockRestore());

it("offers this workspace's file to the share sheet, and says so", async () => {
    jest.mocked(shareServerFile).mockResolvedValue('file:///cache/q3.pptx');
    await renderScreen(<FileCard file={DECK} />);
    expect(screen.queryByText('Download')).toBeNull();
    await fireEvent.press(screen.getByText('Share or save…'));
    await waitFor(() => expect(shareServerFile).toHaveBeenCalledWith('https://bee.example/api/storage/files/q3.pptx', 'q3.pptx', undefined));
    expect(openURL).not.toHaveBeenCalled();
});

it('says why the download before the share sheet failed', async () => {
    jest.mocked(shareServerFile).mockRejectedValue(new ApiError('This file is gone. It may have expired.', { status: 404 }));
    await renderScreen(<FileCard file={DECK} />);
    await fireEvent.press(screen.getByText('Share or save…'));
    expect(await screen.findByText('This file is gone. It may have expired.')).toBeTruthy();
});

it('opens a file that lives elsewhere in the browser, and says that', async () => {
    await renderScreen(<FileCard file={{ url: 'https://files.example.org/deck.pptx', name: 'deck.pptx' }} />);
    await fireEvent.press(screen.getByText('Open in browser'));
    expect(openURL).toHaveBeenCalledWith('https://files.example.org/deck.pptx');
    expect(shareServerFile).not.toHaveBeenCalled();
});

it('says so when Nextcloud Office cannot be opened', async () => {
    openURL.mockRejectedValue(new Error('No activity found'));
    await renderScreen(<FileCard file={{ ...DECK, webUrl: 'https://cloud.example.org/office/q3' }} />);
    await fireEvent.press(screen.getByText('Open in Nextcloud Office'));
    expect(await screen.findByText('This link could not be opened on this phone.')).toBeTruthy();
});

describe('in a chat that is on the server', () => {
    const push = jest.fn();
    const VERSION = {
        url: `/api/storage/file/${encodeURIComponent('users/u1/chat/q3-2.docx')}`,
        name: 'q3.docx',
        officeOf: { name: 'q3.docx', version: 2, storageKey: 'users/u1/chat/q3-2.docx' },
    };
    const inChat = (file: GeneratedFile, projectId: string | null = null) => (
        <ChatPlaceContext.Provider value={{ conversationId: 'c1', projectId }}>
            <FileCard file={file} />
        </ChatPlaceContext.Provider>
    );
    beforeEach(() => {
        push.mockReset();
        jest.mocked(useRouter).mockReturnValue({ push } as never);
    });

    it('says which version it is and opens that version on the file screen', async () => {
        await renderScreen(inChat(VERSION));
        expect(screen.getByText('Version 2')).toBeTruthy();
        await fireEvent.press(screen.getByText('Open'));
        expect(push).toHaveBeenCalledWith({ pathname: '/chat/[id]/file', params: { id: 'c1', name: 'q3.docx', version: '2' } });
    });

    it('says what a copy was made from', async () => {
        const copy = { ...VERSION, officeOf: { ...VERSION.officeOf, name: 'q3b.docx', derivedFrom: { name: 'q3.docx', version: 2 } } };
        await renderScreen(inChat(copy));
        expect(screen.getByText('Made from q3.docx (version 2)')).toBeTruthy();
        expect(screen.queryByText('Version 2')).toBeNull();
    });

    it('keeps the file in Documents, or in the project for a project chat', async () => {
        jest.mocked(api.post).mockResolvedValue({ document: { id: 'd1' }, alreadyInDocuments: false });
        await renderScreen(inChat(VERSION, 'p1'));
        await fireEvent.press(screen.getByText('Save to the project'));
        await waitFor(() => expect(api.post).toHaveBeenCalledWith('/api/studio-documents/files/from-chat', { conversationId: 'c1', name: 'q3.docx', projectId: 'p1' }));
        expect(await screen.findByText('"q3.docx" is in the project\'s Library.')).toBeTruthy();
    });

    it('offers no Save for a file that is in Documents already, nor outside a chat that is on the server', async () => {
        await renderScreen(inChat({ ...VERSION, url: '/api/studio-documents/d1/chat-file?file=x' }));
        expect(screen.queryByText('Save to Documents')).toBeNull();
        await renderScreen(<FileCard file={VERSION} />);
        expect(screen.queryByText('Save to Documents')).toBeNull();
    });

    it('says why a file could not be kept', async () => {
        jest.mocked(api.post).mockRejectedValue(new ApiError('nope', { status: 403, body: { code: 'project_role' } }));
        await renderScreen(inChat(VERSION, 'p1'));
        await fireEvent.press(screen.getByText('Save to the project'));
        expect(await screen.findByText('Only an editor of the project can add files to it.')).toBeTruthy();
    });

    it('downloads the copy in Documents as it stands now', async () => {
        jest.mocked(shareServerFile).mockResolvedValue('file:///x');
        await renderScreen(inChat({ ...VERSION, documentId: 'd 1', builtVersion: 'abc', officeOf: undefined }));
        await fireEvent.press(screen.getByText('Share or save…'));
        await waitFor(() => expect(shareServerFile).toHaveBeenCalledWith(
            'https://bee.example/api/studio-documents/d%201/chat-file?file=users%2Fu1%2Fchat%2Fq3-2.docx&name=q3.docx&built=abc', 'q3.docx', undefined,
        ));
    });
});
