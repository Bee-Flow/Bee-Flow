import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useAskForFocus, useWorkFocused } from './useWorkFocus';

function Shell() { return <span data-testid="focused">{String(useWorkFocused())}</span>; }
function Editor({ open }: { open: boolean }) { useAskForFocus(open); return null; }

describe('useWorkFocus', () => {
    it('is on while an open document asks for the width, and off again when it closes or unmounts', () => {
        const view = render(<><Shell /><Editor open={false} /></>);
        expect(screen.getByTestId('focused').textContent).toBe('false');
        view.rerender(<><Shell /><Editor open /></>);
        expect(screen.getByTestId('focused').textContent).toBe('true');
        view.rerender(<><Shell /><Editor open={false} /></>);
        expect(screen.getByTestId('focused').textContent).toBe('false');
        view.rerender(<><Shell /><Editor open /></>);
        view.rerender(<><Shell /></>);
        expect(screen.getByTestId('focused').textContent).toBe('false');
    });

    it('stays on while one of two askers is left', () => {
        const view = render(<><Shell /><Editor open /><Editor open /></>);
        view.rerender(<><Shell /><Editor open /><Editor open={false} /></>);
        expect(screen.getByTestId('focused').textContent).toBe('true');
    });
});
