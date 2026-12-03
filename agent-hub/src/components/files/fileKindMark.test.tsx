import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { fileKindOf } from './fileParts';
import { FileCardRow } from '@/components/chat/MessageItem/FileCard';
import MessageAttachments from '@/components/chat/MessageItem/MessageAttachments';
import FileVersionBar from '@/components/chat/sideFile/FileVersionBar';
import SourcesMenu from '@/components/chat/sources/SourcesMenu';
import SourcesDrawer from '@/components/chat/sources/SourcesDrawer';
import { chatFileList } from '@/components/chat/sources/chatFileList';
import { answer, upload, user, versionCard } from '@/components/chat/sources/chatFiles.fixture';

const DECK = 'Plan.pptx';
const BOOK = 'Begroting.xlsx';

/** The glyph a file is listed with (its drawing's name; the size differs between a card and a row). */
function glyphOf(scope: HTMLElement, kind: string) {
    const mark = scope.querySelector(`[data-file-kind="${kind}"]`) as HTMLElement | null;
    expect(mark, `a ${kind} mark`).not.toBeNull();
    const svg = (mark as HTMLElement).querySelector('svg');
    expect(svg, 'a drawn glyph, not a character').not.toBeNull();
    expect((mark as HTMLElement).textContent).toBe('');
    expect((mark as HTMLElement).className).not.toMatch(/\bbg-/);
    return ((svg as SVGElement).getAttribute('class') ?? '').split(' ').find((c) => c.startsWith('lucide-'));
}

const chat = () => [user('u1', [upload(BOOK)]), answer('a1', { files: [versionCard(DECK, 1, { source: 'create_presentation' })] })];

describe('one file-type glyph wherever a file is listed', () => {
    it('reads the type from the name, else from the card', () => {
        expect(fileKindOf('Plan.PPTX')).toBe('presentation');
        expect(fileKindOf('Begroting.xlsx')).toBe('spreadsheet');
        expect(fileKindOf('Offerte.docx')).toBe('word');
        expect(fileKindOf('scan.pdf')).toBe('pdf');
        expect(fileKindOf('Plan', 'presentation')).toBe('presentation');
        expect(fileKindOf('notes.txt')).toBe('file');
    });

    it('a deck and a workbook: the same neutral glyph on the answer card, the attachment, the Files menu and overview, and the panel header', async () => {
        const u = userEvent.setup();
        const card = render(<FileCardRow file={{ kind: 'presentation', name: DECK, url: '/api/storage/file/users/u1/x_Plan.pptx' }} />);
        const onCard = glyphOf(card.container, 'presentation');
        card.unmount();

        const attachment = render(<MessageAttachments msg={user('u1', [upload(BOOK)])} isUser setLightboxImage={() => {}} />);
        const onAttachment = glyphOf(attachment.container, 'spreadsheet');
        attachment.unmount();

        const panel = render(<FileVersionBar name={DECK} versions={[1]} shown={1} onStep={vi.fn()} downloadUrl={null} onClose={vi.fn()} />);
        expect(glyphOf(panel.container, 'presentation')).toBe(onCard);
        panel.unmount();

        const drawer = render(<SourcesDrawer open onClose={vi.fn()} files={chatFileList(chat())} />);
        const rows = screen.getAllByTestId('file-row');
        const row = (name: string) => rows.find((r) => within(r).queryByRole('button', { name })) as HTMLElement;
        expect(glyphOf(row(DECK), 'presentation')).toBe(onCard);
        expect(glyphOf(row(BOOK), 'spreadsheet')).toBe(onAttachment);
        drawer.unmount();

        render(<SourcesMenu files={chatFileList(chat())} onOpen={vi.fn()} />);
        await u.click(screen.getByRole('button', { name: 'Files (2)' }));
        const items = await screen.findAllByRole('menuitem');
        expect(glyphOf(items.find((i) => i.textContent?.includes(DECK)) as HTMLElement, 'presentation')).toBe(onCard);
        expect(glyphOf(items.find((i) => i.textContent?.includes(BOOK)) as HTMLElement, 'spreadsheet')).toBe(onAttachment);
        expect(onCard).not.toBe(onAttachment);
    });
});
