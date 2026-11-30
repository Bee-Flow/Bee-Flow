import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import TokenisedBadge from './TokenisedBadge';

/**
 * A picture the Privacy Shield could not read (it checks text) is named for what it is: "Picture not checked", and
 * the file says it went to the AI as it is. Never "Scan incomplete", which suggests part of it was checked.
 */
describe('TokenisedBadge for a picture', () => {
    it('says the picture was not checked', async () => {
        render(<TokenisedBadge warnings={[{ filename: 'photo.png', reason: 'image_not_checked' }]} />);
        const pill = screen.getByTestId('scan-incomplete-pill');
        expect(pill).toHaveTextContent('Picture not checked');
        await userEvent.click(pill);
        expect(screen.getByText(/went to the AI as it is/)).toBeInTheDocument();
        expect(screen.getByText('photo.png')).toBeInTheDocument();
    });

    it('a picture next to a document scanned in part keeps the general pill', () => {
        render(<TokenisedBadge warnings={[{ filename: 'photo.png', reason: 'image_not_checked' }, { filename: 'a.pdf', reason: 'timeout' }]} />);
        expect(screen.getByTestId('scan-incomplete-pill')).toHaveTextContent('Scan incomplete');
    });
});
