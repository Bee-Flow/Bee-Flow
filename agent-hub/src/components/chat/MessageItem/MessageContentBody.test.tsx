import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import MessageContentBody from './MessageContentBody';

/**
 * The error card's title (BFSF-184).
 *
 * A provider error relayed as `Chat error: API error 400: {"type":"error",...}`
 * contains both "Chat" and "type", and an old branch keyed on exactly those two
 * words titled it "Chat Agent Limit Reached". No limit was involved: it was a
 * prefill 400. The real per-type limit message still gets its own title.
 */
const errorMsg = (content: string) => ({ id: 'e-1', role: 'assistant', isError: true, content });

const PREFILL_400 = 'Chat error: API error 400: {"type":"error","error":{"type":"invalid_request_error",'
    + '"message":"This model does not support assistant message prefill. The conversation must end with a user message."}}';
const RATE_LIMIT = 'Chat error: API error 429: {"type":"error","error":{"type":"rate_limit_error",'
    + '"message":"Number of request tokens has exceeded your per-minute rate limit"}}';
const TYPE_LIMIT = 'You have reached your monthly Chat message limit (100 messages). Upgrade to an organization plan for higher limits.';

describe('MessageContentBody — error card title', () => {
    it('titles a relayed provider 400 as a generic error, not an agent limit', () => {
        render(<MessageContentBody msg={errorMsg(PREFILL_400)} reasoningVisible={false} sessionSkills={[]} />);
        expect(screen.getByText('Bee could not answer')).toBeInTheDocument();
        expect(screen.queryByText('Chat Agent Limit Reached')).not.toBeInTheDocument();
    });

    it('never titles a relayed provider rate-limit error "Chat Agent Limit Reached"', () => {
        render(<MessageContentBody msg={errorMsg(RATE_LIMIT)} reasoningVisible={false} sessionSkills={[]} />);
        expect(screen.queryByText('Chat Agent Limit Reached')).not.toBeInTheDocument();
    });

    it('keeps the monthly message-limit title for the real per-type limit', () => {
        render(<MessageContentBody msg={errorMsg(TYPE_LIMIT)} reasoningVisible={false} sessionSkills={[]} />);
        expect(screen.getByText('Monthly Message Limit Reached')).toBeInTheDocument();
    });
});

/**
 * BFSF-349: the turn failed AFTER some of its tools ran. The reply so far and
 * the "done before the error" line render as the answer; the card holds only
 * the error and says how far the turn got instead of "Bee could not answer".
 */
describe('MessageContentBody — error after completed actions', () => {
    const LEAD = 'Filing the ticket now.\n\nDone before the error: Create Issue.';
    const afterActions = {
        ...errorMsg(`${LEAD}\n\n${PREFILL_400}`),
        errorDetail: PREFILL_400,
        completedToolCount: 1,
    };

    it('titles the card with the completed actions, not a generic failure', () => {
        render(<MessageContentBody msg={afterActions} reasoningVisible={false} sessionSkills={[]} />);
        expect(screen.getByText('Stopped after 1 action')).toBeInTheDocument();
        expect(screen.queryByText('Bee could not answer')).not.toBeInTheDocument();
    });

    it('keeps the reply so far and the completed actions outside the error card', () => {
        render(<MessageContentBody msg={afterActions} reasoningVisible={false} sessionSkills={[]} />);
        expect(screen.getByText('Filing the ticket now.')).toBeInTheDocument();
        expect(screen.getByText(/Done before the error: Create Issue\./)).toBeInTheDocument();
        // The card body is the error alone.
        expect(screen.getByText(PREFILL_400)).toBeInTheDocument();
    });
});

/** T10: a message typed with line breaks (Shift+Enter, pasted code) keeps them in the person's own bubble. */
describe('MessageContentBody — the person\'s own message', () => {
    const CODE = 'Fix this:\nfunction a() {\n    return 1;\n}';

    it('keeps line breaks and leading spaces, and wraps long lines', () => {
        render(<MessageContentBody msg={{ id: 'u-1', role: 'user', content: CODE }} reasoningVisible={false} sessionSkills={[]} />);
        const el = screen.getByTestId('user-message-text');
        expect(el.textContent).toBe(CODE);
        expect(el.className).toContain('whitespace-pre-wrap');
        expect(el.className).toContain('break-words');
    });

    it('does not turn the person\'s text into markdown', () => {
        render(<MessageContentBody msg={{ id: 'u-2', role: 'user', content: '- one\n- two' }} reasoningVisible={false} sessionSkills={[]} />);
        expect(screen.getByTestId('user-message-text').textContent).toBe('- one\n- two');
        expect(document.querySelector('li')).toBeNull();
    });
});

/** A library file put into a chat ("Ask Bee" in Documents): the row's text is for the model; the person reads their own line. */
describe('MessageContentBody — a file from Documents in the chat', () => {
    const MODEL_LINE = 'The file "Brief.docx" (version 2) from Documents is part of this conversation. Change it with office_edit: each change becomes its next version in Documents, for everyone who can open it.';
    const opened = (canEdit: boolean) => ({ id: 'a-1', role: 'assistant', content: MODEL_LINE, fileOpen: { documentId: 'd1', name: 'Brief.docx', version: 2, canEdit } });

    it('says which file came from Documents and that a change becomes its next version, without the model\'s words', () => {
        render(<MessageContentBody msg={opened(true)} reasoningVisible={false} sessionSkills={[]} />);
        expect(screen.getByText('Brief.docx (version 2) from Documents is in this chat. Ask for a change and it becomes the next version in Documents.')).toBeInTheDocument();
        expect(screen.queryByText(/office_edit/)).not.toBeInTheDocument();
    });

    it('tells a reader that a change stays a copy in the chat', () => {
        render(<MessageContentBody msg={opened(false)} reasoningVisible={false} sessionSkills={[]} />);
        expect(screen.getByText('Brief.docx (version 2) from Documents is in this chat. You may only read it there: a change is kept as a copy in this chat.')).toBeInTheDocument();
    });
});

describe('MessageContentBody — citations of the answer\'s web sources', () => {
    const cited = (isStreaming: boolean) => ({
        id: 'a-2', role: 'assistant', isStreaming, content: 'The law starts in July ([Rijksoverheid](https://www.rijksoverheid.nl/wet)).',
        webSearches: [{ query: 'law', mode: 'web', searchedAt: '2026-12-07T10:00:00.000Z', sources: [{ url: 'https://www.rijksoverheid.nl/wet', title: 'New law', host: 'www.rijksoverheid.nl', site: 'Rijksoverheid' }] }],
    });

    it('draws a citation as a source chip, also while the answer is still written', () => {
        const { container, unmount } = render(<MessageContentBody msg={cited(false)} reasoningVisible={false} sessionSkills={[]} webSources />);
        expect(container.querySelectorAll('[data-source-chip]')).toHaveLength(1);
        expect(screen.getByRole('link', { name: 'New law (Rijksoverheid)' })).toBeInTheDocument();
        unmount();
        const streaming = render(<MessageContentBody msg={cited(true)} reasoningVisible={false} sessionSkills={[]} webSources />);
        expect(streaming.container.querySelectorAll('[data-source-chip]')).toHaveLength(1);
    });

    it('keeps the plain link where the answer\'s sources may not be shown', () => {
        const { container } = render(<MessageContentBody msg={cited(false)} reasoningVisible={false} sessionSkills={[]} />);
        expect(container.querySelector('[data-source-chip]')).toBeNull();
        expect(screen.getByRole('link', { name: 'Rijksoverheid' })).toHaveAttribute('target', '_blank');
    });
});
