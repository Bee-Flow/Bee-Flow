import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ScreenshotItem } from './TranscriptItems';

it('only renders local raster screenshots and drops a previous source if the next one is unsupported', () => {
    const item = { dataUrl: 'data:image/jpeg;base64,AAAA', caption: 'Dashboard' };
    const { rerender } = render(<ScreenshotItem item={item} />);
    expect(screen.getByRole('img', { name: 'Dashboard' })).toHaveAttribute('src', item.dataUrl);
    for (const dataUrl of ['other.png', 'data:image/svg+xml;base64,AAAA', 'data:image/png;base64,', 'data:image/gif;base64,AA*A']) {
        rerender(<ScreenshotItem item={{ ...item, dataUrl }} />);
        expect(screen.queryByRole('img')).toBeNull();
        expect(screen.queryByText('Dashboard')).toBeNull();
    }
});
