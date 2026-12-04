import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import MessageItem from './index';

/** A line the app wrote into the chat (a file put in from Documents, a version restored) is no AI answer: no retry, no thumbs. */
describe('a line the app wrote', () => {
    it('has no actions of an answer; an answer has them', () => {
        const onRetry = vi.fn();
        const { unmount } = render(<MessageItem idx={0} onRetry={onRetry}
            msg={{ id: 'f', role: 'assistant', content: 'The file is part of this conversation.', fileOpen: { documentId: 'd1', name: 'Brief.docx', version: 2, canEdit: true } }} />);
        expect(screen.queryByRole('button', { name: /retry|again/i })).toBeNull();
        expect(screen.queryByRole('button', { name: /helpful|good|bad/i })).toBeNull();
        unmount();
        render(<MessageItem idx={0} onRetry={onRetry} msg={{ id: 'a', role: 'assistant', content: 'Het antwoord.' }} />);
        expect(screen.getAllByRole('button').length).toBeGreaterThan(0);
    });
});
