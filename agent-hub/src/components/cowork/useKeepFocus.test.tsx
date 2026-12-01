// The focus on a page of Cowork (./useKeepFocus.ts) when what had it is gone or waits for its answer.
import { useRef, useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import useKeepFocus from './useKeepFocus';

function Page() {
    const root = useRef<HTMLDivElement>(null);
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState(false);
    useKeepFocus(root, 'w1');
    return <div ref={root}>
        <h1>Weekly digest</h1>
        <p>Some text</p>
        <div data-caption="" tabIndex={-1}>The line above the orb</div>
        <button disabled={busy} onClick={() => { setBusy(true); setTimeout(() => setBusy(false), 20); }}>Pause</button>
        {!done && <button onClick={() => setDone(true)}>Approve</button>}
        <button onClick={() => setTimeout(() => setDone(true), 20)}>Later</button>
    </div>;
}

it('a button that did its work and is gone hands the focus to what the page says now', async () => {
    render(<Page />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(screen.getByText('The line above the orb')).toHaveFocus());
});

it('a button that waits for its answer has the focus back afterwards', async () => {
    render(<Page />);
    const pause = screen.getByRole('button', { name: 'Pause' });
    await userEvent.setup().click(pause);
    // What a browser does with the focus of a button that is disabled.
    if (pause.matches(':disabled')) pause.blur();
    await waitFor(() => expect(pause).toHaveFocus());
});

it('a reader who clicked beside everything is left alone', async () => {
    render(<Page />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Later' }));
    await user.click(screen.getByText('Some text'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull());
    expect(document.body).toHaveFocus();
});
