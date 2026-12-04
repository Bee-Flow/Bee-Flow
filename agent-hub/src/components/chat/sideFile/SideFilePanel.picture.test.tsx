import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SideFileState } from '@/AgentHub/useSideFileState';
import SideFilePanel from './SideFilePanel';
import { libraryVersionOfKey } from './fileVersions';

/** Edit on a picture in Documents: the chat holds the Documents picture's card, and the panel beside it shows the picture. */
const KEY = 'users/u1/library/doc-1/v1-0b6f4a9e-2a4c-4c39-9a51-0d8c1f7e2b11.png';
const messages = [{ role: 'assistant', content: '', files: [{ name: 'logo.png', officeOf: { name: 'logo.png', version: 1, storageKey: KEY, library: { documentId: 'doc-1' } } }] }];

const noop = () => undefined;
const state = (): SideFileState => ({
    file: { name: 'logo.png', version: null }, selection: null, open: noop, close: noop, dismiss: noop, showVersion: noop,
    setSelection: noop, removeRefs: noop, clearSelection: noop, claimFocus: () => false, sent: noop, opener: () => null,
});

const asked: string[] = [];
beforeEach(() => {
    asked.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { asked.push(String(url)); return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } }); }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('a picture beside the chat', () => {
    it('shows the picture itself from the Documents file, and asks for no page preview', () => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        render(<QueryClientProvider client={client}><SideFilePanel state={state()} messages={messages} conversationId="c1" /></QueryClientProvider>);
        const img = screen.getByRole('img', { name: 'logo.png' });
        expect(img.getAttribute('src')).toContain('/api/studio-documents/doc-1/file/download?version=1');
        expect(screen.queryByText(/No preview for this file/)).toBeNull();
        expect(asked.some((u) => u.includes('/api/file-previews'))).toBe(false);
    });

    it('reads a Documents version from its storage key', () => {
        expect(libraryVersionOfKey(KEY)).toEqual({ documentId: 'doc-1', version: 1 });
        expect(libraryVersionOfKey('users/u1/documents/2_logo.png')).toBeNull();
        expect(libraryVersionOfKey('users/u1/library/doc-1/x1-a.png')).toBeNull();
    });
});
