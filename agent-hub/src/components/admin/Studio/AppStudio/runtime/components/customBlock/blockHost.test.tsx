import { act, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useBlockTheme } from './blockHost';

function Probe() {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const theme = useBlockTheme(hostRef, true);
    return <div ref={hostRef} className="bf-theme-probe" data-testid="probe" data-radius={theme.radius} />;
}

afterEach(() => {
    vi.restoreAllMocks();
    for (const node of document.head.querySelectorAll('[data-test-theme]')) node.remove();
});

describe('useBlockTheme', () => {
    it('reads the look again when the stylesheets arrive after the block is drawn (the device preview copies them in later)', async () => {
        render(<Probe />);
        expect(screen.getByTestId('probe')).toHaveAttribute('data-radius', '8px');
        const style = document.createElement('style');
        style.setAttribute('data-test-theme', '');
        style.textContent = '.bf-theme-probe { --app-radius: 14px; }';
        await act(async () => {
            document.head.appendChild(style);
            await Promise.resolve();
        });
        expect(screen.getByTestId('probe')).toHaveAttribute('data-radius', '14px');
    });

    it('reads it again when a stylesheet has loaded, which no watched element reports', async () => {
        render(<Probe />);
        const sheet = document.createElement('style');
        sheet.setAttribute('data-test-theme', '');
        sheet.textContent = '.bf-theme-probe { --app-radius: 10px; }';
        // Outside the head nothing watches it arrive; its load event is what tells.
        document.body.appendChild(sheet);
        await act(async () => { await Promise.resolve(); });
        expect(screen.getByTestId('probe')).toHaveAttribute('data-radius', '8px');
        await act(async () => {
            sheet.dispatchEvent(new Event('load'));
            await Promise.resolve();
        });
        expect(screen.getByTestId('probe')).toHaveAttribute('data-radius', '10px');
        sheet.remove();
    });

    it('an image that loads or a head change that is no stylesheet does not read the look again', async () => {
        render(<Probe />);
        const reads = vi.spyOn(window, 'getComputedStyle');
        const img = document.createElement('img');
        document.body.appendChild(img);
        const meta = document.createElement('meta');
        meta.setAttribute('data-test-theme', '');
        await act(async () => {
            img.dispatchEvent(new Event('load'));
            document.head.appendChild(meta);
            meta.setAttribute('content', 'changed');
            await Promise.resolve();
        });
        expect(reads).not.toHaveBeenCalled();
        img.remove();
    });
});
