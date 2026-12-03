import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PlacesNav, { type PlacesProps } from './PlacesNav';

/** The places column, and its seam for the places outside Bee Flow ("Locations"): drawn only when a page hands them in. */

const props = (extra: Partial<PlacesProps> = {}): PlacesProps => ({
    where: { place: 'all', folderId: undefined, archived: false }, folders: [{ id: 'f1', name: 'Klanten', parentId: null }],
    onPlace: vi.fn(), onFolder: vi.fn(), onArchive: vi.fn(),
    folderActs: { remove: vi.fn(async () => undefined), rename: vi.fn(), newIn: vi.fn() },
    categories: [], category: '', onCategory: vi.fn(), ...extra,
});

describe('the places column', () => {
    it('draws no Locations section while none is handed in', () => {
        render(<PlacesNav {...props()} />);
        expect(screen.queryByTestId('overview-locations')).not.toBeInTheDocument();
    });

    it('puts the Locations a page hands in after the folders and before the archive', () => {
        render(<PlacesNav {...props({ locations: <p>Connected folders</p> })} />);
        const locations = screen.getByTestId('overview-locations');
        expect(locations).toHaveTextContent('Connected folders');
        const folder = screen.getByRole('button', { name: 'Klanten' });
        const archive = screen.getByTestId('overview-place-archive');
        expect(folder.compareDocumentPosition(locations) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(locations.compareDocumentPosition(archive) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('names Folders without a tiny icon beside it: a new folder is made from New, where people look first', () => {
        render(<PlacesNav {...props()} />);
        expect(screen.getByRole('heading', { name: 'Folders' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'New folder' })).not.toBeInTheDocument();
    });
});
