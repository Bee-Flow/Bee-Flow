import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatusPill } from './StatusPill';

describe('ui/StatusPill', () => {
    it('says the status in words, with the step of a running item', () => {
        render(<StatusPill status="running" detail="Transcribing, about 3 min left" />);
        expect(screen.getByText(/Running/)).toHaveTextContent('Running · Transcribing, about 3 min left');
    });

    it('names every status in plain words, and keeps the colour on the dot only', () => {
        const { container } = render(
            <>
                <StatusPill status="waiting" />
                <StatusPill status="done" />
                <StatusPill status="failed" />
                <StatusPill status="paused" />
                <StatusPill status="draft" />
            </>,
        );
        for (const word of ['Waiting for you', 'Done', 'Failed', 'Paused', 'Draft']) expect(screen.getByText(word)).toBeInTheDocument();
        const failed = container.querySelector('[data-status="failed"]') as HTMLElement;
        expect(failed.className).toContain('text-[var(--ui-text)]');
        expect(failed.querySelector('[aria-hidden="true"]')?.className).toContain('bg-[var(--ui-danger)]');
    });

    it('takes the word of an item that names its own states, and keeps the colour of the status', () => {
        const { container } = render(<StatusPill status="done" label="Passed" />);
        expect(screen.getByText('Passed')).toBeInTheDocument();
        expect(screen.queryByText('Done')).not.toBeInTheDocument();
        expect(container.querySelector('[data-status="done"] [aria-hidden="true"]')?.className).toContain('bg-[var(--ui-success)]');
    });
});
