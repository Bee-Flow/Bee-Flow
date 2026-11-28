/**
 * The transcript tab and its per-line popover (plan M4, artboard 1b).
 *
 * ── WHAT THIS FILE IS GUARDING ──────────────────────────────────────
 * Two things, and everything else here is shape.
 *
 *  1. THE LINE NUMBER IS THE UNFILTERED ONE. Every artifact a person makes
 *     here stores a `segmentIndex`, and the transcript's third column reads it
 *     back. The rendered list is filtered by a search box and a speaker chip,
 *     so writing the rendered position would silently anchor the sentence to a
 *     different line the moment anybody typed in the box — and the chip would
 *     then appear on somebody else's words.
 *  2. WHAT A PERSON MAKES HERE IS THEIRS. The item goes over the wire marked
 *     `source: 'user'`, which is what keeps the next "Opnieuw" from deleting
 *     it (the server half of that rule is pinned in
 *     server/core/meetingNotes/actionItems.test.js and
 *     server/routes/transcriptions.regenerate.test.js).
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useTranslation', () => import('@/test/useTranslationParamsMock'));

const listAutomations = vi.fn();
const runAutomation = vi.fn();
vi.mock('@/hooks/useAutomationApi', () => ({
    default: () => ({ listAutomations: (...a) => listAutomations(...a), run: (...a) => runAutomation(...a) }),
}));

const tableList = vi.fn();
const getSchema = vi.fn();
const addRow = vi.fn();
vi.mock('@/components/admin/Studio/Datatables/datatablesApi', () => ({
    datatablesApi: {
        list: (...a) => tableList(...a),
        getSchema: (...a) => getSchema(...a),
        addRow: (...a) => addRow(...a),
    },
}));

const kbList = vi.fn();
const createSource = vi.fn();
vi.mock('@/components/admin/Studio/KnowledgeStudio/knowledgeApi', () => {
    const api = { list: (...a) => kbList(...a), createSource: (...a) => createSource(...a) };
    return { default: api, knowledgeApi: api };
});

import TranscriptView from './TranscriptView';
import { appendArtifact } from '../lib/transcriptLines';

const segments = [
    { start: 0, speaker: 'Tom', text: 'Goedemorgen allemaal.' },
    { start: 61, speaker: 'Sandra', text: 'De offerte van leverancier A is te duur.' },
    { start: 754.2, speaker: 'Sandra', text: 'We gaan met leverancier B verder.' },
    { start: 900, speaker: 'Tom', text: 'Ik stuur de opzegging deze week.' },
];
const speakers = [{ id: 'Tom' }, { id: 'Sandra' }];
const meeting = { id: 't-1', title: 'Leveranciersoverleg', createdAt: '2026-09-07T09:00:00.000Z' };

const rowFor = (text) => screen.getByText(text).closest('li');
const writeText = vi.fn();

function open(props = {}) {
    const handlers = {
        onAddLineAction: vi.fn().mockResolvedValue(true),
        onAddLineDecision: vi.fn().mockResolvedValue(true),
        ...props,
    };
    render(<TranscriptView segments={segments} speakers={speakers} meeting={meeting} {...handlers} />);
    return handlers;
}

const openMenuOn = (text) => fireEvent.click(within(rowFor(text)).getByTestId('transcript-line-menu-trigger'));

beforeEach(() => {
    for (const fn of [listAutomations, runAutomation, tableList, getSchema, addRow, kbList, createSource, writeText]) fn.mockReset();
    tableList.mockResolvedValue({ datatables: [{ id: 't-9', name: 'Backlog', grade: 'editor' }] });
    getSchema.mockResolvedValue({
        fields: [
            { key: 'title', type: 'text', label: 'Title' },
            { key: 'who', type: 'text', label: 'Who' },
            { key: 'amount', type: 'number', label: 'Amount' },
        ],
    });
    addRow.mockResolvedValue({ id: 'row-1' });
    kbList.mockResolvedValue([{ id: 'kb-1', name: 'Inkoop' }]);
    createSource.mockResolvedValue({ source: { id: 'src-1' } });
    writeText.mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});

describe('TranscriptView — the three columns', () => {
    it('lays the line out as time | speaker and words | what it became', () => {
        open();
        // Meetings round 2: a narrow time column that plays, the words at reading width, and the third column that
        // carries the classification chips and the popover (a row that loses it loses both).
        const row = rowFor('Goedemorgen allemaal.');
        expect(row.className).toContain('grid-cols-[64px_minmax(0,1fr)_auto]');
        expect(within(row).getByTestId('transcript-line-menu-trigger')).toBeTruthy();
    });

    it('chips a line with what was pulled out of it', () => {
        open({
            meeting: {
                ...meeting,
                actionItems: [{ id: 'u-1', text: 'Opzegging sturen', segmentIndex: 3, source: 'user' }],
                decisions: [{ id: 'ud-1', text: 'Leverancier B', segmentIndex: 2, source: 'user' }],
                questions: [{ id: 'uq-1', text: 'Te duur?', segmentIndex: 1, open: false }],
            },
        });
        expect(within(rowFor('Ik stuur de opzegging deze week.')).getByTestId('line-mark-action')).toBeTruthy();
        expect(within(rowFor('We gaan met leverancier B verder.')).getByTestId('line-mark-decision')).toBeTruthy();
        // An answered question is a different LABEL, not a suffix bolted onto
        // one — the ternary sits around the key, never inside the sentence.
        expect(within(rowFor('De offerte van leverancier A is te duur.')).getByText('Answered')).toBeTruthy();
        expect(within(rowFor('Goedemorgen allemaal.')).queryByTestId('line-mark-action')).toBeNull();
    });

    it('never chips the first line for the items that predate anchors', () => {
        // Every artifact written before M4 has no segmentIndex at all, and
        // Number(undefined) must not become line 0 — that would decorate the
        // opening sentence of every older meeting with marks nobody put there.
        open({
            meeting: {
                ...meeting,
                actionItems: [{ id: 'ai-0', text: 'Oud punt' }],
                decisions: [{ id: 'd-0', text: 'Oud besluit', segmentIndex: null }],
            },
        });
        expect(screen.queryAllByTestId('line-mark-action')).toHaveLength(0);
        expect(screen.queryAllByTestId('line-mark-decision')).toHaveLength(0);
    });

    it('outlines the selected line with the shared pulse, and only that line', async () => {
        const user = userEvent.setup();
        open();
        await user.click(rowFor('We gaan met leverancier B verder.'));
        const picked = rowFor('We gaan met leverancier B verder.');
        expect(picked.style.outline).toContain('var(--ui-focus)');
        // The keyframe animates outline-color ONLY, so selecting a line cannot
        // shift the lines under the cursor.
        expect(picked.style.animation).toContain('bf-node-pulse');
        expect(rowFor('Goedemorgen allemaal.').style.animation).toBe('');
    });
});

describe('TranscriptView — what one line can become', () => {
    it('offers the five entries of the artboard to the owner', () => {
        open();
        openMenuOn('We gaan met leverancier B verder.');
        for (const label of ['Action', 'Decision', 'To a knowledge base', 'Row in a table', 'Copy quote']) {
            expect(screen.getByText(label)).toBeTruthy();
        }
    });

    /**
     * "Actie" and "Besluit" write on the NOTE, which only its owner may do.
     * The other three write into the viewer's OWN workspace — their knowledge
     * base, their table, their clipboard — and are gated by those routes, so a
     * colleague reading a shared note keeps them.
     */
    it('withholds the two note writes from a reader, and keeps the other three', () => {
        render(<TranscriptView segments={segments} speakers={speakers} meeting={meeting} />);
        openMenuOn('We gaan met leverancier B verder.');
        expect(screen.queryByText('Action')).toBeNull();
        expect(screen.queryByText('Decision')).toBeNull();
        expect(screen.getByText('Copy quote')).toBeTruthy();
        expect(screen.getByText('To a knowledge base')).toBeTruthy();
    });

    it('writes an action marked as the person\'s, anchored to that line', async () => {
        const user = userEvent.setup();
        const { onAddLineAction } = open();
        openMenuOn('We gaan met leverancier B verder.');
        await user.click(screen.getByText('Action'));
        await waitFor(() => expect(onAddLineAction).toHaveBeenCalled());

        const item = onAddLineAction.mock.calls[0][0];
        // THE BITE. Without this field the next "Opnieuw" deletes the line the
        // person just picked, with no undo and nothing on screen to say so.
        expect(item.source).toBe('user');
        expect(item.segmentIndex).toBe(2);
        expect(item.text).toBe('We gaan met leverancier B verder.');
        expect(item.timestamp).toBe('12:34');
    });

    it('writes a decision the same way', async () => {
        const user = userEvent.setup();
        const { onAddLineDecision } = open();
        openMenuOn('Ik stuur de opzegging deze week.');
        await user.click(screen.getByText('Decision'));
        await waitFor(() => expect(onAddLineDecision).toHaveBeenCalled());
        const decision = onAddLineDecision.mock.calls[0][0];
        expect(decision.source).toBe('user');
        expect(decision.segmentIndex).toBe(3);
    });

    /**
     * THE BITE, second half. The list on screen is filtered; the anchor is
     * not. Storing the rendered position would point the chip — and, one stage
     * later, the seek — at whatever sentence happens to sit at that position
     * once the search box is cleared.
     */
    it('stores the line\'s real number even when the list is filtered', async () => {
        const user = userEvent.setup();
        const { onAddLineAction } = open();
        await user.clear(screen.getByPlaceholderText('Search transcript…'));
        await user.type(screen.getByPlaceholderText('Search transcript…'), 'opzegging');
        // One row left, so what is written next is being written from the
        // FIRST rendered row — which is the fourth line of the meeting.
        const rows = screen.getAllByTestId('transcript-row');
        expect(rows).toHaveLength(1);

        await user.click(within(rows[0]).getByTestId('transcript-line-menu-trigger'));
        await user.click(screen.getByText('Action'));
        await waitFor(() => expect(onAddLineAction).toHaveBeenCalled());
        expect(onAddLineAction.mock.calls[0][0].segmentIndex).toBe(3);
        expect(onAddLineAction.mock.calls[0][0].timestamp).toBe('15:00');
    });

    /**
     * ── THE SECOND CLICK ON THE SAME LINE ────────────────────────────
     * `buildLineActionItem` is deterministic, `appendArtifact` pastes blindly behind it,
     * and `collect()` (server) de-duplicates only on id, and every item gets a freshly
     * minted id. A second visit thus made a byte-identical second item, and that is not
     * reversible: there is no delete button for a single item, and `source:'user'` is
     * precisely what every "Regenerate" leaves in place. The menu itself must say what
     * the line has already delivered.
     */
    it('biedt geen tweede actie aan op een regel die er al een heeft', () => {
        open({
            meeting: {
                ...meeting,
                actionItems: [{ id: 'u-1', text: 'We gaan met leverancier B verder.', segmentIndex: 2, source: 'user' }],
            },
        });
        openMenuOn('We gaan met leverancier B verder.');
        expect(screen.getByTestId('line-already-action')).toBeTruthy();
        // There is nothing to choose: no button, so no menuitem either.
        expect(screen.getByTestId('line-already-action').closest('button')).toBeNull();
        // And it is NOT the other kind: a decision may still become this line.
        expect(screen.getByText('Decision')).toBeTruthy();
        expect(screen.queryByTestId('line-already-decision')).toBeNull();
    });

    it('remt per soort, niet per regel', () => {
        open({
            meeting: {
                ...meeting,
                decisions: [{ id: 'ud-1', text: 'Leverancier B', segmentIndex: 2, source: 'user' }],
            },
        });
        openMenuOn('We gaan met leverancier B verder.');
        expect(screen.getByTestId('line-already-decision')).toBeTruthy();
        expect(screen.getByText('Action')).toBeTruthy();
    });

    /**
     * The same trap as in the third column. An item from before M4 has no anchor, and
     * `Number(undefined)` may not become 0. Otherwise the first sentence of every older
     * meeting is "already an action" and nobody can mark it any more.
     */
    it('remt niets op een item zonder anker', () => {
        open({ meeting: { ...meeting, actionItems: [{ id: 'ai-0', text: 'Oud punt' }] } });
        openMenuOn('Goedemorgen allemaal.');
        expect(screen.getByText('Action')).toBeTruthy();
        expect(screen.queryByTestId('line-already-action')).toBeNull();
    });

    /**
     * The same over a REAL round: write, menu closed, menu open again. This is the path through which the duplicate arose — the chip that already said it sits 150px further along in the same row, and whoever doubts after a scroll whether the first click landed simply clicks again.
     */
    it('laat een tweede bezoek na een geslaagde schrijfactie niets meer schrijven', async () => {
        const user = userEvent.setup();
        const onWrite = vi.fn();
        function Harness() {
            const [note, setNote] = React.useState({ ...meeting, actionItems: [] });
            const add = async (item) => {
                const next = appendArtifact(note.actionItems || [], item);
                onWrite(next);
                // Zoals de server teruggeeft: elk item krijgt een vers id.
                setNote((p) => ({ ...p, actionItems: next.map((i, n) => ({ ...i, id: i.id || `u-${n}` })) }));
                return true;
            };
            return <TranscriptView segments={segments} speakers={speakers} meeting={note} onAddLineAction={add} />;
        }
        render(<Harness />);

        openMenuOn('We gaan met leverancier B verder.');
        await user.click(screen.getByText('Action'));
        await waitFor(() => expect(onWrite).toHaveBeenCalledTimes(1));

        openMenuOn('We gaan met leverancier B verder.');
        expect(await screen.findByTestId('line-already-action')).toBeTruthy();
        expect(onWrite).toHaveBeenCalledTimes(1);
        // Eén chip, één rij op de kaart.
        expect(within(rowFor('We gaan met leverancier B verder.')).queryAllByTestId('line-mark-action')).toHaveLength(1);
    });

    it('copies the quote with who said it and when', async () => {
        open();
        openMenuOn('We gaan met leverancier B verder.');
        // fireEvent: userEvent.setup() swaps navigator.clipboard for its own stub, and this file's writeText spy lives there.
        fireEvent.click(screen.getByText('Copy quote'));
        await waitFor(() => expect(writeText).toHaveBeenCalledWith('[12:34] Sandra: We gaan met leverancier B verder.'));
    });

    it('says so when the browser refused the clipboard', async () => {
        // "Copied" with an empty clipboard is the worst of both.
        writeText.mockRejectedValue(new Error('denied'));
        open();
        openMenuOn('We gaan met leverancier B verder.');
        // fireEvent: userEvent.setup() swaps navigator.clipboard for its own stub, and this file's writeText spy lives there.
        fireEvent.click(screen.getByText('Copy quote'));
        expect(await screen.findByRole('alert')).toBeTruthy();
    });
});

