import { render, screen } from '@testing-library/react';
import { ListTree } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { ViewSwitch } from './ViewSwitch';

describe('ui/ViewSwitch', () => {
    it('names List, Board and Planning in words, always in that order, with a page\'s own views after them', () => {
        render(<ViewSwitch<'hierarchy'> value="board" onChange={() => {}} extra={[{ id: 'hierarchy', label: 'Hierarchy', icon: ListTree }]} />);
        const options = screen.getAllByRole('radio');
        expect(options.map((o) => o.textContent)).toEqual(['List', 'Board', 'Planning', 'Hierarchy']);
        expect(screen.getByRole('radio', { name: 'Board' })).toHaveAttribute('aria-checked', 'true');
    });
});
