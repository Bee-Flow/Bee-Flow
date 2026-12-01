// The Library of a project (./LibraryTab.tsx): two parts that say how they differ, a filter that shows one, and the
// old addresses handing their item and intent only to their own part. The parts are their own modules; here they
// only have to receive what they need.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { tabProps } from './contentTestKit';

vi.mock('./DocumentsTab', () => ({
    default: (props: { sub: string | null; intent: string | null }) => <div data-testid="documents-part">{String(props.sub)}|{String(props.intent)}</div>,
}));
vi.mock('./ReferenceSection', () => ({
    default: (props: { sub: string | null; intent: string | null }) => <div data-testid="reference-part">{String(props.sub)}|{String(props.intent)}</div>,
}));

import LibraryTab from './LibraryTab';

const handlers = () => ({ onOpenSub: vi.fn(), onNavigate: vi.fn() });

describe('LibraryTab', () => {
    it('holds the documents and the reference for Bee, each saying what it is for', () => {
        render(<LibraryTab {...tabProps('editor', handlers())} />);
        expect(screen.getByText('Everything this project works with. Bee can read all of it.')).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 2, name: 'Documents' })).toBeInTheDocument();
        expect(screen.getByText(/What you work on together: documents, notebooks and spreadsheets/)).toBeInTheDocument();
        expect(screen.getByTestId('documents-part')).toBeInTheDocument();
        expect(screen.getByTestId('reference-part')).toBeInTheDocument();
    });

    it('shows one part at a time when asked', async () => {
        const user = userEvent.setup();
        render(<LibraryTab {...tabProps('editor', handlers())} />);
        await user.click(screen.getByRole('radio', { name: 'Reference for Bee' }));
        expect(screen.queryByTestId('documents-part')).toBeNull();
        expect(screen.getByTestId('reference-part')).toBeInTheDocument();
        await user.click(screen.getByRole('radio', { name: 'Documents' }));
        expect(screen.getByTestId('documents-part')).toBeInTheDocument();
        expect(screen.queryByTestId('reference-part')).toBeNull();
    });

    it('gives the item and the intent of an old Knowledge address to the reference part only', () => {
        render(<LibraryTab {...tabProps('editor', handlers(), { sub: 'f1', intent: 'upload' })} part="reference" />);
        expect(screen.getByTestId('reference-part')).toHaveTextContent('f1|upload');
        expect(screen.getByTestId('documents-part')).toHaveTextContent('null|null');
    });
});
