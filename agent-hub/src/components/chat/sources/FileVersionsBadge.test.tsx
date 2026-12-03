import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileCardRow, type GeneratedFile } from '../MessageItem/FileCard';
import MessageAttachments from '../MessageItem/MessageAttachments';
import FileVersionBar from '../sideFile/FileVersionBar';
import { OPEN_FILE_SIDE_EVENT } from '../sideFile/sideFileEvents';
import { ChatFilesContext } from './chatFilesContext';
import { chatFileList } from './chatFileList';
import { DECK, filesChat, OFFER, upload, versionCard } from './chatFiles.fixture';

let opened: Array<Record<string, unknown>> = [];
const claim = (e: Event) => { e.preventDefault(); opened.push((e as CustomEvent).detail); };
beforeEach(() => { opened = []; window.addEventListener(OPEN_FILE_SIDE_EVENT, claim); });
afterEach(() => window.removeEventListener(OPEN_FILE_SIDE_EVENT, claim));

const inChat = (node: ReactNode) => render(<ChatFilesContext.Provider value={chatFileList(filesChat())}>{node}</ChatFilesContext.Provider>);
const card = (name: string, version: number) => versionCard(name, version) as GeneratedFile;
const currentLine = () => screen.getAllByTestId('timeline-version').find((l) => l.querySelector('[aria-current="true"]'))?.getAttribute('data-version');

describe('the version badge on an answer\'s file card', () => {
    it('shows "3 versions" for a file with more than one version, and nothing for a file with one', () => {
        inChat(<><FileCardRow file={card(OFFER, 3)} newest={3} /><FileCardRow file={card(DECK, 1)} newest={1} /></>);
        expect(screen.getAllByTestId('file-versions-badge')).toHaveLength(1);
        expect(screen.getByRole('button', { name: '3 versions of Offerte.docx' })).toHaveTextContent('3 versions');
    });

    it('opens the timeline with the card\'s version marked, and a version opens on the right', async () => {
        const u = userEvent.setup();
        inChat(<FileCardRow file={card(OFFER, 3)} newest={3} />);
        await u.click(screen.getByRole('button', { name: '3 versions of Offerte.docx' }));
        const dialog = screen.getByRole('dialog', { name: 'Versions of Offerte.docx' });
        expect(within(dialog).getAllByTestId('timeline-version').map((l) => l.getAttribute('data-version'))).toEqual(['3', '2', '1']);
        expect(currentLine()).toBe('3');
        await u.click(within(dialog).getByRole('button', { name: /^Open version 2 of Offerte\.docx/ }));
        expect(opened).toEqual([{ name: OFFER, version: 2 }]);
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('works from the keyboard: Enter opens, the arrows move, Enter picks, Escape closes back to the badge', async () => {
        const u = userEvent.setup();
        inChat(<FileCardRow file={card(OFFER, 3)} newest={3} />);
        const badge = screen.getByRole('button', { name: '3 versions of Offerte.docx' });
        badge.focus();
        await u.keyboard('{Enter}');
        expect(document.activeElement).toHaveAttribute('aria-current', 'true');
        await u.keyboard('{ArrowDown}{ArrowDown}');
        expect(document.activeElement?.getAttribute('aria-label')).toMatch(/^Open version 1 of Offerte\.docx/);
        await u.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(document.activeElement).toBe(badge);
        await u.keyboard('{Enter}');
        await u.keyboard('{Enter}');
        expect(opened).toEqual([{ name: OFFER }]);
    });

    it('draws nothing outside a chat that knows its files', () => {
        render(<FileCardRow file={card(OFFER, 3)} newest={3} />);
        expect(screen.queryByTestId('file-versions-badge')).toBeNull();
    });
});

describe('the version badge on the person\'s own attachment', () => {
    it('shows when the upload has later versions, with the upload marked as the one sent', async () => {
        const u = userEvent.setup();
        inChat(<MessageAttachments msg={{ id: 'u1', role: 'user', attachments: [upload(OFFER)] }} isUser setLightboxImage={vi.fn()} />);
        await u.click(screen.getByRole('button', { name: '3 versions of Offerte.docx' }));
        expect(currentLine()).toBe('1');
    });

    it('is not there for an upload without later versions', () => {
        inChat(<MessageAttachments msg={{ id: 'u9', role: 'user', attachments: [upload('Los.docx')] }} isUser setLightboxImage={vi.fn()} />);
        expect(screen.queryByTestId('file-versions-badge')).toBeNull();
    });
});

describe('the version label in the file panel', () => {
    const bar = (onStep = vi.fn(), versions = [1, 2, 3]) => inChat(
        <FileVersionBar name={OFFER} versions={versions} shown={2} onStep={onStep} downloadUrl={null} onClose={vi.fn()} />,
    );

    it('is a button that opens every version with the shown one marked; a pick shows that version', async () => {
        const u = userEvent.setup();
        const onStep = vi.fn();
        bar(onStep);
        const label = screen.getByRole('button', { name: 'Version 2 of 3: show all versions' });
        expect(label).toHaveAttribute('aria-haspopup', 'dialog');
        label.focus();
        await u.keyboard('{Enter}');
        expect(currentLine()).toBe('2');
        expect(document.activeElement).toHaveAttribute('aria-current', 'true');
        await u.keyboard('{ArrowDown}{Enter}');
        expect(onStep).toHaveBeenCalledWith(1);
        expect(document.activeElement).toBe(label);
        expect(screen.getByTestId('file-panel-previous')).toBeInTheDocument();
    });

    it('has no version control for a file the chat knows one version of', () => {
        inChat(<FileVersionBar name={DECK} versions={[1]} shown={1} onStep={vi.fn()} downloadUrl={null} onClose={vi.fn()} />);
        expect(screen.queryByTestId('file-panel-version')).toBeNull();
        expect(screen.getByRole('heading', { name: DECK })).toBeInTheDocument();
    });
});

describe('on a phone', () => {
    it('the timeline opens as a sheet from the bottom', async () => {
        const phone = vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
            matches: true, media: query, onchange: null,
            addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
        }) as MediaQueryList);
        try {
            const u = userEvent.setup();
            inChat(<FileCardRow file={card(OFFER, 3)} newest={3} />);
            await u.click(screen.getByRole('button', { name: '3 versions of Offerte.docx' }));
            const sheet = screen.getByRole('dialog', { name: 'Versions of Offerte.docx' });
            expect(within(sheet).getAllByTestId('timeline-version')).toHaveLength(3);
        } finally {
            phone.mockRestore();
        }
    });
});
