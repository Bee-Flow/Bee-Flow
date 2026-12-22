import { describe, it, expect, beforeEach } from 'vitest';
import { updateAgentUrl, updateDirectChatUrl } from './hubUrl';

// The address mirrors the chat on screen. Clearing it lands on the app home
// (/app), never on the bare site root, and a chat never rewrites the address
// of another page (a document, a meeting) the person is on.

beforeEach(() => { window.history.replaceState({}, '', '/app'); });

describe('hubUrl', () => {
    it('a chat with no conversation yet is the app home, not the site root', () => {
        window.history.replaceState({}, '', '/d/abc12345');
        updateDirectChatUrl(null);
        expect(window.location.pathname).toBe('/app');
        window.history.replaceState({}, '', '/a/ag1');
        updateAgentUrl(null, null);
        expect(window.location.pathname).toBe('/app');
    });

    it('preserves the full conversation id in chat addresses', () => {
        updateDirectChatUrl('1234567890');
        expect(window.location.pathname).toBe('/app/d/1234567890');
        updateAgentUrl('agent-123456', 'conv-7654321');
        expect(window.location.pathname).toBe('/app/a/agent-12/conv-7654321');
    });

    it('keeps a direct conversation address when the agent side clears', () => {
        window.history.replaceState({}, '', '/app/d/abc12345');
        updateAgentUrl(null, null);
        expect(window.location.pathname).toBe('/app/d/abc12345');
    });

    it('leaves the address of another page alone', () => {
        for (const path of ['/app/documents/d1', '/app/meetings/m1', '/app/cowork', '/app/settings/learning', '/app/settings/help_support', '/app/studio/agents', '/app/nonsense']) {
            window.history.replaceState({}, '', path);
            updateDirectChatUrl(null);
            updateAgentUrl('ag1', null);
            expect(window.location.pathname).toBe(path);
        }
    });
});
