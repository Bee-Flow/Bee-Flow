import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import BuilderComposer from './BuilderComposer';
import { draftContextFor } from './useComposerDraft';
import type { ComposerDraft } from './useComposerDraft';

function Composer({ draft, onSend, composerRef }: { draft: ComposerDraft | null; onSend: () => void; composerRef: React.RefObject<HTMLTextAreaElement | null> }) {
    return (
        <BuilderComposer
            initialPrompt="" busy={false} composerRef={composerRef} onSend={onSend} onStop={() => {}} modelTiers={null} tier="auto"
            onTierChange={() => {}} forcedTier={null} workMode="build" onWorkModeChange={null} alwaysPlanLarge={false}
            onAlwaysPlanLargeChange={() => {}} draft={draft}
        />
    );
}

const box = () => screen.getByLabelText('Message the AI builder') as HTMLTextAreaElement;
const DRAFT = 'On the button “Send”, change what happens when it is clicked. I want it to ';

describe('the composer draft ("Change with AI")', () => {
    it('fills an empty box, keeps the trailing space and puts the caret at the end, without sending', () => {
        const onSend = vi.fn();
        const ref = createRef<HTMLTextAreaElement>();
        const { rerender } = render(<Composer draft={null} onSend={onSend} composerRef={ref} />);
        rerender(<Composer draft={{ text: DRAFT, n: 1 }} onSend={onSend} composerRef={ref} />);
        expect(box().value).toBe(DRAFT);
        expect(box().selectionStart).toBe(DRAFT.length);
        expect(onSend).not.toHaveBeenCalled();
    });

    it('appends to what the person typed, on a new line, and never loses it', async () => {
        const ref = createRef<HTMLTextAreaElement>();
        const { rerender } = render(<Composer draft={null} onSend={() => {}} composerRef={ref} />);
        await userEvent.setup().type(box(), 'Make it blue');
        rerender(<Composer draft={{ text: DRAFT, n: 1 }} onSend={() => {}} composerRef={ref} />);
        expect(box().value).toBe(`Make it blue\n${DRAFT}`);
        // The same draft again (a re-render) is not applied twice; a new one (n + 1) is.
        rerender(<Composer draft={{ text: DRAFT, n: 1 }} onSend={() => {}} composerRef={ref} />);
        expect(box().value).toBe(`Make it blue\n${DRAFT}`);
        rerender(<Composer draft={{ text: 'Second.', n: 2 }} onSend={() => {}} composerRef={ref} />);
        expect(box().value).toBe(`Make it blue\n${DRAFT}\nSecond.`);
    });
});

describe('draftContextFor', () => {
    const draft: ComposerDraft = { text: DRAFT, n: 1, context: { nodeId: 'cmp_b', actionId: 'act_x', event: 'onClick' } };
    it('hands the context to a turn that still holds the drafted request', () => {
        expect(draftContextFor(draft, `${DRAFT}turn it into a thank-you`)).toEqual(draft.context);
    });
    it('drops it when the request was rewritten away or there is none', () => {
        expect(draftContextFor(draft, 'something else')).toBeUndefined();
        expect(draftContextFor(null, DRAFT)).toBeUndefined();
        expect(draftContextFor({ text: DRAFT, n: 1 }, DRAFT)).toBeUndefined();
    });
});
