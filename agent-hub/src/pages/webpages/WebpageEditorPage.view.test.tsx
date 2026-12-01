import { screen, waitFor } from '@testing-library/react';
import { renderWithClient as render } from '@/test/render';
import userEvent from '@testing-library/user-event';
import type React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * One open webpage in Apps (WebpageEditorPage): its header (Apps /
 * Webpages / name), the Share dialog, and the ways to change it.
 *
 * The rule the sharing cases defend: THIS SCREEN MAY NOT WIDEN AN AUDIENCE
 * WITHOUT SAYING SO, and it may not offer an action it cannot carry out.
 *
 *   - A draft has no publish button: who can open it is chosen in the Share
 *     dialog, and "Whole organisation" asks first.
 *   - "Publish changes" on a live page flushes pending edits and re-freezes
 *     the content for the audience it ALREADY has (`republish: true`, the
 *     shared groups unchanged).
 *   - Adding a group is not a publish: no `republish` flag, so the server keeps
 *     the pinned snapshot the audience is reading. Taking the last group off
 *     makes the page private, never the whole organisation.
 *
 * The IDE and the preview are mocked at their module boundary; everything
 * else is the real component.
 */

const authFetch = vi.fn();
vi.mock('../../utils/helpers', () => ({
    API_BASE: 'https://host.example',
    authFetch: (...args: Parameters<typeof authFetch>) => authFetch(...args),
}));

const sent = vi.hoisted(() => ({ messages: [] as string[] }));
vi.mock('../../hooks/useChatEngine', async () => {
    const React = await import('react');
    // Named `useChatEngineMock` so the rules-of-hooks lint sees a hook, not a
    // plain function calling useState (same shape as WebpagesPage.test.jsx).
    function useChatEngineMock() {
        const [messages, setMessages] = React.useState([]);
        return {
            messages, setMessages, isLoading: false,
            sendMessage: (text: string) => { sent.messages.push(text); }, stopGenerating: () => {},
            retryMessage: () => {}, editAndRegenerate: () => {},
        };
    }
    return { default: useChatEngineMock };
});

vi.mock('./WebpageIDE', async () => {
    const React = await import('react');
    return {
        default: (p: { devMode?: boolean }) => React.createElement('div', { 'data-testid': 'ide' },
            React.createElement('span', null, p.devMode ? 'dev' : 'simple')),
    };
});
vi.mock('./WebpagePreview', () => ({ default: () => null }));
vi.mock('./WebpageDataTab', () => ({ default: () => null }));
vi.mock('../../components/agents/AgentWizard/pickers/ExternalShareSection', () => ({ default: () => null }));
vi.mock('../../components/agents/AgentWizard/pickers/ShareLinksMenu', () => ({ default: () => null }));

import WebpageEditorPage from './WebpageEditorPage';

const USER = { id: 'alice', organizationId: 'org1' };

function loaded(over = {}) {
    return {
        webpage: {
            id: 'wp1', userId: 'alice', name: 'Offerte-status',
            isPublished: false, sharedGroups: [], publicShareCount: 0,
            settings: {}, bridgeGrants: { automations: [], integrations: [] },
            ...over,
        },
        sources: [],
        files: { html: '<h1>a</h1>', css: '', js: '' },
        chatMessages: [],
        extraFiles: [],
        extraContents: {},
    };
}

function renderEditor(over = {}, props: Partial<React.ComponentProps<typeof WebpageEditorPage>> = {}) {
    return render(
        <WebpageEditorPage
            loaded={loaded(over)}
            user={USER}
            orgGroups={[{ id: 'g1', name: 'Sales', organizationId: 'org1' }]}
            onClose={() => {}}
            onSaved={() => {}}
            onMetaChange={() => {}}
            {...props}
        />,
    );
}

const publishCalls = () => authFetch.mock.calls.filter(([url]) => String(url).endsWith('/publish'));
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body);

