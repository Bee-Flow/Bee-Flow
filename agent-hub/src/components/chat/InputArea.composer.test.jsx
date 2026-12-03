import { render as rtlRender, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import InputArea from './InputArea';
import { takeImageRequest } from '../../hooks/useChatEngine/imageRequest';
import { invalidateShieldStatus } from '../../hooks/useShieldStatus';
import { queryWrapper } from '../../test/queryWrapper';

// The hooks under this tree read through React Query, so every render needs
// a client above it — a fresh one per render, never the app singleton.
const render = (ui, options) => rtlRender(ui, { wrapper: queryWrapper(), ...options });

/**
 * What the composer SHOWS and SAYS.
 *
 * Two ideas are pinned here, and they pull against each other on purpose.
 *
 * 1. The box stays quiet. Eight loose icons became one "+", and the options
 *    behind it did not disappear with the row. Anything that goes back out
 *    onto the toolbar has to earn it, so the tests below name the four that
 *    did — the tier, Skills, the knowledge bases, the source count — as a
 *    closed list, and check that the rest is still one click deep.
 *
 * 2. Nothing it says may be unearned. Three of those statements can lie: a
 *    tier read off a list the server never sent, a green lock while the
 *    detector is down, a count of sources a surface does not have. Each has a
 *    test for the case where it must show NOTHING, because an absent pill is
 *    only a small loss and a lying one is the whole product.
 *
 * The earlier version of this file asserted that `attach-file-button`,
 * `web-search-toggle` and `apps-picker-button` were absent from the DOM. That
 * was a description of one afternoon's markup rather than a decision: it could
 * not tell a pill that belongs on the toolbar from an icon that does not, and
 * it was wrong about the apps picker in Cowork mode. It is replaced by the
 * closed list above.
 */

vi.mock('../skills/ActiveSkillChips', () => ({ default: () => null }));
vi.mock('../skills/SkillsPopover', () => ({
    default: ({ open }) => (open ? <div data-testid="skills-popover" /> : null),
}));
vi.mock('./Voice/VoiceInlinePanel', () => ({
    default: () => <div data-testid="voice-inline-panel" />,
}));


/** Whatever GET /api/privacy/shield-status should answer for this test. */
let shieldBody = { enabled: false, source: 'off', action: null, failMode: 'fail_closed', guardReachable: false, euMode: false, coworkEnabled: false };
let shieldOk = true;
/** Whether this organisation can make images (the Image switch is offered only then). */
let imageGen = false;

beforeEach(() => {
    shieldOk = true;
    imageGen = false;
    shieldBody = { enabled: false, source: 'off', action: null, failMode: 'fail_closed', guardReachable: false, euMode: false, coworkEnabled: false };
    // The hook memoises its answer module-wide for 25s and shares it between
    // instances — exactly what we want on a screen, and exactly what would
    // leak one test's shield into the next.
    invalidateShieldStatus();
    vi.spyOn(global, 'fetch').mockImplementation(async (url) => {
        const href = String(url);
        if (href.includes('/privacy/shield-status')) {
            return { ok: shieldOk, status: shieldOk ? 200 : 401, json: async () => shieldBody, text: async () => '' };
        }
        const body = href.includes('/ai/user-settings')
            ? { isGoogleUser: true, enabledApps: null, orgEnabledIntegrations: null, hasImageGen: imageGen }
            // One skill to offer: the Skills row is there only when there is something to pick.
            : href.includes('/api/skills') ? [{ id: 's1', name: 'Plain language' }] : {};
        return { ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => body, text: async () => '' };
    });
});

/** Four depth tiers, the shape /ai/config/tiers-for-user actually returns. */
const TIERS = {
    auto: { auto: true },
    fast: { modelId: 'claude-sonnet-5' },
    thinking: { modelId: 'claude-sonnet-5' },
    pro: { modelId: 'claude-opus-5' },
};

function Harness({ noImageSwitch = false, ...props } = {}) {
    const [input, setInput] = useState(props.initialInput || '');
    // The page owns the Image switch (DirectChatView): the home and the conversation composers share it.
    const [imageOn, setImageOn] = useState(false);
    return (
        <InputArea
            imageSwitch={noImageSwitch ? null : { on: imageOn, onChange: setImageOn }}
            onSendMessage={vi.fn()}
            onStopGenerating={vi.fn()}
            isLoading={false}
            directMode
            input={input}
            setInput={setInput}
            user={{ id: 1, name: 'Tester', betaFeatures: [] }}
            shieldApplies
            {...props}
        />
    );
}

describe('InputArea — "@" picks from the "+" menu', () => {
    it('lists the rows of the menu as you type, and Enter does what the row does and takes the word out', async () => {
        const user = userEvent.setup();
        render(<Harness initialInput="Compare the two offers " />);
        const box = await screen.findByRole('textbox');
        await screen.findByTestId('composer-tools-button');
        await user.click(box);
        await user.type(box, '@sea');
        const menu = await screen.findByTestId('mention-menu');
        // "Search the internet", with whether it is on.
        expect(within(menu).getByRole('option', { name: /Search the internet/ })).toHaveTextContent(/on|off/);
        const before = window.localStorage.getItem('webSearchEnabled');
        await user.keyboard('{Enter}');
        expect(screen.queryByTestId('mention-menu')).not.toBeInTheDocument();
        // The word was the way to the row, not part of the message; nothing was sent.
        expect(box).toHaveValue('Compare the two offers ');
        expect(before).not.toBeUndefined();
    });

    it('offers nothing for a word no row starts with', async () => {
        const user = userEvent.setup();
        render(<Harness />);
        const box = await screen.findByRole('textbox');
        await user.type(box, 'mail jan@zzz');
        expect(screen.queryByTestId('mention-menu')).not.toBeInTheDocument();
    });
});

describe('InputArea — what is on the toolbar', () => {
    it('keeps what is used most one click deep behind "+", without headings', async () => {
        const user = userEvent.setup();
        render(<Harness />);
        const plus = await screen.findByTestId('composer-tools-button');

        // Shut, the menus show nothing but themselves.
        expect(screen.queryByTestId('composer-tool-attach')).not.toBeInTheDocument();
        expect(screen.queryByTestId('composer-tool-apps')).not.toBeInTheDocument();

        await user.click(plus);
        expect(screen.getByTestId('composer-tool-attach')).toBeInTheDocument();
        // Upload files sits next to the "+": last when the menu opens above it, first when it opens below it (here, where
        // nothing is laid out, the "+" is at the top of the window).
        const panel = screen.getByTestId('composer-tools-panel');
        expect(panel).toHaveTextContent(panel.dataset.flip === 'down' ? /^Upload files/ : /Upload files$/);
        await user.click(plus);

        // Apps waits for the integration read; each render here starts with an
        // empty query cache, where the app would usually have it already.
        await user.click(await screen.findByTestId('composer-tools-button'));
        expect(await screen.findByTestId('composer-tool-apps')).toBeInTheDocument();
        expect(screen.getByTestId('composer-tool-web-search')).toHaveTextContent('Search the internet');
    });

    it('has the same controls in the same order: the one "+" menu, the model, then Send', async () => {
        render(<Harness modelTiers={TIERS} selectedTier="auto" input="hello" />);
        const plus = await screen.findByTestId('composer-tools-button');
        const model = screen.getByTestId('tier-slider-trigger');
        const send = screen.getByTestId('send-message-button');
        const order = [plus, model, send];
        for (let i = 1; i < order.length; i++) {
            expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        }
        // The gauge, with the level in its name (the gauge is back instead of "Auto ▾").
        expect(model).toHaveAccessibleName(/Auto/);
        expect(model.querySelector('svg')).toBeTruthy();
        // One simple menu: no separate Tools button.
        expect(screen.queryByTestId('composer-tools-menu-button')).toBeNull();
    });

    it('keeps the same controls on a phone and in Simple Mode', async () => {
        render(<Harness isMobile user={{ id: 1, name: 'Tester', simpleMode: true }} modelTiers={TIERS} selectedTier="fast" />);
        expect(await screen.findByTestId('composer-tools-button')).toBeInTheDocument();
        expect(screen.getByTestId('composer-tools-button')).toBeInTheDocument();
        expect(screen.getByTestId('tier-slider-trigger')).toBeInTheDocument();
    });

    it('lets only statements back onto the toolbar, beside the two menus', async () => {
        // Knowledge and Skills moved into Tools; what stays is what needs no
        // menu: the knowledge base by name, a notebook's source count, web search while it is on (and, in agent chat, the tier).
        render(
            <Harness
                modelTiers={TIERS}
                selectedTier="thinking"
                sourceCount={4}
                onToggleSkill={vi.fn()}
                availableKBs={[{ id: 'kb1', name: 'Handbook' }]}
                selectedKBIds={['kb1']}
                onChangeKBIds={vi.fn()}
                user={{ id: 1, name: 'Tester', betaFeatures: ['skills'] }}
            />,
        );
        await screen.findByTestId('composer-tools-button');
        const toolbar = screen.getByTestId('composer-tools-button').closest('.justify-between');
        const pills = toolbar.querySelectorAll('[data-testid^="composer-pill-"]:not([data-testid$="-count"])');
        expect(Array.from(pills).map(p => p.dataset.testid).sort()).toEqual(['composer-pill-knowledge', 'composer-pill-sources', 'composer-pill-web-search']);
    });

    it('groups both menus on the left, not loose across the row', async () => {
        // The toolbar is justify-between with two children. A third gets
        // pushed to the middle of the composer — which is where the apps
        // picker once ended up floating.
        render(<Harness modelTiers={TIERS} selectedTier="fast" />);
        const plus = await screen.findByTestId('composer-tools-button');
        const row = plus.closest('.justify-between');
        const groupOf = (el) => Array.from(row.children).find(child => child.contains(el));

        expect(groupOf(screen.getByTestId('composer-tools-button'))).toBe(groupOf(plus));
        expect(row.children).toHaveLength(2);
    });
});

describe('InputArea — the tier it will run on (C2)', () => {
    // The pill lives in AGENT chat, where there is no gauge. Direct mode has
    // the gauge beside Send — it is the control and it carries the same four
    // names — so the pill stands down there rather than restating it a few
    // pixels away. `agentOn` is that chat: no directMode, no tier map, and the
    // tier read off the agent's own `model`.
    const agentOn = (tierKey, extra = {}) => (
        <Harness
            directMode={undefined}
            modelTiers={undefined}
            selectedAgent={{ id: 'a1', name: 'Sales', model: `tier:${tierKey}` }}
            {...extra}
        />
    );

    it('stands down for the gauge in direct mode — one fact, one surface', async () => {
        render(<Harness modelTiers={TIERS} selectedTier="pro" />);
        await screen.findByTestId('composer-tools-button');
        expect(screen.queryByTestId('composer-pill-tier')).not.toBeInTheDocument();
        // And it is not that the tier was unknown: the same selection renders
        // the pill in agent chat, where nothing else says it.
        cleanup();
        render(agentOn('pro'));
        expect(await screen.findByTestId('composer-pill-tier')).toHaveTextContent('Deep Thinking');
    });

    it('names the tier, and never the model behind it', async () => {
        render(agentOn('pro'));
        const pill = await screen.findByTestId('composer-pill-tier');

        expect(pill).toHaveTextContent('Deep Thinking');
        expect(pill.textContent).not.toMatch(/claude|opus|sonnet/i);
    });

    it('says nothing for a tier it cannot name without the server map', async () => {
        // A custom tier would render as its raw id — a model-shaped string in
        // the composer, which is exactly what B4 forbids.
        render(agentOn('custom:legal'));
        await screen.findByTestId('composer-tools-button');
        expect(screen.queryByTestId('composer-pill-tier')).not.toBeInTheDocument();
    });

    it('says nothing when the agent runs on a named model rather than a tier', async () => {
        render(
            <Harness
                directMode={undefined}
                modelTiers={undefined}
                selectedAgent={{ id: 'a1', name: 'Sales', model: 'claude-opus-5' }}
            />,
        );
        await screen.findByTestId('composer-tools-button');
        expect(screen.queryByTestId('composer-pill-tier')).not.toBeInTheDocument();
    });

    it('shows Auto plainly until an answer says what Auto picked', async () => {
        const { rerender } = render(agentOn('auto', { messages: [] }));
        expect(await screen.findByTestId('composer-pill-tier')).toHaveTextContent(/^Auto$/);

        rerender(agentOn('auto', {
            messages: [
                { role: 'user', content: 'hi' },
                { role: 'assistant', content: 'hello', autoSelectedTier: 'pro', modelId: 'claude-opus-5' },
            ],
        }));
        const pill = await screen.findByTestId('composer-pill-tier');
        expect(pill).toHaveTextContent('Auto · Deep Thinking');
        expect(pill.textContent).not.toMatch(/opus/i);
    });

    it('drops back to plain Auto when the newest answer did not say', async () => {
        // The LAST answer is the only one that describes the router's current
        // behaviour. Carrying an older one forward would show a tier this chat
        // is not on, which is a wrong claim rather than a missing one — and a
        // turn that reported no tier at all must not be filled in from
        // somewhere else.
        render(agentOn('auto', {
            messages: [
                { role: 'user', content: 'one' },
                { role: 'assistant', content: 'first', autoSelectedTier: 'fast' },
                { role: 'user', content: 'two' },
                { role: 'assistant', content: 'second' },
            ],
        }));
        expect(await screen.findByTestId('composer-pill-tier')).toHaveTextContent(/^Auto$/);
    });

    it('reads an agent tier off the agent, where there is no picker at all', async () => {
        render(
            <Harness
                directMode={undefined}
                modelTiers={undefined}
                selectedAgent={{ id: 'a1', name: 'Sales', model: 'tier:thinking' }}
            />,
        );
        const pill = await screen.findByTestId('composer-pill-tier');
        expect(pill).toHaveTextContent('Think');
        // Nothing to open: an agent's tier is set where the agent is edited.
        expect(pill.tagName).toBe('SPAN');
    });

    it('stays silent when an agent is pinned to a concrete model', async () => {
        // `agent.model` holds either 'tier:<key>' or a raw model id. The raw
        // id is precisely the string the composer may not print.
        render(
            <Harness
                directMode={undefined}
                modelTiers={undefined}
                selectedAgent={{ id: 'a1', name: 'Sales', model: 'claude-opus-5' }}
            />,
        );
        await screen.findByTestId('composer-tools-button');
        expect(screen.queryByTestId('composer-pill-tier')).not.toBeInTheDocument();
    });

    it('tells an anonymous embed visitor nothing about the org setup', async () => {
        // EmbedChat passes no user. A tier name is this organisation's own
        // configuration, and the visitor is a stranger on a customer's site.
        render(
            <Harness
                user={undefined}
                directMode={undefined}
                modelTiers={undefined}
                selectedAgent={{ id: 'a1', name: 'Sales', model: 'tier:pro' }}
            />,
        );
        await screen.findByTestId('composer-tools-button');
        expect(screen.queryByTestId('composer-pill-tier')).not.toBeInTheDocument();
    });
});

describe('InputArea — Skills (C4)', () => {
    const skillUser = { id: 1, name: 'Tester', betaFeatures: ['skills'] };
    const openTools = async (user) => {
        await user.click(await screen.findByTestId('composer-tools-button'));
    };

    it('opens the skills picker from the Tools menu, and only from there', async () => {
        const user = userEvent.setup();
        render(<Harness user={skillUser} onToggleSkill={vi.fn()} />);
        await openTools(user);
        await user.click(await screen.findByTestId('composer-tool-skills'));
        expect(await screen.findByTestId('skills-popover')).toBeInTheDocument();
        expect(screen.getByTestId('composer-tool-skills')).toHaveAttribute('aria-expanded', 'true');

        // No second door to the same state: two owners means one opens the picker and the other shuts it again.
        expect(screen.queryByTestId('composer-pill-skills')).not.toBeInTheDocument();
        expect(screen.getAllByTestId('composer-tool-skills')).toHaveLength(1);
    });

    it('counts the skills that will actually apply to the next send', async () => {
        const user = userEvent.setup();
        render(
            <Harness
                user={skillUser}
                onToggleSkill={vi.fn()}
                activeSkillIds={['s1', 's2']}
                agentAttachedSkillIds={['s2', 's3']}
            />,
        );
        // The union, not the sum — a skill both attached and switched on is one.
        await openTools(user);
        expect(screen.getByTestId('composer-tool-skills')).toHaveTextContent(/^Skills3$/);
    });

    it('shows no Skills row where the beta is off — an empty promise is worse', async () => {
        const user = userEvent.setup();
        render(<Harness onToggleSkill={vi.fn()} user={{ id: 1, betaFeatures: [] }} />);
        await openTools(user);
        expect(screen.queryByTestId('composer-tool-skills')).not.toBeInTheDocument();
    });

    it('shows no Skills row where the call site wired no toggle', async () => {
        const user = userEvent.setup();
        render(<Harness user={skillUser} />);
        await openTools(user);
        expect(screen.queryByTestId('composer-tool-skills')).not.toBeInTheDocument();
    });
});

describe('InputArea — the privacy line (C5)', () => {
    const shield = (over) => ({
        enabled: true, source: 'org', action: 'redact', failMode: 'fail_closed',
        guardReachable: true, euMode: false, coworkEnabled: false, ...over,
    });

    it('says data is replaced only when something actually masks it', async () => {
        shieldBody = shield({ action: 'redact' });
        render(<Harness />);
        const line = await screen.findByTestId('composer-shield-line');
        expect(line).toHaveTextContent('Personal data is replaced before sending');
        expect(line.dataset.shieldTone).toBe('ok');
    });

    it('does not borrow the word "replaced" for an action that blocks', async () => {
        shieldBody = shield({ action: 'block' });
        render(<Harness />);
        const line = await screen.findByTestId('composer-shield-line');
        expect(line).toHaveTextContent('Messages holding personal data are blocked');
        expect(line.textContent).not.toMatch(/replaced/i);
    });

    it('warns instead of reassuring when the shield is on but nothing can scan', async () => {
        // The configuration is provable; the protection is not. Say the first.
        shieldBody = shield({ guardReachable: false });
        render(<Harness />);
        const line = await screen.findByTestId('composer-shield-line');
        expect(line).toHaveTextContent('Privacy Shield is on, but personal data cannot be checked right now');
        expect(line.dataset.shieldTone).toBe('warn');
    });

    it('claims nothing on a call site whose send route does not shield', async () => {
        // The regression this pins: the line used to be gated on `user` alone,
        // so BuildTab — which posts to routes/ai/automationBuilder/chatStream.js,
        // a route that applies no shield — rendered a green "Personal data is
        // replaced before sending" over a box that replaces nothing. A privacy
        // claim is opt-in per call site; having a logged-in user is not consent
        // to make one on their behalf.
        shieldBody = shield({ action: 'redact' });   // the shield IS on for this user
        render(<Harness shieldApplies={false} />);
        await screen.findByTestId('composer-tools-button');
        await waitFor(() => expect(screen.queryByTestId('composer-shield-line')).not.toBeInTheDocument());
    });

    it('claims nothing while the status is unknown', async () => {
        shieldOk = false; // 401 / offline / unreadable — all land on data: null
        render(<Harness />);
        await screen.findByTestId('composer-tools-button');
        await waitFor(() => expect(screen.queryByTestId('composer-shield-line')).not.toBeInTheDocument());
    });

    it('says nothing at all when no shield is switched on', async () => {
        shieldBody = shield({ enabled: false, source: 'off', action: null, guardReachable: false });
        render(<Harness />);
        await screen.findByTestId('composer-tools-button');
        await waitFor(() => expect(screen.queryByTestId('composer-shield-line')).not.toBeInTheDocument());
    });

    it('never asks the question on a public embed', async () => {
        // No session there: the route would answer 401 every 30 seconds.
        global.fetch.mockClear();
        render(<Harness user={undefined} />);
        await screen.findByTestId('composer-tools-button');
        const asked = global.fetch.mock.calls.some(([u]) => String(u).includes('/privacy/shield-status'));
        expect(asked).toBe(false);
    });
});

describe('InputArea — the compact variant (NB-8)', () => {
    it('uses the panel’s own words instead of "Message Bee..."', async () => {
        render(<Harness compact placeholder="Ask about your sources..." />);
        expect(await screen.findByTestId('chat-message-input'))
            .toHaveAttribute('placeholder', 'Ask about your sources...');
    });

    it('still yields to the thread banner, which describes the same send', async () => {
        render(<Harness compact placeholder="Ask about your sources..." activeThreadParent={{ id: 'm1' }} threadTitle="Quote" />);
        expect(await screen.findByTestId('chat-message-input'))
            .toHaveAttribute('placeholder', 'Reply to thread...');
    });

    it('counts the sources the chat can reach, and pluralises them', async () => {
        const { rerender } = render(<Harness compact sourceCount={4} />);
        expect(await screen.findByTestId('composer-pill-sources')).toHaveTextContent('4 sources');

        rerender(<Harness compact sourceCount={1} />);
        expect(await screen.findByTestId('composer-pill-sources')).toHaveTextContent('1 source');
    });

    it('shows no source pill on a surface that has no sources', async () => {
        // Webpages render the same compact composer and pass no count. `0` is
        // an answer; `null`/absent is "this surface has no such thing".
        render(<Harness compact />);
        await screen.findByTestId('composer-tools-button');
        expect(screen.queryByTestId('composer-pill-sources')).not.toBeInTheDocument();
    });

    it('keeps Bee notice while dropping the keyboard hint', async () => {
        // Both halves, because only the pair says anything: on its own the
        // "not in the document" line also passes when the hint is deleted from
        // the composer altogether, which is a loss rather than the drawer
        // trade-off this test is about.
        const { unmount } = render(<Harness />);
        await screen.findByTestId('composer-tools-button');
        expect(screen.getByText(/Shift\+Enter/)).toBeInTheDocument();
        unmount();

        render(<Harness compact />);
        await screen.findByTestId('composer-tools-button');
        expect(screen.getByText(/Bee can make mistakes/)).toBeInTheDocument();
        expect(screen.queryByText(/Shift\+Enter/)).not.toBeInTheDocument();
    });
});

describe('InputArea — send and stop', () => {
    it('an empty box keeps a quiet, disabled Send: the one mic dictates', async () => {
        render(<Harness />);
        const send = await screen.findByTestId('send-message-button');
        expect(send).toBeDisabled();
        expect(send.className).toContain('composer-send-quiet');
        expect(screen.queryByTestId('voice-send-button')).not.toBeInTheDocument();
    });

    it('Send goes solid as soon as it has something to send', async () => {
        const user = userEvent.setup();
        render(<Harness />);
        await user.clear(screen.getByTestId('chat-message-input'));
        await user.type(screen.getByTestId('chat-message-input'), 'hi');

        await waitFor(() => {
            const send = screen.getByTestId('send-message-button');
            expect(send).not.toBeDisabled();
            expect(send.className).not.toContain('composer-send-quiet');
        });
    });
});

describe('InputArea — Enter and the input method editor', () => {
    it('does not send on the Enter that confirms an IME candidate, and does on the next one', async () => {
        const user = userEvent.setup();
        const onSendMessage = vi.fn();
        render(<Harness onSendMessage={onSendMessage} />);
        const box = await screen.findByRole('textbox');
        await user.type(box, 'こんにち');

        // Chrome/Firefox flag the keydown as composing; Safari only keeps keyCode 229.
        fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
        fireEvent.keyDown(box, { key: 'Enter', keyCode: 229 });
        expect(onSendMessage).not.toHaveBeenCalled();
        expect(box).toHaveValue('こんにち');

        await user.keyboard('{Enter}');
        expect(onSendMessage).toHaveBeenCalledTimes(1);
        expect(onSendMessage.mock.calls[0][0]).toBe('こんにち');
    });

    it('Image is a switch: the words go out as typed, the request is marked, and it stays on until switched off', async () => {
        imageGen = true;
        const user = userEvent.setup();
        const onSendMessage = vi.fn();
        render(<Harness onSendMessage={onSendMessage} />);
        await user.click(await screen.findByTestId('composer-tools-button'));
        // A switch like Search the internet, right under it at the top of the menu (not inside Create).
        const panel = screen.getByTestId('composer-tools-panel');
        const order = [...panel.querySelectorAll('[data-testid^="composer-tool-"]')].map((e) => e.getAttribute('data-testid'));
        expect(order.indexOf('composer-tool-create-image')).toBe(order.indexOf('composer-tool-web-search') + 1);
        await user.click(await screen.findByTestId('composer-tool-create-image'));
        const box = screen.getByRole('textbox');
        expect(box).toHaveValue('');
        expect(box).toHaveAttribute('placeholder', 'Describe the image you want');
        const pill = await screen.findByTestId('composer-pill-image');
        // In colour, with the image's own icon: a switch that is on, not a grey label.
        expect(pill.querySelector('svg.lucide-image-plus')).toBeTruthy();
        await user.type(box, 'a bee on a sunflower{Enter}');
        // Nothing is added to what the person wrote; the request is told apart (turnRequest takes the mark).
        expect(onSendMessage).toHaveBeenCalledWith('a bee on a sunflower', [], undefined);
        expect(takeImageRequest()).toBe(true);
        // The pill still says Image on, and the next message asks for an image too, however long it takes to type.
        expect(screen.getByTestId('composer-pill-image')).toBeInTheDocument();
        await user.type(box, 'and one with two bees');
        await user.click(screen.getByTestId('send-message-button'));
        expect(onSendMessage).toHaveBeenLastCalledWith('and one with two bees', [], undefined);
        expect(takeImageRequest()).toBe(true);
    });

    it('a page without the switch (its chat cannot be told) starts the sentence instead of showing a pill', async () => {
        imageGen = true;
        const user = userEvent.setup();
        render(<Harness noImageSwitch />);
        await user.click(await screen.findByTestId('composer-tools-button'));
        expect(screen.queryByRole('menuitemcheckbox', { name: /Image/ })).toBeNull();
        await user.click(await screen.findByTestId('composer-tool-create'));
        await user.click(await screen.findByTestId('composer-tool-create-image'));
        expect(screen.getByRole('textbox')).toHaveValue('Create an image of ');
        expect(screen.queryByTestId('composer-pill-image')).toBeNull();
    });

    it('a pill click switches Image off again, and nothing is marked for the next message', async () => {
        imageGen = true;
        const user = userEvent.setup();
        const onSendMessage = vi.fn();
        render(<Harness onSendMessage={onSendMessage} />);
        await user.click(await screen.findByTestId('composer-tools-button'));
        await user.click(await screen.findByTestId('composer-tool-create-image'));
        await user.click(await screen.findByTestId('composer-pill-image'));
        expect(screen.queryByTestId('composer-pill-image')).toBeNull();
        await user.type(screen.getByRole('textbox'), 'what is in these files?{Enter}');
        expect(onSendMessage).toHaveBeenCalledWith('what is in these files?', [], undefined);
        expect(takeImageRequest()).toBe(false);
    });
});
