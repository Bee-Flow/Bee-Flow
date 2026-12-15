import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { focusProblemSetting } from './focusProblemSetting';

describe('Open the setting', () => {
    it('reaches the editable value directly, past help, hidden and disabled fields', () => {
        const { container } = render(<div data-problem="true">
            <button type="button">Help</button>
            <input type="hidden" />
            <input disabled />
            <div role="textbox" aria-label="Recipient" tabIndex={0} contentEditable />
        </div>);
        expect(focusProblemSetting(container)).toBe(true);
        expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Recipient' }));
    });

    it('uses the chooser on a button-only row and returns false without an issue', () => {
        const { container } = render(<div data-problem="true"><button type="button">Switch</button></div>);
        expect(focusProblemSetting(container)).toBe(true);
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Switch' }));
        expect(focusProblemSetting(null)).toBe(false);
    });
});
