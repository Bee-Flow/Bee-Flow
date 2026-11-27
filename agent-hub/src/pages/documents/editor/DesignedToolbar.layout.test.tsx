import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import DesignedToolbar, { type DesignedToolbarProps } from './DesignedToolbar';

/**
 * The toolbar of a document is two groups: the name with its status, and the
 * tools. When a row runs out of room the tools move together onto a row of
 * their own; "Download PDF" never ends up alone on a second line.
 */
vi.mock('./PresenceAvatars', () => ({ default: () => null }));
vi.mock('./ShareButton', () => ({ default: () => <button type="button">Share</button> }));

function props(): DesignedToolbarProps {
    return {
        doc: { id: 'd1', name: 'Quote', docType: 'document', settings: {} } as unknown as DesignedToolbarProps['doc'],
        isPanel: false, readOnly: false, mode: 'editing', onMode: vi.fn(),
        save: { state: 'saved', lastSavedAt: null, onRetry: vi.fn(), onResolve: vi.fn() } as unknown as DesignedToolbarProps['save'],
        presence: { peers: [], people: {}, sectionLabel: () => null } as unknown as DesignedToolbarProps['presence'],
        side: null, onSide: vi.fn(), canComment: true, findOpen: false, onFind: vi.fn(), onShortcuts: vi.fn(),
        downloading: false, onLeave: vi.fn(), onRename: vi.fn(), onToggleHouseStyle: vi.fn(), onPrint: vi.fn(), onDownload: vi.fn(),
    };
}

describe('the document toolbar', () => {
    it('keeps every tool, the download included, in one group apart from the name', () => {
        render(<DesignedToolbar {...props()} />);
        const tools = screen.getByTestId('document-toolbar-tools');
        expect(within(tools).getByTestId('document-download-pdf')).toBeInTheDocument();
        expect(within(tools).getByTestId('document-print')).toBeInTheDocument();
        expect(within(tools).getByTestId('document-house-style-toggle')).toBeInTheDocument();
        expect(within(tools).getByText('Share')).toBeInTheDocument();
        expect(tools).not.toContainElement(screen.getByRole('textbox', { name: 'Document name' }));
    });

    it('names a tool whose word is folded away', () => {
        render(<DesignedToolbar {...props()} />);
        expect(screen.getByTestId('document-print')).toHaveAccessibleName('Print');
        expect(screen.getByTestId('document-export-template')).toHaveAccessibleName('Template file');
    });
});
