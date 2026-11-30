import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import InsightsPanel from './InsightsPanel';
import type { ComponentProps } from 'react';
import { partial, omitted } from '@/test/mocks';

// 10-minute meeting: Tom talks 0–5:00 (flagged monologue) and 6:40–7:30,
// Sandra fills the rest. Chapters split at 2:00.
const MEETING = {
    durationSeconds: 600,
    segments: [
        { speaker: 'Tom Smit', start: 0, end: 300, text: 'lang verhaal' },
        { speaker: 'Sandra', start: 300, end: 400, text: 'reactie' },
        { speaker: 'Tom Smit', start: 400, end: 450, text: 'vervolg' },
        { speaker: 'Sandra', start: 450, end: 500, text: 'afronding? echt?' },
    ],
    speakers: [
        { id: 'Tom Smit', speakingSeconds: 350, summary: 'Tom demonstreerde de tool en nam de wensen op.' },
        { id: 'Sandra', speakingSeconds: 150 }, // no contribution written yet
    ],
    chapters: [
        { title: 'Opening', start: '00:00' },
        { title: 'MFA', start: '02:00' },
    ],
    actionItems: [
        { id: 'a1', text: 'MFA uitrollen', assignee: 'Tom Smit', timestamp: '03:00', done: false },
        { id: 'a2', text: 'Nog te verdelen', assignee: 'Niet toegewezen', timestamp: '', done: false },
    ],
    decisions: [{ id: 'd1', text: 'We gaan door', timestamp: '04:00' }],
    questions: [{ id: 'q1', text: 'Wie regelt de licenties?', timestamp: '05:00', open: true }],
    attendees: ['Tom Smit', 'Sandra', 'Marijke'],
};

const R = (props: Partial<ComponentProps<typeof InsightsPanel>> = {}) => render(
    <InsightsPanel {...omitted<ComponentProps<typeof InsightsPanel>>()} meeting={partial<ComponentProps<typeof InsightsPanel>['meeting']>(MEETING)} onSeek={() => {}} {...props} />,
);
/** A card shows its essentials; "Details" opens the full table the old sub-tab showed. */
async function openCard(name: string) {
    const card = screen.getByRole('region', { name });
    await userEvent.setup().click(within(card).getByRole('button', { name: 'Details' }));
    return card;
}

describe('InsightsPanel — headline row and card grid', () => {
    afterEach(cleanup);

    it('shows the three headline numbers as a quiet row, with no tab strip', () => {
        R();
        const row = screen.getByTestId('insights-stats');
        expect(within(row).getByText('Balance')).toBeTruthy();
        expect(within(row).getByText('Interactivity')).toBeTruthy();
        expect(within(row).getByText('Silence')).toBeTruthy();
        expect(screen.queryByRole('tablist')).toBeNull();
    });

    it('explains each headline number in a tooltip on focus', async () => {
        const user = userEvent.setup();
        R();
        await user.tab();
        expect(screen.getByRole('tooltip').textContent).toBe('How evenly the speaking time was shared');
    });

    it('draws a card per subject, two columns from 1280 and three from 1800 px', () => {
        R();
        for (const name of ['Overview', 'People', 'Follow-up', 'Topics', 'Flow']) expect(screen.getByRole('region', { name })).toBeTruthy();
        const grid = screen.getByRole('region', { name: 'People' }).parentElement as HTMLElement;
        expect(grid.className).toContain('min-[1280px]:grid-cols-2');
        expect(grid.className).toContain('min-[1800px]:grid-cols-3');
    });

    it('opens and closes the details of one card; the essentials give way to them', async () => {
        const user = userEvent.setup();
        R();
        const card = screen.getByRole('region', { name: 'People' });
        const toggle = within(card).getByRole('button', { name: 'Details' });
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        expect(within(card).queryByText('Did not speak')).toBeNull();
        await user.click(toggle);
        expect(within(card).getByText('Did not speak')).toBeTruthy();
        await user.click(within(card).getByRole('button', { name: 'Hide details' }));
        expect(within(card).queryByText('Did not speak')).toBeNull();
    });

    it('shows no card for a subject without data', () => {
        const bare = { ...MEETING, chapters: [], tags: [], actionItems: [], decisions: [], questions: [] };
        R({ meeting: partial<ComponentProps<typeof InsightsPanel>['meeting']>(bare) });
        expect(screen.queryByRole('region', { name: 'Topics' })).toBeNull();
        expect(screen.queryByRole('region', { name: 'Follow-up' })).toBeNull();
        expect(screen.getByRole('region', { name: 'Flow' })).toBeTruthy();
    });

    it('renders the empty state for a meeting without segments', () => {
        R({ meeting: partial<ComponentProps<typeof InsightsPanel>['meeting']>({ durationSeconds: 0, segments: [], speakers: [] }) });
        expect(screen.getByText(/Not enough data/i)).toBeTruthy();
        expect(screen.queryByRole('region', { name: 'People' })).toBeNull();
    });

    it('shows the talk-share bars on the People card without opening anything', () => {
        R();
        const rows = within(screen.getByRole('list', { name: 'Talk time' })).getAllByRole('listitem');
        expect(rows).toHaveLength(2);
        expect(rows[0].textContent).toContain('70%');
    });

    it('shows the follow-up essentials on its card', () => {
        R();
        const card = screen.getByRole('region', { name: 'Follow-up' });
        for (const label of ['Open', 'Without an owner', 'With a deadline', 'Decisions made']) expect(within(card).getByText(label)).toBeTruthy();
    });
});

