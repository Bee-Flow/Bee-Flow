import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';

import { getSourceMeta } from './sourceMeta';
import MeetingMetaLine from '../detail/MeetingMetaLine';
import LibraryEmptyState from '../library/LibraryEmptyState';
import MeetingCard from '../library/MeetingCard';
import MeetingRow from '../library/MeetingRow';
import { omitted, stub } from '@/test/mocks';
import { renderWithClient } from '@/test/render';
import type { ComponentProps } from 'react';

describe('getSourceMeta', () => {
    it('maps talk and talk-auto to a Talk chip', () => {
        const talk = getSourceMeta('talk');
        expect(talk!.label).toBe('Talk');
        expect(talk!.color).toBe('var(--type-ai)');
        expect(talk!.Icon).toBeTruthy();
        expect(talk!.title).toBeUndefined();

        const auto = getSourceMeta('talk-auto');
        expect(auto!.label).toBe('Talk');
        expect(auto!.color).toBe('var(--type-ai)');
        expect(auto!.title).toBe('Imported automatically');
    });

    it('maps gmeet to a Meet chip in Google green', () => {
        const meta = getSourceMeta('gmeet');
        expect(meta!.label).toBe('Meet');
        expect(meta!.color).toBe('var(--success)');
        expect(meta!.Icon).toBeTruthy();
    });

    it('maps nextcloud to a Nextcloud chip', () => {
        const meta = getSourceMeta('nextcloud');
        expect(meta!.label).toBe('Nextcloud');
        expect(meta!.color).toBe('var(--type-ai)');
        expect(meta!.Icon).toBeTruthy();
    });

    it('returns null for uploads, live recordings and unknown sources', () => {
        expect(getSourceMeta('upload')).toBeNull();
        expect(getSourceMeta('record')).toBeNull();
        expect(getSourceMeta('whatever')).toBeNull();
        expect(getSourceMeta(undefined)).toBeNull();
        expect(getSourceMeta(stub<Parameters<typeof getSourceMeta>[0]>(null))).toBeNull();
    });
});

const meeting = (source: string) => ({
    id: 't1', title: 'Weekly sync', createdAt: new Date().toISOString(),
    durationSeconds: 60, speakerCount: 2, source,
});

describe('source badges', () => {
    it('MeetingRow shows where an imported meeting came from as a badge: Meet, Teams; an upload carries none', () => {
        const { rerender } = render(<MeetingRow {...omitted<ComponentProps<typeof MeetingRow>>()} meeting={meeting('gmeet')} onClick={() => {}} />);
        expect(screen.getByTestId('meeting-source').textContent).toBe('Meet');
        rerender(<MeetingRow {...omitted<ComponentProps<typeof MeetingRow>>()} meeting={meeting('teams')} onClick={() => {}} />);
        expect(screen.getByTestId('meeting-source').textContent).toBe('Teams');
        rerender(<MeetingRow {...omitted<ComponentProps<typeof MeetingRow>>()} meeting={meeting('upload')} onClick={() => {}} />);
        expect(screen.queryByTestId('meeting-source')).toBeNull();
    });

    it('MeetingCard shows a Talk chip with the auto-import tooltip for talk-auto', () => {
        render(<MeetingCard {...omitted<ComponentProps<typeof MeetingCard>>()} meeting={meeting('talk-auto')} onClick={() => {}} />);
        const chip = screen.getByText('Talk');
        expect(chip.closest('[title="Imported automatically"]')).toBeTruthy();
    });

    it('the meeting page shows the source in its meta line', () => {
        render(<MeetingMetaLine meeting={meeting('nextcloud')} />);
        expect(screen.getByText('Nextcloud')).toBeTruthy();
    });
});

describe('LibraryEmptyState', () => {
    it('describes the real capture options instead of the removed bot', () => {
        // Which meeting apps it names depends on what the person uses (./LibraryEmptyState.test.tsx); unknown names none.
        renderWithClient(<LibraryEmptyState onCapture={() => {}} />);
        expect(screen.getByText('Record a meeting live, or upload a recording.')).toBeTruthy();
        expect(screen.queryByText(/send a bot/)).toBeNull();
    });
});
