import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import useSettingsFocus from './useSettingsFocus';

afterEach(cleanup);

function Drawer({ loaded, problem }: { loaded: boolean; problem: boolean }) {
    const { settingsRef } = useSettingsFocus('mail', loaded);
    return (
        <div role="dialog" tabIndex={-1}>
            <div ref={settingsRef}>
                {loaded && <>
                    <input data-editor-entry aria-label="Name" />
                    <div data-problem={problem}><input aria-label="Recipient" /></div>
                </>}
            </div>
        </div>
    );
}

function Builder({ editing = false, loaded = true, problem = true }) {
    return <>
        <input aria-label="Assistant" />
        <div className={editing ? 'hidden' : 'h-full'}><button type="button">Open the setting</button></div>
        {editing && <Drawer loaded={loaded} problem={problem} />}
    </>;
}

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

it('moves focus from the hidden run history to the flagged field when the drawer opens', async () => {
    const { rerender } = render(<Builder />);
    screen.getByRole('button', { name: 'Open the setting' }).focus();
    rerender(<Builder editing />);
    await nextFrame();
    expect(document.activeElement).toBe(screen.getByLabelText('Recipient'));
});

it('moves from the drawer to the flagged field once the catalog supplies its editor', async () => {
    const { rerender } = render(<Builder editing loaded={false} />);
    await nextFrame();
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
    rerender(<Builder editing />);
    await nextFrame();
    expect(document.activeElement).toBe(screen.getByLabelText('Recipient'));
});

it('preserves focus in the assistant while the settings load', async () => {
    const { rerender } = render(<Builder editing loaded={false} />);
    await nextFrame();
    const assistant = screen.getByLabelText('Assistant');
    assistant.focus();
    rerender(<Builder editing />);
    await nextFrame();
    expect(document.activeElement).toBe(assistant);
});

it('keeps the normal entry point for a step without a problem', async () => {
    render(<Builder editing problem={false} />);
    await nextFrame();
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
});

it('does not focus the drawer behind a modal', async () => {
    render(<>
        <Builder editing />
        <div role="dialog" aria-modal="true" />
    </>);
    await nextFrame();
    expect(document.activeElement).toBe(document.body);
});
