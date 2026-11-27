import { render as rtlRender, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import InputArea from './InputArea';
import { invalidateShieldStatus } from '../../hooks/useShieldStatus';
import { queryWrapper } from '../../test/queryWrapper';

// The hooks under this tree read through React Query, so every render needs
// a client above it — a fresh one per render, never the app singleton.
const render = (ui, options) => rtlRender(ui, { wrapper: queryWrapper(), ...options });

/**
 * The Knowledge row of the composer's Tools menu (C3, was a pill): what this
 * chat is grounded on, and the one control that changes it.
 *
 * Two claims are being made every time it renders, and both are checkable by
 * nobody but us:
 *
 *   1. THE COUNT IS REAL. It is the selection narrowed to what /api/kb just
 *      returned — never the raw stored ids, which keep a base that was
 *      deleted, unshared, or taken out of chat long after the server stopped
 *      searching it.
 *   2. THE SILENCE IS REAL. With no list there is no pill, because "no
 *      knowledge bases" and "we could not ask" look the same to a reader and
 *      mean opposite things about where their answer came from. The failing
 *      fetch has its own test below for exactly that reason.
 *
 * And one thing that is not a claim but an outcome: a tick in the picker is
 * the SERVER's answer to a PATCH, not the click that caused it. A rejected
 * change leaves the selection where it was and says so.
 */

vi.mock('../skills/ActiveSkillChips', () => ({ default: () => null }));
vi.mock('../skills/SkillsPopover', () => ({ default: () => null }));
vi.mock('./Voice/VoiceInlinePanel', () => ({ default: () => <div /> }));
vi.mock('./Voice/useVoiceChatReady', () => ({ default: () => false }));

/** What a PATCH of the attached list should answer, per test. */
let patchReply = { ok: true, status: 200, body: { success: true, knowledgeBaseIds: [] } };
let patchCalls = [];

beforeEach(() => {
    patchCalls = [];
    patchReply = { ok: true, status: 200, body: { success: true, knowledgeBaseIds: [] } };
    invalidateShieldStatus();
    vi.spyOn(global, 'fetch').mockImplementation(async (url, options = {}) => {
        const href = String(url);
        if (/\/ai\/direct\/conversations\//.test(href) && options.method === 'PATCH') {
            patchCalls.push({ href, body: JSON.parse(options.body) });
            if (patchReply.throws) throw new Error('offline');
            return {
                ok: patchReply.ok,
                status: patchReply.status,
                json: async () => patchReply.body,
                text: async () => '',
            };
        }
        if (href.includes('/privacy/shield-status')) {
            return {
                ok: true,
                status: 200,
                json: async () => ({ enabled: false, source: 'off', action: null, failMode: 'fail_closed', guardReachable: false, euMode: false, coworkEnabled: false }),
                text: async () => '',
            };
        }
        const body = href.includes('/ai/user-settings')
            ? { isGoogleUser: false, enabledApps: null, orgEnabledIntegrations: null }
            : {};
        return { ok: true, status: 200, json: async () => body, text: async () => '' };
    });
});

const KB = (id, name, extra = {}) => ({ id, name, document_count: 3, usage_contexts: ['direct_chat'], ...extra });

/** A signed-in user: every signed-in account may see the picker. */
const USER = { id: 1, name: 'Tester' };

function Harness({ onIdsChange, ...props } = {}) {
    const [input, setInput] = useState('');
    const [ids, setIds] = useState(props.selectedKBIds || []);
    return (
        <InputArea
            onSendMessage={vi.fn()}
            onStopGenerating={vi.fn()}
            isLoading={false}
            directMode
            input={input}
            setInput={setInput}
            user={USER}
            directConversationId="conv-1"
            {...props}
            selectedKBIds={ids}
            onChangeKBIds={(next) => { setIds(next); if (onIdsChange) onIdsChange(next); }}
        />
    );
}

/** The Tools menu, opened; null when it has no rows at all (and so no button). */
const openTools = async () => {
    await screen.findByTestId('composer-tools-button');
    const button = screen.queryByTestId('composer-tools-menu-button');
    if (!button) return null;
    if (button.getAttribute('aria-expanded') !== 'true') await userEvent.setup().click(button);
    return screen.getByTestId('composer-tools-menu-panel');
};

/** The Knowledge row (opening the Tools menu for it), or null. */
const queryKnowledgeRow = async () => {
    await openTools();
    return screen.queryByTestId('composer-tool-knowledge');
};

const knowledgeRow = async () => {
    const row = await queryKnowledgeRow();
    expect(row).toBeInTheDocument();
    return row;
};

const openPicker = async () => {
    const user = userEvent.setup();
    await user.click(await knowledgeRow());
    return screen.findByTestId('composer-kb-picker');
};

describe('the Knowledge row — when it may not speak', () => {
    it('shows nothing at all while the list has not been fetched', async () => {
        render(<Harness availableKBs={null} />);
        expect(await queryKnowledgeRow()).toBeNull();
    });

    it('shows nothing when the fetch FAILED, even holding attached ids', async () => {
        // The path this whole design turns on. A call site that could not read
        // /api/kb passes null, and the pill that would otherwise say "none"
        // — while this chat is in fact grounded on two bases — stays away.
        render(<Harness availableKBs={null} selectedKBIds={['kb1', 'kb2']} />);
        expect(await queryKnowledgeRow()).toBeNull();
        expect(screen.queryByText(/knowledge/i)).not.toBeInTheDocument();
    });

    it('speaks once the list came back empty — that is an answer', async () => {
        render(<Harness availableKBs={[]} />);
        expect(await knowledgeRow()).toHaveTextContent(/^Knowledge$/);
    });

    it('stays away from an anonymous embed; Simple Mode no longer hides it (one composer everywhere)', async () => {
        const { rerender } = render(
            <InputArea
                onSendMessage={vi.fn()} onStopGenerating={vi.fn()} isLoading={false} directMode
                input="" setInput={vi.fn()} user={null}
                availableKBs={[KB('kb1', 'Handbook')]} selectedKBIds={[]} onChangeKBIds={vi.fn()}
            />,
        );
        expect(await queryKnowledgeRow()).toBeNull();

        rerender(
            <InputArea
                onSendMessage={vi.fn()} onStopGenerating={vi.fn()} isLoading={false} directMode
                input="" setInput={vi.fn()} user={{ ...USER, simpleMode: true }}
                availableKBs={[KB('kb1', 'Handbook')]} selectedKBIds={[]} onChangeKBIds={vi.fn()}
            />,
        );
        expect(await knowledgeRow()).toBeInTheDocument();
    });

    it('says nothing where there is nothing attached and no picker to offer', async () => {
        render(
            <InputArea
                onSendMessage={vi.fn()} onStopGenerating={vi.fn()} isLoading={false} directMode
                input="" setInput={vi.fn()} user={USER}
                availableKBs={[KB('kb1', 'Handbook')]} selectedKBIds={[]}
            />,
        );
        expect(await queryKnowledgeRow()).toBeNull();
    });
});

describe('the Knowledge row — telling without offering', () => {
    /**
     * The picker needs a host that can change the list (`onChangeKBIds`); the
     * GROUNDING does not. A chat that carries bases searches them for whoever
     * opens it, so a surface without the picker must still tell — otherwise
     * the retrieval is real and invisible, which is the failure the pill
     * exists to prevent, only quieter.
     */
    const reader = { id: 2, name: 'Reader' };

    it('states what a chat without the picker is grounded on', async () => {
        const user = userEvent.setup();
        render(
            <InputArea
                onSendMessage={vi.fn()} onStopGenerating={vi.fn()} isLoading={false} directMode
                input="" setInput={vi.fn()} user={reader} directConversationId="conv-1"
                availableKBs={[KB('kb1', 'Handbook')]} selectedKBIds={['kb1']}
            />,
        );
        const row = await knowledgeRow();
        expect(row).toHaveTextContent('Handbook');
        // A statement, not a control: inert, and no picker promised.
        expect(row).toBeDisabled();
        expect(row).not.toHaveAttribute('aria-haspopup');
        await user.click(row);
        expect(screen.queryByTestId('composer-kb-picker')).not.toBeInTheDocument();
    });

    it('stays a control for any signed-in account that may change the list', async () => {
        render(<Harness availableKBs={[KB('kb1', 'Handbook')]} selectedKBIds={['kb1']} />);
        const row = await knowledgeRow();
        expect(row).toBeEnabled();
        expect(row).toHaveAttribute('aria-haspopup', 'dialog');
    });

    it('says nothing where there is neither a picker nor a grounding', async () => {
        render(
            <InputArea
                onSendMessage={vi.fn()} onStopGenerating={vi.fn()} isLoading={false} directMode
                input="" setInput={vi.fn()} user={reader}
                availableKBs={[KB('kb1', 'Handbook')]} selectedKBIds={[]}
            />,
        );
        expect(await queryKnowledgeRow()).toBeNull();
    });
});

describe('the Knowledge row — what it counts', () => {
    it('names the one base it is grounded on', async () => {
        render(<Harness availableKBs={[KB('kb1', 'Handbook'), KB('kb2', 'Policies')]} selectedKBIds={['kb1']} />);
        expect(await knowledgeRow()).toHaveTextContent(/^Handbook$/);
        // The Tools button names it, so what grounds the answers is legible without opening the menu.
        expect(screen.getByTestId('composer-tools-menu-detail')).toHaveTextContent('Handbook');
        expect(screen.queryByTestId('composer-tools-menu-count')).toBeNull();
    });

    it('counts them once there is no room to name them', async () => {
        render(<Harness availableKBs={[KB('kb1', 'Handbook'), KB('kb2', 'Policies')]} selectedKBIds={['kb1', 'kb2']} />);
        const row = await knowledgeRow();
        expect(row).toHaveTextContent(/^Knowledge2$/);
        expect(row.getAttribute('title')).toBe('Grounded on Handbook, Policies');
    });

    it('does not count an id the server did not return', async () => {
        // 'ghost' still sits in the conversation's column; the server dropped
        // it from this read, so the pill drops it too.
        render(<Harness availableKBs={[KB('kb1', 'Handbook')]} selectedKBIds={['kb1', 'ghost']} />);
        expect(await knowledgeRow()).toHaveTextContent(/^Handbook$/);
    });

    it('does not count a base its owner kept out of chat', async () => {
        render(
            <Harness
                availableKBs={[KB('kb1', 'Handbook'), KB('kb2', 'Agent only', { usage_contexts: ['agent'] })]}
                selectedKBIds={['kb1', 'kb2']}
            />,
        );
        expect(await knowledgeRow()).toHaveTextContent(/^Handbook$/);
    });
});

describe('the Knowledge row — one owner for the picker', () => {
    it('opens the picker beside the Tools menu, and offers only chat-usable bases', async () => {
        render(
            <Harness availableKBs={[KB('kb1', 'Handbook'), KB('kb2', 'Agent only', { usage_contexts: ['agent'] })]} />,
        );
        const row = await knowledgeRow();
        expect(row).toHaveAttribute('aria-expanded', 'false');

        const panel = await openPicker();
        expect(row).toHaveAttribute('aria-expanded', 'true');
        // In the Tools menu's own flyout: the row is the one control that owns
        // `showKBPicker`, so the panel opens beside the thing clicked.
        expect(screen.getByTestId('composer-tools-menu-panel').parentElement.contains(panel)).toBe(true);
        expect(screen.getByText('Handbook')).toBeInTheDocument();
        expect(screen.queryByText('Agent only')).not.toBeInTheDocument();
    });

    it('has no row in the "+" menu that could fight it for the open state', async () => {
        const user = userEvent.setup();
        render(<Harness availableKBs={[KB('kb1', 'Handbook')]} />);
        await user.click(await screen.findByTestId('composer-tools-button'));
        const plus = screen.getByTestId('composer-tools-panel');
        expect(plus).toContainElement(screen.getByTestId('composer-tool-attach'));
        expect(plus.querySelector('[data-testid="composer-tool-knowledge"]')).toBeNull();
    });
});

describe('the Knowledge row — changing what a chat is grounded on', () => {
    it('saves the change and then shows what the SERVER stored', async () => {
        const user = userEvent.setup();
        // Two ticked in the UI, one stored: the server re-authorises, and the
        // composer follows the answer rather than its own request.
        patchReply = { ok: true, status: 200, body: { success: true, knowledgeBaseIds: ['kb1'] } };
        const onIdsChange = vi.fn();
        render(
            <Harness
                availableKBs={[KB('kb1', 'Handbook'), KB('kb2', 'Policies')]}
                selectedKBIds={['kb1']}
                onIdsChange={onIdsChange}
            />,
        );
        await openPicker();
        await user.click(screen.getByRole('checkbox', { name: /Policies/ }));

        await waitFor(() => expect(patchCalls).toHaveLength(1));
        expect(patchCalls[0].href).toContain('/ai/direct/conversations/conv-1');
        expect(patchCalls[0].body).toEqual({ knowledgeBaseIds: ['kb1', 'kb2'] });
        await waitFor(() => expect(onIdsChange).toHaveBeenCalledWith(['kb1']));
        // …and the picker shows that answer: Policies is not ticked.
        await waitFor(() => expect(screen.getByRole('checkbox', { name: /Policies/ })).not.toBeChecked());
        expect(screen.getByRole('checkbox', { name: /Handbook/ })).toBeChecked();
    });

    it('detaches everything through the same round trip', async () => {
        const user = userEvent.setup();
        patchReply = { ok: true, status: 200, body: { success: true, knowledgeBaseIds: [] } };
        const onIdsChange = vi.fn();
        render(
            <Harness availableKBs={[KB('kb1', 'Handbook')]} selectedKBIds={['kb1']} onIdsChange={onIdsChange} />,
        );
        await openPicker();
        await user.click(screen.getByText('Clear'));

        await waitFor(() => expect(patchCalls[0].body).toEqual({ knowledgeBaseIds: [] }));
        await waitFor(() => expect(onIdsChange).toHaveBeenCalledWith([]));
    });

    it('sends the confirmed ids only, so one dead id cannot wedge the picker', async () => {
        const user = userEvent.setup();
        // Resending 'ghost' would make the server refuse every later change
        // (400, nothing stored) — the picker would look broken, not stale.
        patchReply = { ok: true, status: 200, body: { success: true, knowledgeBaseIds: ['kb1', 'kb2'] } };
        render(
            <Harness
                availableKBs={[KB('kb1', 'Handbook'), KB('kb2', 'Policies')]}
                selectedKBIds={['kb1', 'ghost']}
            />,
        );
        await openPicker();
        await user.click(screen.getByRole('checkbox', { name: /Policies/ }));

        await waitFor(() => expect(patchCalls).toHaveLength(1));
        expect(patchCalls[0].body).toEqual({ knowledgeBaseIds: ['kb1', 'kb2'] });
    });

    it('keeps the selection and says why when the server refuses an id', async () => {
        const user = userEvent.setup();
        patchReply = {
            ok: false, status: 400,
            body: { error: 'One or more knowledge bases are not available', invalid: ['kb2'] },
        };
        const onIdsChange = vi.fn();
        render(
            <Harness
                availableKBs={[KB('kb1', 'Handbook'), KB('kb2', 'Policies')]}
                selectedKBIds={['kb1']}
                onIdsChange={onIdsChange}
            />,
        );
        await openPicker();
        await user.click(screen.getByRole('checkbox', { name: /Policies/ }));

        const error = await screen.findByTestId('composer-kb-error');
        expect(error).toHaveTextContent('not available to you');
        expect(onIdsChange).not.toHaveBeenCalled();
        expect(screen.getByRole('checkbox', { name: /Policies/ })).not.toBeChecked();
        expect(screen.getByRole('checkbox', { name: /Handbook/ })).toBeChecked();
    });

    it('says the change did not land when the network drops it', async () => {
        const user = userEvent.setup();
        patchReply = { throws: true };
        const onIdsChange = vi.fn();
        render(
            <Harness availableKBs={[KB('kb1', 'Handbook')]} selectedKBIds={[]} onIdsChange={onIdsChange} />,
        );
        await openPicker();
        await user.click(screen.getByRole('checkbox', { name: /Handbook/ }));

        expect(await screen.findByTestId('composer-kb-error')).toHaveTextContent('could not be saved');
        expect(onIdsChange).not.toHaveBeenCalled();
        expect(screen.getByRole('checkbox', { name: /Handbook/ })).not.toBeChecked();
    });

    it('names the owner rule rather than a generic failure on a 403', async () => {
        const user = userEvent.setup();
        patchReply = { ok: false, status: 403, body: { error: 'Only the owner can change the attached knowledge bases' } };
        render(<Harness availableKBs={[KB('kb1', 'Handbook')]} selectedKBIds={[]} />);
        await openPicker();
        await user.click(screen.getByRole('checkbox', { name: /Handbook/ }));
        expect(await screen.findByTestId('composer-kb-error')).toHaveTextContent('Only the owner');
    });

    it('holds the choice locally while the chat has no id to save it against', async () => {
        const user = userEvent.setup();
        // The conversation is created by the first turn, which carries the
        // list with it — there is nothing to PATCH yet.
        const onIdsChange = vi.fn();
        render(
            <Harness
                directConversationId={null}
                availableKBs={[KB('kb1', 'Handbook')]}
                selectedKBIds={[]}
                onIdsChange={onIdsChange}
            />,
        );
        await openPicker();
        await user.click(screen.getByRole('checkbox', { name: /Handbook/ }));

        await waitFor(() => expect(onIdsChange).toHaveBeenCalledWith(['kb1']));
        expect(patchCalls).toHaveLength(0);
        expect(screen.getByRole('checkbox', { name: /Handbook/ })).toBeChecked();
    });
});
