import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SourcesDrawer from './SourcesDrawer';
import { chatFileList } from './chatFileList';
import { answer, DECK, filesChat, OFFER, OFFER_PDF, upload, user, versionCard } from './chatFiles.fixture';
import { OPEN_FILE_SIDE_EVENT } from '../sideFile/sideFileEvents';

let opened: Array<Record<string, unknown>> = [];
const claim = (e: Event) => { e.preventDefault(); opened.push((e as CustomEvent).detail); };
beforeEach(() => { opened = []; window.addEventListener(OPEN_FILE_SIDE_EVENT, claim); });
afterEach(() => window.removeEventListener(OPEN_FILE_SIDE_EVENT, claim));

function renderDrawer(messages = filesChat(), extra: Partial<Parameters<typeof SourcesDrawer>[0]> = {}) {
    const onClose = vi.fn();
    render(<SourcesDrawer open onClose={onClose} files={chatFileList(messages)} {...extra} />);
    return { onClose };
}

const rowOf = (name: string) => screen.getAllByTestId('file-row').find((r) => within(r).queryByRole('button', { name }) !== null) as HTMLElement;

describe('the Files overview', () => {
    it('groups the files under plain names, and leaves out a group without files', () => {
        renderDrawer();
        expect(screen.getByRole('heading', { name: 'Files in this chat' })).toBeInTheDocument();
        const groups = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
        expect(groups).toEqual(['Your files', 'Made in this chat', 'Pictures']);
        const yours = screen.getByRole('region', { name: 'Your files' });
        expect(within(yours).getAllByTestId('file-row').map((r) => r.getAttribute('data-row-id'))).toEqual(['offerte.docx']);
        expect(within(screen.getByRole('region', { name: 'Made in this chat' })).getAllByTestId('file-row')).toHaveLength(2);
        expect(within(screen.getByRole('region', { name: 'Pictures' })).getAllByRole('button')).toHaveLength(2);
    });

    it('a file with only an upload has no other groups', () => {
        renderDrawer([user('u1', [upload('Brief.docx')])]);
        expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Your files']);
    });

    it('shows one row per file with a version badge that lists the versions, newest first', async () => {
        const u = userEvent.setup();
        renderDrawer();
        const offer = rowOf(OFFER);
        expect(offer).toHaveTextContent('Added by you');
        const badge = within(offer).getByRole('button', { name: '3 versions of Offerte.docx' });
        expect(badge).toHaveAttribute('aria-expanded', 'false');
        expect(within(rowOf(DECK)).queryByTestId('file-row-expand')).toBeNull();
        await u.click(badge);
        expect(badge).toHaveAttribute('aria-expanded', 'true');
        const lines = within(within(offer).getByTestId('file-row-versions')).getAllByTestId('timeline-version').map((b) => b.textContent);
        expect(lines[0]).toMatch(/^Version 3Newest.*Made by Bee$/);
        expect(lines[2]).toMatch(/^Version 1Original.*Added by you$/);
        expect(within(offer).getByRole('link', { name: 'Download version 2 of Offerte.docx' }).getAttribute('href')).toContain('version+2');
    });

    it('a click on the row opens the newest version on the right and closes the overview', async () => {
        const u = userEvent.setup();
        const { onClose } = renderDrawer();
        await u.click(within(rowOf(OFFER)).getByRole('button', { name: OFFER }));
        expect(onClose).toHaveBeenCalled();
        await waitFor(() => expect(opened).toEqual([{ name: OFFER }]));
    });

    it('a click on a version opens that version', async () => {
        const u = userEvent.setup();
        renderDrawer();
        await u.click(within(rowOf(OFFER)).getByTestId('file-row-expand'));
        await u.click(screen.getByRole('button', { name: /^Open version 2 of Offerte\.docx/ }));
        await waitFor(() => expect(opened).toEqual([{ name: OFFER, version: 2 }]));
    });

    it('a rebuilt PDF and its source each open the other in one click', async () => {
        const u = userEvent.setup();
        renderDrawer();
        await u.click(within(rowOf(OFFER_PDF)).getByRole('button', { name: 'Made from Offerte.docx' }));
        await waitFor(() => expect(opened).toEqual([{ name: OFFER }]));
        await u.click(within(rowOf(OFFER)).getByRole('button', { name: `Made from this: ${OFFER_PDF}` }));
        await waitFor(() => expect(opened.at(-1)).toEqual({ name: OFFER_PDF }));
    });

    it('downloads the newest version, with its number in the label', () => {
        renderDrawer();
        const link = within(rowOf(OFFER)).getByRole('link', { name: 'Download version 3 of Offerte.docx' });
        expect(link).toHaveAttribute('download', OFFER);
        expect(link.getAttribute('href')).toContain('v3-Offerte.docx');
        expect(within(rowOf(DECK)).getByRole('link', { name: 'Download Plan.pptx' })).toBeInTheDocument();
    });

    it('offers a search only for a longer list; it filters by name as you type and marks the match', async () => {
        const u = userEvent.setup();
        const { unmount } = render(<SourcesDrawer open onClose={vi.fn()} files={chatFileList(filesChat())} />);
        expect(screen.queryByRole('searchbox')).toBeNull();
        unmount();
        const more = [...filesChat(), ...['a', 'b', 'c', 'd'].map((n, i) => answer(`x${i}`, { files: [versionCard(`Notitie-${n}.docx`, 1, { source: 'create_word_document' })] }))];
        renderDrawer(more);
        await u.type(screen.getByRole('searchbox', { name: 'Find a file' }), 'offerte');
        expect(screen.getAllByTestId('file-row').map((r) => r.getAttribute('data-row-id'))).toEqual(['offerte.docx', 'offerte (nieuwe opmaak).pdf']);
        expect(screen.queryByRole('region', { name: 'Pictures' })).toBeNull();
        expect(rowOf(OFFER).querySelector('mark')).toHaveTextContent('Offerte');
        await u.clear(screen.getByRole('searchbox'));
        await u.type(screen.getByRole('searchbox'), 'zzz');
        expect(screen.getByText('No file with “zzz” in its name.')).toBeInTheDocument();
    });

    it('moves between files with the arrow keys and opens one with Enter', async () => {
        const u = userEvent.setup();
        renderDrawer();
        within(rowOf(OFFER)).getByRole('button', { name: OFFER }).focus();
        await u.keyboard('{ArrowDown}');
        expect(document.activeElement).toBe(within(rowOf(OFFER_PDF)).getByRole('button', { name: OFFER_PDF }));
        await u.keyboard('{ArrowUp}');
        expect(document.activeElement).toBe(within(rowOf(OFFER)).getByRole('button', { name: OFFER }));
        await u.keyboard('{Enter}');
        await waitFor(() => expect(opened).toEqual([{ name: OFFER }]));
    });

    it('opens a picture on the right in the file panel, like a file', async () => {
        const u = userEvent.setup();
        renderDrawer();
        await u.click(screen.getByRole('button', { name: 'Open logo.png' }));
        expect(opened).toEqual([{ name: 'logo.png', picture: expect.any(String) }]);
        expect(screen.queryByText('2 / 2')).toBeNull();
    });

    it('marks the file a name in an answer pointed at', () => {
        renderDrawer(filesChat(), { focusName: 'offerte.DOCX' });
        expect(rowOf(OFFER)).toHaveAttribute('data-focused', 'true');
    });

    it('says so in one sentence when the chat has no files, with Add a file', async () => {
        const u = userEvent.setup();
        const onAdd = vi.fn();
        renderDrawer([user('u1')], { onAdd });
        expect(screen.getByText('No files in this chat yet.')).toBeInTheDocument();
        await u.click(screen.getByRole('button', { name: 'Add a file' }));
        expect(onAdd).toHaveBeenCalled();
    });
});
