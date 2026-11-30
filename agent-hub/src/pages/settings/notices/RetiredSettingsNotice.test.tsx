import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFakeApi } from '@/components/projects/workspace/workspaceTestApi';
import { scopedKey } from '@/utils/scopedStorage';
import { RetiredSettingsNotice } from './RetiredSettingsNotice';

// Simple Mode and the chat-history setting are retired. A member who had
// either on is told so once; dismissing it tells the server, and the stored
// choices themselves are left alone.
let api: ReturnType<typeof makeFakeApi>;
beforeEach(() => {
    api = makeFakeApi({ 'POST /ai/user-settings': { ok: true } });
    vi.stubGlobal('fetch', vi.fn(api.fetchImpl));
    localStorage.clear();
});
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

describe('RetiredSettingsNotice', () => {
    it('says nothing to a member who had neither on, or has seen it', () => {
        const { container, rerender } = render(<RetiredSettingsNotice user={{ id: 'u1' }} />);
        expect(container).toBeEmptyDOMElement();
        rerender(<RetiredSettingsNotice user={{ id: 'u1', retiredSimpleMode: true, retiredSettingsNoticeSeen: true }} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('tells a member who had Simple Mode on, once, and remembers on the server', async () => {
        const user = userEvent.setup();
        render(<RetiredSettingsNotice user={{ id: 'u1', retiredSimpleMode: true }} />);
        expect(screen.getByRole('status')).toHaveTextContent('Simple Mode is gone');
        expect(screen.getByRole('status')).not.toHaveTextContent('recent chats');
        await user.click(screen.getByRole('button', { name: 'Dismiss' }));
        expect(screen.queryByRole('status')).toBeNull();
        await waitFor(() => expect(api.callsTo('POST', '/ai/user-settings')).toHaveLength(1));
        expect(api.callsTo('POST', '/ai/user-settings')[0].body).toEqual({ retiredSettingsNoticeSeen: true });
    });

    it('tells a member who kept chats per agent where their chats are, and keeps the stored choice', () => {
        localStorage.setItem(scopedKey('u1', 'chatHistoryMode'), 'per-agent');
        render(<RetiredSettingsNotice user={{ id: 'u1' }} />);
        expect(screen.getByRole('status')).toHaveTextContent('all your chats are in Chats');
        expect(localStorage.getItem(scopedKey('u1', 'chatHistoryMode'))).toBe('per-agent');
    });
});