describe('InsightsPanel — Overview card', () => {
    beforeEach(() => window.localStorage.clear());
    afterEach(cleanup);

    it('summarises the headline facts and jumps to them', async () => {
        const user = userEvent.setup();
        const onSeek = vi.fn();
        R({ onSeek });
        await openCard('Overview');
        expect(screen.getByText('Longest monologue')).toBeTruthy();
        expect(screen.getByText('Biggest topic')).toBeTruthy();
        expect(screen.getByText('People who spoke')).toBeTruthy();
        // Tom's longest uninterrupted stretch starts at 0.
        await user.click(screen.getByRole('button', { name: '5:00' }));
        expect(onSeek).toHaveBeenCalledWith(0);
    });

    it('counts the silent invitee', async () => {
        R();
        await openCard('Overview');
        expect(screen.getByText('1 silent')).toBeTruthy();
    });
});

describe('InsightsPanel — People details', () => {
    beforeEach(() => window.localStorage.clear());
    afterEach(cleanup);

    async function renderPeople(props = {}) {
        R(props);
        await openCard('People');
    }

    it('ranks speakers by talk time and shows delivery numbers', async () => {
        await renderPeople();
        const rows = within(screen.getByRole('list', { name: 'Talk time' })).getAllByRole('listitem');
        expect(rows).toHaveLength(2);
        expect(rows[0].textContent).toContain('Tom Smit');
        expect(rows[0].textContent).toContain('70%');
        expect(rows[1].textContent).toContain('30%');
        // Turns / questions / listening render per row.
        expect(rows[0].textContent).toContain('Turns');
        expect(rows[1].textContent).toContain('Questions');
    });

    it('floats the viewer to the top with a "you" badge', async () => {
        await renderPeople({ viewerName: 'Sandra' });
        const rows = within(screen.getByRole('list', { name: 'Talk time' })).getAllByRole('listitem');
        expect(rows[0].textContent).toContain('Sandra');
        expect(rows[0].textContent).toContain('you');
    });

    it('names the invitee who never spoke', async () => {
        await renderPeople();
        expect(screen.getByText('Did not speak')).toBeTruthy();
        expect(screen.getByText('Marijke')).toBeTruthy();
    });

    it('expands one contribution at a time, and none for a speaker without one', async () => {
        const user = userEvent.setup();
        await renderPeople();
        expect(screen.getAllByRole('button', { name: /contribution/i })).toHaveLength(1);
        const toggle = screen.getByRole('button', { name: 'Show contribution' });
        expect(toggle.getAttribute('aria-expanded')).toBe('false');
        await user.click(toggle);

        const prose = screen.getByText('Tom demonstreerde de tool en nam de wensen op.');
        const open = screen.getByRole('button', { name: 'Hide contribution' });
        expect(open.getAttribute('aria-controls')).toBe(prose.getAttribute('id'));
        await user.click(open);
        expect(screen.queryByText('Tom demonstreerde de tool en nam de wensen op.')).toBeNull();
    });

    it('seeks to the longest monologue on click', async () => {
        const user = userEvent.setup();
        const onSeek = vi.fn();
        R({ onSeek });
        const card = await openCard('People');
        await user.click(within(card).getByRole('button', { name: '5:00' }));
        expect(onSeek).toHaveBeenCalledWith(0);
    });
});

