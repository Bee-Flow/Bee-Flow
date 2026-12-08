/**
 * The chat files in the overview (./useChatOverview.ts): a library copy of a chat file is folded into that file's row
 * only where the chat files are listed, so in the archive or a folder it stays a row of its own.
 */
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { filesChat } from '@/components/chat/sources/chatFiles.fixture';
import { queryWrapper, testQueryClient } from '@/test/queryWrapper';
import { docKeys, type LibraryRow } from '../documentQueries';
import type { Where } from './PlacesNav';
import type { ChatFilesConversation } from './useChatFiles';
import { useChatOverview } from './useChatOverview';
import type { FileViewer } from './useFileViewer';
import type { OverviewFilters } from './useOverviewFilters';

const conversation = { id: 'c1', kind: 'direct', title: 'Brief', updatedAt: '2026-12-03T12:00:00.000Z', messages: filesChat() } as ChatFilesConversation;
/** The sheet a chat's Offerte was imported as: linked to the conversation, under the file's own name. */
const COPY: LibraryRow = { id: 'sheet-1', userId: 'me', name: 'Offerte', docType: 'spreadsheet', copyOf: 'conversation:c1' };
const FILTERS = { family: null, search: '', period: null, category: '' } as unknown as OverviewFilters;
const VIEWER = {} as FileViewer;

/** The overview's chat files at `where`, with the chat-files list already read on an earlier visit to All. */
function chatOverviewAt(where: Where, rows: LibraryRow[]) {
    const client = testQueryClient();
    client.setQueryData([...docKeys.all, 'chat-files'], { pages: [{ conversations: [conversation], more: false }], pageParams: [null] });
    return renderHook(() => useChatOverview(where, FILTERS, rows, VIEWER), { wrapper: queryWrapper(client) }).result.current;
}

describe('a library copy of a chat file', () => {
    it('is folded into the chat file\'s row in All', () => {
        const chat = chatOverviewAt({ place: 'all', folderId: undefined, archived: false }, [COPY]);
        expect(chat.folded.has('sheet-1')).toBe(true);
    });

    it('stays a row of its own in the archive and in a folder, where no chat row stands for it', () => {
        const archived = chatOverviewAt({ place: 'all', folderId: undefined, archived: true }, [{ ...COPY, archived: true }]);
        expect(archived.items).toEqual([]);
        expect(archived.folded.size).toBe(0);
        const inFolder = chatOverviewAt({ place: 'all', folderId: 'fo-1', archived: false }, [{ ...COPY, folderId: 'fo-1' }]);
        expect(inFolder.folded.size).toBe(0);
    });
});