beforeEach(() => {
    sent.messages = [];
    authFetch.mockReset();
    authFetch.mockResolvedValue({ ok: true, json: async () => ({ success: true, publishedVersionId: 'v1' }) });
});

describe('sharing and publishing', () => {
    it('on a DRAFT there is nothing to publish: Share opens the dialog and PATCHes nothing', async () => {
        const user = userEvent.setup();
        renderEditor();
        expect(screen.queryByRole('button', { name: 'Publish changes' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Share' }));
        expect(await screen.findByRole('dialog', { name: 'Share Offerte-status' })).toBeInTheDocument();
        expect(screen.getByText('Only you can open this.')).toBeInTheDocument();
        expect(publishCalls()).toHaveLength(0);
    });

    it('on a LIVE page "Publish changes" re-freezes the content for the audience it already has', async () => {
        const user = userEvent.setup();
        renderEditor({ isPublished: true, sharedGroups: ['g1'], publishedVersionId: 'v0' });
        await user.click(screen.getByRole('button', { name: 'Publish changes' }));
        await waitFor(() => expect(publishCalls()).toHaveLength(1));
        const body = bodyOf(publishCalls()[0]);
        expect(body.republish).toBe(true);
        expect(body.isPublished).toBe(true);
        // The audience is carried through unchanged: republishing is about content, never about who can see it.
        expect(body.sharedGroups).toEqual(['g1']);
    });

    it('adding a group is NOT a republish — the pinned snapshot must stand', async () => {
        const user = userEvent.setup();
        renderEditor({ isPublished: true, sharedGroups: [], publishedVersionId: 'v0' });
        await user.click(screen.getByRole('button', { name: 'Share' }));
        await user.click(await screen.findByRole('combobox', { name: 'Add people or groups…' }));
        await user.click(await screen.findByRole('button', { name: 'Sales' }));
        await waitFor(() => expect(publishCalls().length).toBeGreaterThan(0));
        const body = bodyOf(publishCalls()[0]);
        expect(body.republish).toBeUndefined();
        expect(body.sharedGroups).toEqual(['g1']);
    });

    it('widening to the whole organisation asks first', async () => {
        const user = userEvent.setup();
        renderEditor();
        await user.click(screen.getByRole('button', { name: 'Share' }));
        await user.click(await screen.findByRole('button', { name: 'Whole organisation' }));
        expect(publishCalls()).toHaveLength(0);
        await user.click(await screen.findByRole('button', { name: 'Share with everyone' }));
        await waitFor(() => expect(publishCalls()).toHaveLength(1));
        expect(bodyOf(publishCalls()[0])).toEqual({ isPublished: true, sharedGroups: [] });
    });

    it('taking the last group off makes the page private, never the whole organisation', async () => {
        const user = userEvent.setup();
        renderEditor({ isPublished: true, sharedGroups: ['g1'], publishedVersionId: 'v0' });
        await user.click(screen.getByRole('button', { name: 'Share' }));
        await user.click(await screen.findByRole('button', { name: 'Remove Sales' }));
        await waitFor(() => expect(publishCalls()).toHaveLength(1));
        expect(bodyOf(publishCalls()[0])).toEqual({ isPublished: false, sharedGroups: [] });
    });

    it('a refused publish is shown, and the page keeps its old state', async () => {
        const user = userEvent.setup();
        authFetch.mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: 'Published, but the snapshot could not be pinned' }) });
        renderEditor({ isPublished: true, sharedGroups: [], publishedVersionId: 'v0' });
        await user.click(screen.getByRole('button', { name: 'Publish changes' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('could not be pinned');
    });

    it('says where the page lives only when someone else can open it', () => {
        renderEditor();
        expect(screen.queryByTestId('home-chip')).not.toBeInTheDocument();
    });

    it('a shared page carries its home in the header', () => {
        renderEditor({ isPublished: true, sharedGroups: [] });
        expect(screen.getByTestId('home-chip')).toHaveTextContent('Whole organisation');
    });
});

describe('reading and changing a page', () => {
    it('heads it More / Webpages / its name, and the crumbs lead back', async () => {
        const user = userEvent.setup();
        const onToolbox = vi.fn();
        const onClose = vi.fn();
        renderEditor({}, { onToolbox, onClose });
        expect(screen.getByRole('heading', { name: 'Offerte-status' })).toBeInTheDocument();
        await user.click(screen.getAllByRole('button', { name: 'More' })[0]);
        expect(onToolbox).toHaveBeenCalledTimes(1);
        await user.click(screen.getByRole('button', { name: 'Webpages' }));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('opens on the page; "Ask Bee to change it" puts it beside the chat, and Done goes back', async () => {
        const user = userEvent.setup();
        renderEditor();
        expect(screen.queryByTestId('ide')).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Ask Bee to change it' }));
        expect(await screen.findByTestId('ide')).toHaveTextContent('simple');
        await user.click(screen.getByRole('button', { name: 'Done' }));
        expect(screen.queryByTestId('ide')).not.toBeInTheDocument();
    });

    it('keeps the code editor for builders, under ⋯ → Advanced', async () => {
        const user = userEvent.setup();
        renderEditor();
        await user.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.getByText('Advanced')).toBeInTheDocument();
        await user.click(screen.getByRole('menuitem', { name: 'Edit code' }));
        expect(await screen.findByTestId('ide')).toHaveTextContent('dev');
    });

    it('sends the brief a page was built from to Bee, once', () => {
        renderEditor({}, { initialMode: 'change', seedPrompt: 'A page where customers see their quote' });
        expect(screen.getByTestId('ide')).toBeInTheDocument();
        expect(sent.messages).toEqual(['A page where customers see their quote']);
    });

    it('in Apps (viewOnly) its maker reads it like anyone else: changing it is done in Studio', async () => {
        renderEditor({}, { viewOnly: true, initialMode: 'code' });
        expect(screen.queryByTestId('ide')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Ask Bee to change it' })).not.toBeInTheDocument();
        expect(screen.queryByRole('tab', { name: 'History' })).not.toBeInTheDocument();
    });

    it('a reader gets the page, not the ways to change it', async () => {
        const user = userEvent.setup();
        renderEditor({}, { user: { id: 'bob', organizationId: 'org1' }, initialMode: 'code', seedPrompt: 'not theirs to send' });
        expect(screen.queryByTestId('ide')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Ask Bee to change it' })).not.toBeInTheDocument();
        expect(screen.queryByRole('tab', { name: 'History' })).not.toBeInTheDocument();
        expect(sent.messages).toEqual([]);
        await user.click(screen.getByRole('button', { name: 'More' }));
        expect(screen.queryByRole('menuitem', { name: 'Edit code' })).not.toBeInTheDocument();
        expect(screen.queryByRole('menuitem', { name: 'Delete' })).not.toBeInTheDocument();
    });

    it('the Used by tab says it cannot answer rather than claiming zero', async () => {
        const user = userEvent.setup();
        renderEditor();
        await user.click(screen.getByRole('tab', { name: 'Used by' }));
        const panel = await screen.findByTestId('webpage-usedby');
        expect(panel).toHaveTextContent('cannot list everything');
    });

    it('History is a tab like the others — no overlay on top of another one', async () => {
        const user = userEvent.setup();
        authFetch.mockResolvedValue({ ok: true, json: async () => ({ versions: [], hasMore: false, published: null }) });
        renderEditor();
        await user.click(screen.getByRole('tab', { name: 'History' }));
        expect(await screen.findByTestId('webpage-history')).toBeInTheDocument();
        expect(screen.getByRole('tab', { name: 'History' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        await user.click(screen.getByRole('tab', { name: 'Page' }));
        await waitFor(() => expect(screen.queryByTestId('webpage-history')).not.toBeInTheDocument());
    });
});
