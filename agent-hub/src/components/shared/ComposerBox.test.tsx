// The shared composer shell, and the old chat import path that must keep working.

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import LegacyComposerBox from '../chat/InputArea/ComposerBox';
import ComposerBox, { COMPOSER_FRAME, ComposerShell } from './ComposerBox';

const noop = () => undefined;

describe('ComposerShell', () => {
    it('is a labelled form with the chat-composer card classes', () => {
        render(<ComposerShell label="Box" squareTop><span>x</span></ComposerShell>);
        const shell = screen.getByRole('form', { name: 'Box' });
        expect(shell).toHaveAttribute('data-testid', 'composer-box');
        expect(shell.className).toContain('chat-composer');
        expect(shell.className).toContain('rounded-t-none');
    });

    it('marks the focus with a darker line of its own, not a ring with an offset', () => {
        render(<ComposerShell label="Box"><textarea aria-label="Message" /></ComposerShell>);
        const classes = screen.getByRole('form', { name: 'Box' }).classList;
        expect([...classes]).toEqual(expect.arrayContaining(['border', 'border-[var(--ui-border)]', 'in-data-[input=keyboard]:focus-within:border-[var(--ui-text-subtle)]']));
        expect([...classes].filter((c) => /ring|outline|ui-focus/.test(c))).toEqual([]);
    });
});

describe('ComposerBox', () => {
    it('the chat composer wears the shared frame', () => {
        render(
            <ComposerBox attachments={[]} activeSkillIds={[]} agentAttachedSkillIds={[]} fileInputRef={null} handleFileSelect={noop}
                textareaRef={null} input="" setInput={noop} handleKeyDown={noop} handlePaste={noop} tools={null} actions={null} />,
        );
        const form = screen.getByTestId('chat-input-form');
        for (const c of COMPOSER_FRAME.split(' ')) expect(form).toHaveClass(c);
    });
});

describe('the chat import path', () => {
    it('still resolves to the same ComposerBox', () => {
        expect(LegacyComposerBox).toBe(ComposerBox);
    });
});
