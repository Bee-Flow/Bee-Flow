import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import * as nc from '@/utils/ncDraft';
import { clearUser, setCurrentUser } from '@/utils/scopedStorage';
import { peekUnsentProject, peekUnsentQuestion, rememberUnsentQuestion } from '@/utils/unsentQuestion';
import { useRestoredQuestion } from './useRestoredQuestion';

function Composer({ userId, onProject }: { userId?: string; onProject?: (id: string) => void }) {
    const [input, setInput] = useState('');
    useRestoredQuestion(userId, setInput, onProject);
    return <textarea aria-label="Message" value={input} onChange={e => setInput(e.target.value)} />;
}

beforeEach(() => {
    sessionStorage.clear();
    setCurrentUser('u1');
    rememberUnsentQuestion('Failing question one');
    // A reload: the account is known from the profile, not yet registered for storage.
    setCurrentUser(null);
});

afterEach(() => { vi.restoreAllMocks(); });

describe('useRestoredQuestion', () => {
    it('does not consume another question when a Nextcloud draft opens', () => {
        const frame = document.createElement('iframe');
        vi.spyOn(nc, 'ncDraftSurface').mockReturnValue({ kind: 'onespace', frame, top: window });
        render(<Composer userId="u1" />);
        expect(screen.getByLabelText('Message')).toHaveValue('');
        expect(peekUnsentQuestion('u1')).toBe('Failing question one');
    });

    it('offers the question of a failed turn back after a reload, before the account is registered', () => {
        render(<Composer userId="u1" />);
        expect(screen.getByLabelText('Message')).toHaveValue('Failing question one');
        setCurrentUser('u1');
        expect(peekUnsentQuestion()).toBe('');
    });

    it('waits for the account and keeps the question until then', () => {
        const { rerender } = render(<Composer />);
        expect(screen.getByLabelText('Message')).toHaveValue('');
        rerender(<Composer userId="u1" />);
        expect(screen.getByLabelText('Message')).toHaveValue('Failing question one');
    });

    it('does not hand one account the question of another', () => {
        render(<Composer userId="u2" />);
        expect(screen.getByLabelText('Message')).toHaveValue('');
        expect(peekUnsentQuestion('u1')).toBe('Failing question one');
    });

    it('brings a private chat\'s question back inside the project it was asked in', () => {
        setCurrentUser('u1');
        rememberUnsentQuestion('Private failing question', 'p7');
        setCurrentUser(null);
        const onProject = vi.fn();
        render(<Composer userId="u1" onProject={onProject} />);
        expect(screen.getByLabelText('Message')).toHaveValue('Private failing question');
        expect(onProject).toHaveBeenCalledWith('p7');
        expect(peekUnsentProject('u1')).toBeNull();
    });

    it('names no project for a question asked outside one', () => {
        const onProject = vi.fn();
        render(<Composer userId="u1" onProject={onProject} />);
        expect(onProject).not.toHaveBeenCalled();
    });

    it('leaves nothing in the tab once the account signs out', () => {
        setCurrentUser('u1');
        rememberUnsentQuestion('again', 'p7');
        clearUser('u1');
        expect(peekUnsentQuestion('u1')).toBe('');
        expect(peekUnsentProject('u1')).toBeNull();
    });
});
