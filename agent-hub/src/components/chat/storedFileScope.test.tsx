/**
 * The stored files a chat shared into a project shows name that chat (./storedFileScope.ts), so the server can serve
 * a colleague's picture to every member who may read it (server/core/conversation/sharedThreadFiles.mts). Outside a
 * shared chat, and for any address that is not one of this server's stored files, nothing changes.
 *
 * Run: cd agent-hub && npx vitest run src/components/chat/storedFileScope.test.tsx
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { BASIC_CATALOG_ID } from '@shared/a2ui/index.mjs';
import { API_BASE } from '@/utils/helpers';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import { AnswerA2ui } from './a2ui/MessageA2ui';
import { GeneratedImages } from './MessageItem/GeneratedMedia';
import type { ChatMessage } from './MessageItem/messageTypes';
import ChatPlaceProvider from './ChatPlaceProvider';
import StoredFileScopeProvider from './StoredFileScopeProvider';
import { scopeStoredFileUrl, type StoredFileScope } from './storedFileScope';

const SCOPE: StoredFileScope = { conversationId: 'c-1', type: 'direct' };
const PICTURE = '/api/storage/file/users/alice/images/web-0123.jpg';

afterEach(() => cleanup());

describe('scopeStoredFileUrl', () => {
    it('names the chat in a stored file\'s address, after a query it already has and before its fragment', () => {
        expect(scopeStoredFileUrl(PICTURE, SCOPE, '')).toBe(`${PICTURE}?conv=c-1&type=direct`);
        expect(scopeStoredFileUrl(`${PICTURE}?name=a.jpg`, SCOPE, '')).toBe(`${PICTURE}?name=a.jpg&conv=c-1&type=direct`);
        expect(scopeStoredFileUrl(`${PICTURE}#top`, SCOPE, '')).toBe(`${PICTURE}?conv=c-1&type=direct#top`);
        expect(scopeStoredFileUrl(PICTURE, { conversationId: 'a b&c', type: 'agent' }, '')).toBe(`${PICTURE}?conv=a%20b%26c&type=agent`);
    });

    it('takes the API base and this page\'s origin as this server', () => {
        expect(scopeStoredFileUrl(`/nc/apps/bee${PICTURE}`, SCOPE, '/nc/apps/bee')).toBe(`/nc/apps/bee${PICTURE}?conv=c-1&type=direct`);
        expect(scopeStoredFileUrl(`${window.location.origin}${PICTURE}`, SCOPE, '')).toBe(`${window.location.origin}${PICTURE}?conv=c-1&type=direct`);
    });

    it('leaves alone: no shared chat, another host, another /api/ path, an address that already names a chat', () => {
        expect(scopeStoredFileUrl(PICTURE, null, '')).toBe(PICTURE);
        expect(scopeStoredFileUrl(`https://elsewhere.example${PICTURE}`, SCOPE, '')).toBe(`https://elsewhere.example${PICTURE}`);
        expect(scopeStoredFileUrl('/api/web-images/abc', SCOPE, '')).toBe('/api/web-images/abc');
        expect(scopeStoredFileUrl('data:image/png;base64,AAAA', SCOPE, '')).toBe('data:image/png;base64,AAAA');
        expect(scopeStoredFileUrl(`${PICTURE}?conv=c-2&type=agent`, SCOPE, '')).toBe(`${PICTURE}?conv=c-2&type=agent`);
    });
});

const shared = (children: ReactNode, conversation: { id?: unknown; shared_scope?: unknown } = { id: 'c-1', shared_scope: 'project' }) => (
    <StoredFileScopeProvider conversation={conversation} type="direct">{children}</StoredFileScopeProvider>
);

describe('the pictures of an answer in a chat shared into a project', () => {
    it('a Markdown picture names the chat', () => {
        const { container } = render(shared(<MarkdownRenderer content={`![The venue](${PICTURE})`} />));
        expect(container.querySelector('img')).toHaveAttribute('src', `${PICTURE}?conv=c-1&type=direct`);
    });

    it('an A2UI Image names the chat', () => {
        const msg = { id: 'a1', role: 'assistant', content: '', a2ui: [
            { version: '1.0', createSurface: { surfaceId: 's', catalogId: BASIC_CATALOG_ID } },
            { version: '1.0', updateComponents: { surfaceId: 's', components: [{ id: 'root', component: 'Image', url: PICTURE, description: 'The venue' }] } },
        ] };
        const { container } = render(shared(<AnswerA2ui msg={msg} allMessages={[msg]} onReply={null} />));
        expect(container.querySelector('img')).toHaveAttribute('src', `${API_BASE}${PICTURE}?conv=c-1&type=direct`);
    });

    it('a generated image names the chat', () => {
        const msg = { id: 'a', role: 'assistant', content: '', images: [{ url: PICTURE, filename: 'venue.jpg', mimeType: 'image/jpeg' }] } as unknown as ChatMessage;
        render(shared(<GeneratedImages msg={msg} setLightboxImage={vi.fn()} />));
        expect(screen.getByRole('img', { name: 'venue.jpg' })).toHaveAttribute('src', `${API_BASE}${PICTURE}?conv=c-1&type=direct`);
    });

    it('the direct chat\'s place names it too, and only once it is shared', () => {
        const md = <MarkdownRenderer content={`![The venue](${PICTURE})`} />;
        const sharedChat = render(<ChatPlaceProvider conversationId="c-1" project="p-1" sharedScope="project">{md}</ChatPlaceProvider>);
        expect(sharedChat.container.querySelector('img')).toHaveAttribute('src', `${PICTURE}?conv=c-1&type=direct`);
        sharedChat.unmount();
        const ownChat = render(<ChatPlaceProvider conversationId="c-1" project="p-1">{md}</ChatPlaceProvider>);
        expect(ownChat.container.querySelector('img')).toHaveAttribute('src', PICTURE);
    });

    it('a chat of one\'s own that is not shared keeps its addresses as they were', () => {
        const { container } = render(shared(<MarkdownRenderer content={`![The venue](${PICTURE})`} />, { id: 'c-1', shared_scope: 'private' }));
        expect(container.querySelector('img')).toHaveAttribute('src', PICTURE);
    });
});
