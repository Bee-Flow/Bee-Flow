import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ActivityIndicator from './ActivityIndicator';

/** The line under a message that is still on its way, while no step or phase names what happens. */
describe('the waiting line', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('starts short, and says in plain words that the work goes on when it takes long', () => {
        render(<ActivityIndicator msg={{}} />);
        expect(screen.getByText('Thinking…')).toBeInTheDocument();
        act(() => { vi.advanceTimersByTime(9000); });
        expect(screen.getByText('Still working on it. A long answer or a file takes a little longer.')).toBeInTheDocument();
        act(() => { vi.advanceTimersByTime(25000); });
        expect(screen.getByText(/This takes longer than usual\. Bee is still working/)).toBeInTheDocument();
    });

    it('after a step it is writing the answer, not thinking', () => {
        render(<ActivityIndicator msg={{ toolHistory: [{ name: 'create_word_document', status: 'done' }, { name: 'sequentialthinking', status: 'done' }] }} />);
        // The card above owns the finished steps; this line says what comes after them.
        expect(screen.getByText('Writing the answer…')).toBeInTheDocument();
        act(() => { vi.advanceTimersByTime(9000); });
        expect(screen.getByText('Writing the answer. A long answer or a file takes a little longer.')).toBeInTheDocument();
    });

    it('a running step or a phase keeps its own line', () => {
        render(<ActivityIndicator msg={{ currentPhase: { stage: 'kb_search' } }} />);
        expect(screen.queryByText('Thinking…')).toBeNull();
    });

    it('names the file whose personal data is being protected, and the part it is on', () => {
        render(<ActivityIndicator msg={{ currentPhase: { stage: 'privacy_scan_file', detail: 'cv.pdf (2/3)' } }} />);
        expect(screen.getByText('Protecting personal data in cv.pdf (2/3)…')).toBeInTheDocument();
    });
});
