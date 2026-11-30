/**
 * The add-tag field (MN-131): a typed tag survives clicking away; only Escape
 * cancels, and closing the field never saves the same draft twice.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import TagRow from './TagRow';

function setup(tags: string[] = []) {
    const onAddTag = vi.fn();
    render(
        <div>
            <TagRow tags={tags} canEdit onAddTag={onAddTag} />
            <button type="button">elsewhere</button>
        </div>,
    );
    return { onAddTag, user: userEvent.setup() };
}

describe('TagRow add-tag field', () => {
    it('saves a typed tag when focus leaves the field', async () => {
        const { onAddTag, user } = setup();
        await user.click(screen.getByRole('button', { name: 'Add tag' }));
        await user.type(screen.getByLabelText('Add tag'), 'budget');
        await user.click(screen.getByText('elsewhere'));
        expect(onAddTag).toHaveBeenCalledTimes(1);
        expect(onAddTag).toHaveBeenCalledWith('budget');
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    it('saves once on Enter', async () => {
        const { onAddTag, user } = setup();
        await user.click(screen.getByRole('button', { name: 'Add tag' }));
        await user.type(screen.getByLabelText('Add tag'), 'budget{Enter}');
        await user.click(screen.getByText('elsewhere'));
        expect(onAddTag).toHaveBeenCalledTimes(1);
        expect(onAddTag).toHaveBeenCalledWith('budget');
    });

    it('does not save on Escape', async () => {
        const { onAddTag, user } = setup();
        await user.click(screen.getByRole('button', { name: 'Add tag' }));
        await user.type(screen.getByLabelText('Add tag'), 'budget{Escape}');
        await user.click(screen.getByText('elsewhere'));
        expect(onAddTag).not.toHaveBeenCalled();
    });

    it('does not save an empty draft or a tag the note already has on blur', async () => {
        const { onAddTag, user } = setup(['sales']);
        await user.click(screen.getByRole('button', { name: 'Add tag' }));
        await user.click(screen.getByText('elsewhere'));
        await user.click(screen.getByRole('button', { name: 'Add tag' }));
        await user.type(screen.getByLabelText('Add tag'), 'sales');
        await user.click(screen.getByText('elsewhere'));
        expect(onAddTag).not.toHaveBeenCalled();
    });
});

describe('TagRow overflow', () => {
    it('shows three tags and "+N", which shows them all and back', async () => {
        const user = userEvent.setup();
        render(<TagRow tags={['a', 'b', 'c', 'd', 'e']} canEdit onAddTag={vi.fn()} />);
        expect(screen.queryByText('d')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Show all 5 tags' }));
        expect(screen.getByText('e')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Show fewer tags' }));
        expect(screen.queryByText('d')).toBeNull();
    });

    it('draws no "+N" for three tags or fewer, and no remove button for a reader', () => {
        render(<TagRow tags={['a', 'b', 'c']} />);
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('removes a tag with the quiet remove button', async () => {
        const user = userEvent.setup();
        const onRemoveTag = vi.fn();
        render(<TagRow tags={['a']} canEdit onRemoveTag={onRemoveTag} />);
        await user.click(screen.getByRole('button', { name: 'Remove tag a' }));
        expect(onRemoveTag).toHaveBeenCalledWith('a');
    });
});
