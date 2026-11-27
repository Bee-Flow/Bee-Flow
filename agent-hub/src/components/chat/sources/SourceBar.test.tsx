import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import BasedOnLine from './BasedOnLine';
import SourceBar from './SourceBar';
import SourceLostNotice from './SourceLostNotice';
import SourcesDrawer from './SourcesDrawer';
import type { ChatSourceItem } from './chatSources';

const SOURCES: ChatSourceItem[] = [
    { key: 'planning.docx', name: 'Planning.docx', status: 'reading' },
    { key: 'begroting.xlsx', name: 'Begroting.xlsx', status: 'ready', pages: 3, url: '/api/storage/file/users/u/b.xlsx' },
    { key: 'oud.pdf', name: 'Oud.pdf', status: 'lost' },
];

describe('SourceBar', () => {
    it('lists every file with its state, and a chip opens the drawer at that file', async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        const onAdd = vi.fn();
        render(<SourceBar sources={SOURCES} onOpen={onOpen} onAdd={onAdd} />);
        expect(screen.getByText('Sources (3)')).toBeInTheDocument();
        const chips = screen.getAllByTestId('chat-source-chip');
        expect(chips.map(c => c.textContent)).toEqual(['Planning.docxReading…', 'Begroting.xlsxReady', 'Oud.pdfNo longer available']);
        await user.click(chips[1]);
        expect(onOpen).toHaveBeenCalledWith('Begroting.xlsx');
        await user.click(screen.getByRole('button', { name: 'Add a file' }));
        expect(onAdd).toHaveBeenCalled();
    });

    it('renders nothing for a chat without files', () => {
        const { container } = render(<SourceBar sources={[]} onOpen={vi.fn()} />);
        expect(container).toBeEmptyDOMElement();
    });
});

describe('SourcesDrawer', () => {
    it('explains each state, links the original and marks the file it was opened at', () => {
        render(<SourcesDrawer open onClose={vi.fn()} sources={SOURCES} focusName="oud.PDF" />);
        const list = screen.getByTestId('chat-sources-drawer');
        expect(list).toHaveTextContent('Bee is reading this file.');
        expect(list).toHaveTextContent('3 pages');
        expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('href', expect.stringContaining('/api/storage/file/users/u/b.xlsx'));
        const focused = list.querySelector('[data-focused]');
        expect(focused).toHaveTextContent('Oud.pdf');
        expect(focused).toHaveTextContent('Add it again to use it.');
    });
});

describe('BasedOnLine', () => {
    it('names the files and opens one', async () => {
        const user = userEvent.setup();
        const onOpen = vi.fn();
        render(<BasedOnLine names={['Planning.docx', 'Begroting.xlsx']} onOpen={onOpen} />);
        expect(screen.getByTestId('answer-based-on')).toHaveTextContent('Based on: Planning.docx, Begroting.xlsx');
        await user.click(screen.getByRole('button', { name: 'Begroting.xlsx' }));
        expect(onOpen).toHaveBeenCalledWith('Begroting.xlsx');
    });

    it('says nothing without files', () => {
        const { container } = render(<BasedOnLine names={[]} />);
        expect(container).toBeEmptyDOMElement();
    });
});

describe('SourceLostNotice', () => {
    it('says which file can no longer be used and offers to add it again', async () => {
        const user = userEvent.setup();
        const onAddAgain = vi.fn();
        render(<SourceLostNotice names={['Oud.pdf']} onAddAgain={onAddAgain} />);
        expect(screen.getByTestId('source-lost-notice')).toHaveTextContent('Oud.pdf can no longer be used in this chat.');
        await user.click(screen.getByRole('button', { name: 'Add again' }));
        expect(onAddAgain).toHaveBeenCalled();
    });
});
