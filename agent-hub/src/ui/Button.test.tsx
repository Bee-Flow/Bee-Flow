import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Plus } from 'lucide-react';
import { Button, BUTTON_VARIANT_CLASSES } from './Button';

describe('ui/Button', () => {
    it('is a real button that does not submit a form by default', () => {
        render(<Button>Save</Button>);
        expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('type', 'button');
    });

    it('draws the primary from the primary tokens and every variant from tokens only', () => {
        render(<Button variant="primary" icon={Plus}>New project</Button>);
        const cls = screen.getByRole('button', { name: 'New project' }).className;
        expect(cls).toContain('bg-[var(--ui-primary)]');
        expect(cls).toContain('text-[var(--ui-on-primary)]');
        expect(cls).toContain('focus-visible:outline-[color:var(--ui-focus)]');
        for (const variant of Object.values(BUTTON_VARIANT_CLASSES)) {
            expect(variant).not.toMatch(/#[0-9a-f]{3,8}|(?:bg|text|border)-(?:white|black|gray|red|blue|amber)\b/i);
        }
    });

    it('shows a spinner and is disabled while busy', async () => {
        const onClick = vi.fn();
        render(<Button busy onClick={onClick}>Save</Button>);
        const button = screen.getByRole('button', { name: 'Save' });
        expect(button).toBeDisabled();
        expect(button).toHaveAttribute('aria-busy', 'true');
        await userEvent.click(button);
        expect(onClick).not.toHaveBeenCalled();
    });
});
