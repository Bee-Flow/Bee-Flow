import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import MeetingRow, { actionsPhrase, meetingStatus } from './MeetingRow';
import type { TranslateParams } from '@/hooks/useTranslation';
import { partial } from '@/test/mocks';

/**
 * One meeting in the Meetings list (redesign 5.6):
 *
 *   Overleg kantoorverhuizing                                Notes ready
 *   27 Nov · 39:00 · 3 actions open
 *
 * The status phrase reads the SERVER's list aggregates (transcriptionStore
 * LIST_AGGREGATES → actionsTotal / actionsOpen / failureReason). A list row
 * never carries `action_items`, so a row that counted them client-side always
 * said "0 open".
 */

const t = (key: string, fallback: string, vars?: TranslateParams) => String(fallback).replace(/\{(\w+)\}/g, (_, k) => String(vars?.[k] ?? ''));

const BASE = {
    id: 'm1',
    title: 'Update Bee Flow KNLTB',
    createdAt: '2026-07-27T09:00:00.000Z',
    durationSeconds: 3660,
    status: 'completed',
};

const row = () => screen.getByTestId('meeting-row').textContent || '';

describe('MeetingRow meta line', () => {
    it('date · duration · open actions, from the list aggregates', () => {
        render(<MeetingRow meeting={{ ...BASE, actionsTotal: 16, actionsOpen: 14 }} active={false} onClick={() => {}} />);
        expect(row()).toContain('14 actions open');
        expect(row()).toContain('1 h 1 min');
    });

    it('writes one open action in the singular', () => {
        render(<MeetingRow meeting={{ ...BASE, actionsTotal: 3, actionsOpen: 1 }} active={false} onClick={() => {}} />);
        expect(row()).toContain('1 action open');
        expect(row()).not.toContain('1 actions');
    });

    it('says "all done" when every action is ticked, and nothing when there are none', () => {
        const { rerender } = render(<MeetingRow meeting={{ ...BASE, actionsTotal: 3, actionsOpen: 0 }} active={false} onClick={() => {}} />);
        expect(row()).toContain('all done');

        rerender(<MeetingRow meeting={{ ...BASE, actionsTotal: 0, actionsOpen: 0 }} active={false} onClick={() => {}} />);
        expect(row()).not.toContain('all done');
        expect(row()).not.toContain('actions');
    });

    it('a failed note says what happened in plain words, never the engine\'s own sentence', () => {
        render(<MeetingRow meeting={{ ...BASE, status: 'failed', failureReason: 'Transcription failed: pyannote returned no speech. Check the audio and try again.' }} active={false} onClick={() => {}} />);
        expect(row()).toContain('no speech found');
        expect(row()).not.toMatch(/pyannote|Transcription failed:/);
    });

    it('a failed note with no reason still says it failed', () => {
        expect(actionsPhrase(partial<Parameters<typeof actionsPhrase>[0]>({ status: 'failed' }), t)).toBe('transcription failed');
    });

    it('a processing note counts no actions it does not have yet', () => {
        expect(actionsPhrase(partial<Parameters<typeof actionsPhrase>[0]>({ status: 'processing', actionsTotal: 4, actionsOpen: 4 }), t)).toBe('');
    });

    it('says who it is shared with', () => {
        render(<MeetingRow meeting={{ ...BASE, isPublished: true, sharedGroups: ['g1', 'g2'] }} active={false} onClick={() => {}} />);
        expect(row()).toContain('Shared with 2 groups');
    });

    it('marks the selected row for assistive tech and reports clicks', async () => {
        const user = userEvent.setup();
        const onClick = vi.fn();
        render(<MeetingRow meeting={BASE} active onClick={onClick} />);
        const button = screen.getByRole('button', { name: 'Update Bee Flow KNLTB' });
        expect(button.getAttribute('aria-current')).toBe('true');
        await user.click(button);
        expect(onClick).toHaveBeenCalledTimes(1);
    });
});

describe('the background status on a row', () => {
    const now = Date.parse('2026-11-27T12:00:00.000Z');

    it('"Transcribing" while Bee works on it, "Notes ready" for a day after, then nothing', () => {
        expect(meetingStatus({ ...BASE, status: 'processing' }, now)).toBe('transcribing');
        expect(meetingStatus({ ...BASE, createdAt: '2026-11-27T10:00:00.000Z' }, now)).toBe('ready');
        expect(meetingStatus({ ...BASE, createdAt: '2026-11-20T10:00:00.000Z' }, now)).toBeNull();
        expect(meetingStatus({ ...BASE, status: 'failed' }, now)).toBe('failed');
    });

    it('shows the status by name in the row', () => {
        const { rerender } = render(<MeetingRow meeting={{ ...BASE, status: 'processing' }} active={false} onClick={() => {}} />);
        expect(screen.getByText('Transcribing')).toBeTruthy();
        rerender(<MeetingRow meeting={{ ...BASE, createdAt: new Date().toISOString() }} active={false} onClick={() => {}} />);
        expect(screen.getByText('Notes ready')).toBeTruthy();
    });
});
