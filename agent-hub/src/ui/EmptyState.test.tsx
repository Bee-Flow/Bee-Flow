import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Mic } from 'lucide-react';
import { EmptyState } from './EmptyState';
import { Button } from './Button';

describe('ui/EmptyState', () => {
    it('says what the place is for, gives one example and one action', () => {
        render(
            <EmptyState
                icon={Mic}
                message="Meetings you record or upload appear here."
                example="For example: record your Monday stand-up."
                action={<Button variant="primary">New meeting</Button>}
            />,
        );
        expect(screen.getByText('Meetings you record or upload appear here.')).toBeInTheDocument();
        expect(screen.getByText('For example: record your Monday stand-up.')).toBeInTheDocument();
        expect(screen.getAllByRole('button')).toHaveLength(1);
    });

    it('says who can act when the member cannot', () => {
        render(<EmptyState icon={Mic} message="Documents of this project appear here." note="Only editors can add documents." />);
        expect(screen.queryByRole('button')).toBeNull();
        expect(screen.getByText('Only editors can add documents.')).toBeInTheDocument();
    });
});
