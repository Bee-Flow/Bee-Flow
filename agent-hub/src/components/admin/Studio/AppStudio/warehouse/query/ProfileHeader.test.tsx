import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ProfileHeader, { extremeText } from './ProfileHeader';

describe('ProfileHeader', () => {
    it('drops the trailing zeros of a number sent as text and formats it for the reader', () => {
        expect(extremeText('99.9500000000000000', 'nl')).toBe('99,95');
        expect(extremeText('12500.0000000000000000', 'nl')).toBe('12.500');
        expect(extremeText('12500.0000000000000000', 'en')).toBe('12,500');
        expect(extremeText('2024-01-01', 'nl')).toBe('2024-01-01');
        expect(extremeText('abc', 'nl')).toBe('abc');
    });

    it('shows the range without the zeros', () => {
        render(<ProfileHeader profile={{ key: 'amount', min: '99.9500000000000000', max: '12500.0000000000000000' }} />);
        expect(screen.queryByText(/0000/)).toBeNull();
        expect(screen.getByText(/99\.95 to 12,500|99,95 to 12\.500|99\.95 to 12\.500/)).toBeInTheDocument();
    });
});
