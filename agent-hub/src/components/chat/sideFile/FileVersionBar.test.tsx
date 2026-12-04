import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import FileVersionBar from './FileVersionBar';
import SideFileView, { type SideFileViewProps } from './SideFileView';
import type { VersionStep } from './fileVersions';

/**
 * The version bar on a file line: the person's upload is "Original", the file a rebuilt file was made from is
 * "Original: <name>" one step back (looked at, never restored), the bar carries the name the file goes by now,
 * and a download takes the shown version's own name.
 */
const LINE: VersionStep[] = [
    { name: 'Letter.docx', version: 1, origin: 'upload' },
    { name: 'Letter-neat.docx', version: 2 },
    { name: 'Letter-neat.docx', version: 3 },
];
const REBUILT: VersionStep[] = [{ name: 'Offer.pdf', version: 0, origin: 'source' }, { name: 'Offer-new.pdf', version: 1 }];

const bar = (steps: VersionStep[], shown: number, onStep = vi.fn()) => render(
    <FileVersionBar name="Letter.docx" versions={steps.map((s) => s.version)} steps={steps} shown={shown} onStep={onStep}
        downloadUrl="/api/storage/file/users/u1/x" onClose={vi.fn()} />,
);

describe('FileVersionBar on a file line', () => {
    it('reaches the upload with the back arrow, under the name the file goes by now', async () => {
        const onStep = vi.fn();
        bar(LINE, 2, onStep);
        expect(screen.getByTestId('file-panel-bar')).toHaveTextContent('Letter-neat.docx');
        expect(screen.getByTestId('file-panel-version')).toHaveTextContent('Version 2 of 3');
        await userEvent.click(screen.getByRole('button', { name: 'Previous version' }));
        expect(onStep).toHaveBeenCalledWith(1);
    });

    it('says every version the same way, the newest and the upload too, and downloads the upload as the original under its own name', () => {
        bar(LINE, 1);
        expect(screen.getByTestId('file-panel-version')).toHaveTextContent(/^Version 1 of 3$/);
        expect(screen.getByRole('link', { name: 'Download the original' })).toHaveAttribute('download', 'Letter.docx');
        expect(screen.getByRole('button', { name: 'Previous version' })).toHaveAttribute('aria-disabled', 'true');
    });

    it('at an end dims the arrow, never its focus ring', () => {
        bar(LINE, 1);
        const end = screen.getByRole('button', { name: 'Previous version' });
        expect(end.className).not.toMatch(/aria-disabled:opacity/);
        expect(end.className).toMatch(/aria-disabled:\[&>svg\]:opacity-40/);
    });

    it('a rebuilt file shows its source one step back', async () => {
        const onStep = vi.fn();
        bar(REBUILT, 1, onStep);
        expect(screen.getByTestId('file-panel-version')).toHaveTextContent('Version 1');
        await userEvent.click(screen.getByRole('button', { name: 'Previous version' }));
        expect(onStep).toHaveBeenCalledWith(0);
    });

    it('the newest version says how many there are, as any other', () => {
        bar(LINE, 3);
        expect(screen.getByTestId('file-panel-version')).toHaveTextContent(/^Version 3 of 3$/);
    });

    it('a file with one version has no version control at all', () => {
        render(<FileVersionBar name="Logo.png" versions={[1]} shown={1} onStep={vi.fn()} downloadUrl="/d" onClose={vi.fn()} />);
        expect(screen.queryByTestId('file-panel-version')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Next version' })).toBeNull();
    });

    it('the name carries the coloured glyph of its type, a picture\'s too, or the kind the page gives', () => {
        const { unmount } = render(<FileVersionBar name="Logo.png" versions={[1]} shown={1} onStep={vi.fn()} downloadUrl="/d" onClose={vi.fn()} />);
        const mark = screen.getByTestId('file-panel-bar').querySelector('[data-file-kind]') as HTMLElement;
        expect(mark.dataset.fileKind).toBe('image');
        expect(mark.className).not.toContain('text-[var(--text-secondary)]');
        unmount();
        render(<FileVersionBar name="Offerte" kind="pdf" versions={[]} shown={null} onStep={vi.fn()} downloadUrl={null} onClose={vi.fn()} />);
        expect(screen.getByTestId('file-panel-bar').querySelector('[data-file-kind]')).toHaveAttribute('data-file-kind', 'pdf');
    });

    it('without steps it shows numbers, as before', () => {
        render(<FileVersionBar name="Deck.pptx" versions={[1, 2]} shown={1} onStep={vi.fn()} downloadUrl={null} onClose={vi.fn()} />);
        expect(screen.getByTestId('file-panel-version')).toHaveTextContent('Version 1 of 2');
        expect(screen.getByTestId('file-panel-bar')).toHaveTextContent('Deck.pptx');
    });
});

function view(steps: VersionStep[], shown: number): SideFileViewProps {
    return {
        name: steps[steps.length - 1]?.name ?? '', mode: 'pdf', versions: steps.map((s) => s.version), steps, shown, isLatest: false, shownKey: 'k',
        preview: { status: 'loading' }, map: null, selectable: false, selected: [], flash: [], onSelect: vi.fn(), onStep: vi.fn(),
        onRestore: vi.fn(), restoring: false, restoreFailed: false, onRetry: vi.fn(), onClose: vi.fn(), onAsk: vi.fn(), downloadUrl: null,
        hintSeen: true, onHintSeen: vi.fn(),
    };
}

describe('the count of versions', () => {
    it('a copy that goes on from a Documents file\'s version 4 says its own numbers, never "of 6" over three versions', () => {
        const copy: VersionStep[] = [{ name: 'Memo.docx', version: 4 }, { name: 'Memo.docx', version: 5 }, { name: 'Memo.docx', version: 6 }];
        bar(copy, 6);
        expect(screen.getByTestId('file-panel-version')).toHaveTextContent(/^Version 6$/);
    });
});

describe('the banner of an older version on a file line', () => {
    it('the original upload can be restored', () => {
        render(<SideFileView {...view(LINE, 1)} />);
        expect(screen.getByTestId('file-panel-older')).toHaveTextContent('You are looking at the original.');
        const restore = screen.getByRole('button', { name: 'Restore this version' });
        expect(restore.className).not.toContain('bg-[var(--text-primary)]');
        expect(screen.getByTestId('file-panel-older').className).not.toContain('--warning');
        expect(screen.getByTestId('file-panel-version')).toHaveTextContent('Version 1 of 3');
    });

    it('the source of a rebuilt file is looked at only: named, and no restore', () => {
        render(<SideFileView {...view(REBUILT, 0)} />);
        expect(screen.getByTestId('file-panel-version')).toHaveTextContent('Original: Offer.pdf');
        expect(screen.getByTestId('file-panel-older')).toHaveTextContent('It is another file, so it cannot be restored here.');
        expect(screen.queryByRole('button', { name: 'Restore this version' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Next version' })).toBeEnabled();
    });
});