describe('TranscriptView — a line into a knowledge base or a table', () => {
    it('files a text source that says which transcript line it is', async () => {
        const user = userEvent.setup();
        open();
        openMenuOn('We gaan met leverancier B verder.');
        await user.click(screen.getByText('To a knowledge base'));
        await user.click(await screen.findByText('Inkoop'));
        await waitFor(() => expect(createSource).toHaveBeenCalled());

        const [kbId, body] = createSource.mock.calls[0];
        expect(kbId).toBe('kb-1');
        expect(body.kind).toBe('text');
        expect(body.config.metadata).toEqual({ transcriptionId: 't-1', segmentIndex: 2 });
        expect(body.config.text).toContain('We gaan met leverancier B verder.');
    });

    it('adds a row through the same allow-list the action card uses', async () => {
        const user = userEvent.setup();
        open();
        openMenuOn('We gaan met leverancier B verder.');
        await user.click(screen.getByText('Row in a table'));
        await user.click(await screen.findByText('Backlog'));
        // A `number` column cannot hold a sentence, so it is not offered.
        expect(await screen.findByLabelText('Title')).toBeTruthy();
        expect(screen.queryByLabelText('Amount')).toBeNull();
        // The quote lands in the first text column by default; name the
        // speaker into the second by hand.
        await user.selectOptions(screen.getByLabelText('Who'), 'assignee');
        await user.click(screen.getByText('Add the row'));
        await waitFor(() => expect(addRow).toHaveBeenCalled());

        const [tableId, values] = addRow.mock.calls[0];
        expect(tableId).toBe('t-9');
        expect(values).toEqual({ title: 'We gaan met leverancier B verder.', who: 'Sandra' });
    });

    it('shows the route\'s own refusal and leaves the menu open', async () => {
        const user = userEvent.setup();
        createSource.mockRejectedValue(new Error('This plan allows 3 knowledge sources per knowledge base.'));
        open();
        openMenuOn('We gaan met leverancier B verder.');
        await user.click(screen.getByText('To a knowledge base'));
        await user.click(await screen.findByText('Inkoop'));
        expect((await screen.findByRole('alert')).textContent).toContain('This plan allows 3 knowledge sources');
    });

    it('says so when the note itself refused the write', async () => {
        const user = userEvent.setup();
        // The popover closing on a PATCH that failed looks exactly like one
        // that worked, and the action would be gone on the next refresh.
        const { onAddLineAction } = open({ onAddLineAction: vi.fn().mockResolvedValue(false) });
        openMenuOn('We gaan met leverancier B verder.');
        await user.click(screen.getByText('Action'));
        await waitFor(() => expect(onAddLineAction).toHaveBeenCalled());
        expect((await screen.findByRole('alert')).textContent).toContain('could not be updated');
    });
});

describe('TranscriptView — reading it', () => {
    it('names a speaker once at the start of their turn, not on every line', () => {
        open();
        // Tom, Sandra (two lines in a row), Tom.
        expect(screen.getAllByTestId('transcript-speaker').map((el) => el.textContent)).toEqual(['Tom', 'Sandra', 'Tom']);
    });

    it('says how many lines a search leaves', async () => {
        const user = userEvent.setup();
        open();
        await user.type(screen.getByPlaceholderText('Search transcript…'), 'leverancier');
        expect(screen.getByTestId('transcript-match-count').textContent).toBe('2 of 4 lines');
    });

    it('plays a line from its time', async () => {
        const user = userEvent.setup();
        const { onSeek } = open({ onSeek: vi.fn() });
        await user.click(within(rowFor('We gaan met leverancier B verder.')).getByRole('button', { name: '12:34' }));
        expect(onSeek).toHaveBeenCalledWith(754.2);
    });
});
