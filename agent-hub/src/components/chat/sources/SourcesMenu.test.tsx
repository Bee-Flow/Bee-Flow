import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SourcesMenu from './SourcesMenu';
import { chatFileList } from './chatFileList';
import { answer, DECK, filesChat, OFFER, OFFER_PDF, user, versionCard } from './chatFiles.fixture';
import { projectSourceOf } from './UseProject';
import type { ChatSourceItem } from './chatSources';
import { OPEN_FILE_SIDE_EVENT } from '../sideFile/sideFileEvents';

let opened: Array<Record<string, unknown>> = [];
const claim = (e: Event) => { e.preventDefault(); opened.push((e as CustomEvent).detail); };
beforeEach(() => { opened = []; window.addEventListener(OPEN_FILE_SIDE_EVENT, claim); });
afterEach(() => window.removeEventListener(OPEN_FILE_SIDE_EVENT, claim));

/** A menu row's words, without the file-type mark in front. */
const words = (item: HTMLElement) => [...item.childNodes].filter((n) => !(n instanceof Element && n.getAttribute('aria-hidden'))).map((n) => n.textContent).join('');

const project = projectSourceOf({ id: 'p1', name: 'Verhuizing' }, (_key: string, en: string) => en) as ChatSourceItem;

describe('the Files menu at the top right of a chat', () => {
    it('counts files and pictures, not versions, and says "Files" when there are only files', () => {
        render(<SourcesMenu files={chatFileList(filesChat())} onOpen={vi.fn()} />);
        expect(screen.getByRole('button', { name: 'Files (5)' })).toBeInTheDocument();
    });

    it('says "Files and sources" when the chat also draws on a project', () => {
        render(<SourcesMenu files={chatFileList(filesChat())} others={[project]} onOpen={vi.fn()} />);
        expect(screen.getByRole('button', { name: 'Files and sources (6)' })).toBeInTheDocument();
    });

    it('lists the most recent files, one per file with its version count, then Show all and Add a file', async () => {
        const u = userEvent.setup();
        render(<SourcesMenu files={chatFileList(filesChat())} others={[project]} onOpen={vi.fn()} onAdd={vi.fn()} />);
        await u.click(screen.getByRole('button', { name: 'Files and sources (6)' }));
        const items = (await screen.findAllByRole('menuitem')).map(words);
        expect(items).toEqual([DECK, 'logo.png', 'bee-1.png', OFFER_PDF, `${OFFER}3 versions`, 'Verhuizing', 'Show all', 'Add a file']);
    });

    it('shows five files at most', async () => {
        const u = userEvent.setup();
        const more = [...filesChat(), ...['a', 'b'].map((n, i) => answer(`x${i}`, { files: [versionCard(`Notitie-${n}.docx`, 1)] }))];
        render(<SourcesMenu files={chatFileList(more)} onOpen={vi.fn()} />);
        await u.click(screen.getByRole('button', { name: 'Files (7)' }));
        const items = (await screen.findAllByRole('menuitem')).map(words);
        expect(items).toEqual(['Notitie-b.docx', 'Notitie-a.docx', DECK, 'logo.png', 'bee-1.png', 'Show all']);
    });

    it('a click on a file opens its newest version on the right and closes the menu', async () => {
        const u = userEvent.setup();
        render(<SourcesMenu files={chatFileList(filesChat())} onOpen={vi.fn()} />);
        await u.click(screen.getByRole('button', { name: 'Files (5)' }));
        await u.click(await screen.findByRole('menuitem', { name: `${OFFER}, 3 versions` }));
        expect(opened).toEqual([{ name: OFFER }]);
        expect(screen.queryByRole('menu')).toBeNull();
    });

    it('a file the panel cannot show opens the overview at it; Show all opens the whole overview', async () => {
        const u = userEvent.setup();
        const onOpen = vi.fn();
        render(<SourcesMenu files={chatFileList([user('u1', [{ name: 'notes.txt', type: 'text/plain' }])])} onOpen={onOpen} />);
        await u.click(screen.getByRole('button', { name: 'Files (1)' }));
        await u.click(await screen.findByRole('menuitem', { name: 'notes.txt' }));
        expect(onOpen).toHaveBeenCalledWith('notes.txt');
        await u.click(screen.getByRole('button', { name: 'Files (1)' }));
        await u.click(await screen.findByRole('menuitem', { name: 'Show all' }));
        expect(onOpen).toHaveBeenLastCalledWith();
        expect(opened).toEqual([]);
    });

    it('a picture opens on the right in the file panel, like a file', async () => {
        const u = userEvent.setup();
        render(<SourcesMenu files={chatFileList(filesChat())} onOpen={vi.fn()} />);
        await u.click(screen.getByRole('button', { name: 'Files (5)' }));
        await u.click(await screen.findByRole('menuitem', { name: 'logo.png' }));
        expect(opened).toEqual([{ name: 'logo.png', picture: expect.any(String) }]);
        expect(screen.queryByText('2 / 2')).toBeNull();
    });

    it('outside a chat with a file panel a picture opens in the image viewer', async () => {
        window.removeEventListener(OPEN_FILE_SIDE_EVENT, claim);
        const u = userEvent.setup();
        render(<SourcesMenu files={chatFileList(filesChat())} onOpen={vi.fn()} />);
        await u.click(screen.getByRole('button', { name: 'Files (5)' }));
        await u.click(await screen.findByRole('menuitem', { name: 'logo.png' }));
        expect(await screen.findByText('2 / 2')).toBeInTheDocument();
    });

    it('is not drawn for a chat without files', () => {
        const { container } = render(<SourcesMenu files={chatFileList([user('u1')])} onOpen={vi.fn()} />);
        expect(container).toBeEmptyDOMElement();
    });
});