describe('InsightsPanel — Flow, Topics and Follow-up details', () => {
    beforeEach(() => window.localStorage.clear());
    afterEach(cleanup);

    it('shows conversation dynamics and jumps into a quiet stretch', async () => {
        const user = userEvent.setup();
        const onSeek = vi.fn();
        R({ onSeek });
        await openCard('Flow');
        expect(screen.getByText('Turn-taking rhythm')).toBeTruthy();
        expect(screen.getByText('Airtime over time')).toBeTruthy();
        expect(screen.getByText('Time in long monologues')).toBeTruthy();
        // 8:20 → 10:00 is the lead-out (nobody speaks after 500s).
        expect(screen.getByText('After the last word')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: '1:40' }));
        expect(onSeek).toHaveBeenCalledWith(500);
    });

    it('breaks topics down by time and owner, and seeks to one', async () => {
        const user = userEvent.setup();
        const onSeek = vi.fn();
        R({ onSeek });
        await openCard('Topics');
        expect(screen.getByText('Time per topic')).toBeTruthy();
        // MFA runs 2:00 → 10:00 and Tom holds most of it.
        expect(screen.getByRole('button', { name: /MFA.*8:00/ })).toBeTruthy();
        // Tom holds the floor in both chapters, so both rows name him.
        expect(screen.getAllByText(/Mostly Tom Smit/)).toHaveLength(2);
        expect(screen.getByText('Action items per topic')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'MFA (2:00)' }));
        expect(onSeek).toHaveBeenCalledWith(120);
    });

    it('reports follow-up health and unanswered questions', async () => {
        const user = userEvent.setup();
        const onSeek = vi.fn();
        R({ onSeek });
        const card = await openCard('Follow-up');
        expect(screen.getByText('Without an owner')).toBeTruthy();
        expect(screen.getByText('Decisions made')).toBeTruthy();
        expect(screen.getByText('Left unanswered')).toBeTruthy();
        await user.click(within(card).getByRole('button', { name: '5:00' }));
        expect(onSeek).toHaveBeenCalledWith(300);
    });
});

describe('InsightsPanel — per-person org gate', () => {
    beforeEach(() => window.localStorage.clear());
    afterEach(cleanup);

    it('keeps meeting-level numbers but never renders attribution', async () => {
        R({ perPersonEnabled: false });
        expect(screen.getByText('Balance')).toBeTruthy();
        expect(screen.getByText(/disabled by your organization/i)).toBeTruthy();
        expect(screen.queryByRole('region', { name: 'People' })).toBeNull();
        expect(screen.queryByRole('list', { name: 'Talk time' })).toBeNull();
        for (const name of ['Overview', 'Follow-up', 'Topics', 'Flow']) {
            const card = screen.queryByRole('region', { name });
            if (card) await userEvent.setup().click(within(card).getByRole('button', { name: 'Details' }));
        }
        expect(screen.queryAllByRole('button', { name: /contribution/i })).toHaveLength(0);
        // No name reaches the DOM anywhere in the fully opened tab.
        expect(document.body.textContent).not.toContain('Tom Smit');
        expect(document.body.textContent).not.toContain('Sandra');
    });

    it('drops attribution from Flow and Topics too', async () => {
        R({ perPersonEnabled: false });
        await openCard('Flow');
        expect(screen.getByText('Turn-taking rhythm')).toBeTruthy();     // meeting-level: stays
        expect(screen.queryByText('Airtime over time')).toBeNull();      // per-person: gone
        expect(screen.queryByText('Who follows whom')).toBeNull();
        await openCard('Topics');
        expect(screen.getByText('Time per topic')).toBeTruthy();         // durations stay
        expect(screen.queryByText(/Mostly /)).toBeNull();                // owners do not
    });
});
