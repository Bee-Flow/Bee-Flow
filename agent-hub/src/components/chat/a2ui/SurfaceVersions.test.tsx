/**
 * A surface follows the conversation (./SurfaceVersions.tsx, ./conversation.ts): live under the latest answer that
 * changed it, a one-line stub with the earlier version under the answers before, a version switcher on the live
 * card, and only the newest version takes input.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BASIC_CATALOG_ID } from '@shared/a2ui/index.mjs';
import type { A2uiReply } from './actions';
import { forgetA2uiEdits } from './liveEdits';
import { AnswerA2ui } from './MessageA2ui';

type Msg = { id: string; role: string; content?: string; a2ui?: unknown[] };

const create = (surfaceId: string) => ({ version: '1.0', createSurface: { surfaceId, catalogId: BASIC_CATALOG_ID } });
const components = (surfaceId: string, list: unknown[]) => ({ version: '1.0', updateComponents: { surfaceId, components: list } });
const data = (surfaceId: string, path: string, value: unknown) => ({ version: '1.0', updateDataModel: { surfaceId, path, value } });
const answer = (id: string, a2ui: unknown[]): Msg => ({ id, role: 'assistant', content: '', a2ui });
const ask = (id: string): Msg => ({ id, role: 'user', content: 'again' });

/** Every answer of a chat, each with its A2UI, as the message list draws them. */
function Chat({ messages, onReply = null }: { messages: Msg[]; onReply?: ((reply: A2uiReply) => void) | null }) {
    return (
        <>
            {messages.map(m => (
                <div key={m.id} data-testid={`msg-${m.id}`}>
                    {m.role !== 'user' && <AnswerA2ui msg={m} allMessages={messages} onReply={onReply} />}
                </div>
            ))}
        </>
    );
}

const SALES = [
    create('sales'),
    components('sales', [
        { id: 'root', component: 'Column', children: ['title', 'q2'] },
        { id: 'title', component: 'Text', text: '## Sales per quarter' },
        { id: 'q2', component: 'Text', text: { '@path': '/q2' } },
    ]),
    data('sales', '/q2', 'Q2 profit 10'),
];
const CHAT = [answer('a1', SALES), ask('u2'), answer('a2', [data('sales', '/q2', 'Q2 loss 5')])];

afterEach(() => {
    vi.restoreAllMocks();
    forgetA2uiEdits();
});

describe('a surface that a later answer changed', () => {
    it('shows live under the later answer and as a stub with its title under the first', () => {
        render(<Chat messages={CHAT} />);
        const live = within(screen.getByTestId('msg-a2')).getByTestId('a2ui-surface');
        expect(live).toHaveTextContent('Q2 loss 5');
        const first = screen.getByTestId('msg-a1');
        expect(within(first).queryByTestId('a2ui-surface')).toBeNull();
        expect(within(first).getByTestId('a2ui-stub')).toHaveTextContent('Sales per quarter');
    });

    it('the stub jumps to the live card and outlines it for a moment', async () => {
        const user = userEvent.setup();
        const scroll = vi.fn();
        const original = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = scroll;
        render(<Chat messages={CHAT} />);
        await user.click(screen.getByRole('button', { name: /updated in a later answer/i }));
        Element.prototype.scrollIntoView = original;
        const live = within(screen.getByTestId('msg-a2')).getByTestId('a2ui-surface');
        expect(scroll).toHaveBeenCalled();
        expect(live).toHaveAttribute('data-flash', 'true');
        expect(live).toHaveFocus();
    });

    it('the stub opens the version as that answer left it, read-only', async () => {
        const user = userEvent.setup();
        render(<Chat messages={CHAT} />);
        const stub = screen.getByTestId('a2ui-stub');
        await user.click(within(stub).getByRole('button', { name: 'Show this version' }));
        const old = within(stub).getByTestId('a2ui-surface');
        expect(old).toHaveTextContent('Q2 profit 10');
        expect(old).toHaveAttribute('data-read-only', 'true');
        await user.click(within(stub).getByRole('button', { name: 'Hide this version' }));
        expect(within(stub).queryByTestId('a2ui-surface')).toBeNull();
    });

    it('the live card pages through its versions and comes back live', async () => {
        const user = userEvent.setup();
        render(<Chat messages={CHAT} />);
        const place = screen.getByTestId('msg-a2');
        expect(within(place).getByText('Version 2 of 2')).toBeInTheDocument();
        await user.click(within(place).getByRole('button', { name: 'Previous version' }));
        expect(within(place).getByTestId('a2ui-surface')).toHaveTextContent('Q2 profit 10');
        expect(within(place).getByTestId('a2ui-surface')).toHaveAttribute('data-read-only', 'true');
        expect(within(place).getByText('Version 1 of 2')).toBeInTheDocument();
        await user.click(within(place).getByRole('button', { name: 'Next version' }));
        expect(within(place).getByTestId('a2ui-surface')).toHaveTextContent('Q2 loss 5');
        expect(within(place).getByTestId('a2ui-surface')).not.toHaveAttribute('data-read-only');
    });

    it('a surface with one version has no switcher', () => {
        render(<Chat messages={[answer('a1', SALES)]} />);
        expect(screen.queryByTestId('a2ui-versions')).toBeNull();
    });

    it('a deleted surface keeps its history without a link to a live card', () => {
        render(<Chat messages={[...CHAT, ask('u3'), answer('a3', [{ version: '1.0', deleteSurface: { surfaceId: 'sales' } }])]} />);
        expect(screen.queryAllByTestId('a2ui-surface')).toHaveLength(0);
        const stubs = screen.getAllByTestId('a2ui-stub');
        expect(stubs).toHaveLength(2);
        expect(stubs[0]).toHaveTextContent('Removed in a later answer');
        expect(screen.queryByRole('button', { name: /updated in a later answer/i })).toBeNull();
    });
});

describe('only the newest version takes input', () => {
    const FORM = [
        create('f'),
        components('f', [
            { id: 'root', component: 'Column', children: ['name', 'city', 'send'] },
            { id: 'name', component: 'TextField', label: 'Name', value: { '@path': '/name' } },
            { id: 'city', component: 'TextField', label: 'City', value: { '@path': '/city' } },
            { id: 'send_label', component: 'Text', text: 'Send' },
            { id: 'send', component: 'Button', child: 'send_label', action: { event: { name: 'send' } } },
        ]),
        data('f', '/', { name: 'Ann', city: '' }),
    ];
    const LATER = [answer('a1', FORM), ask('u2'), answer('a2', [data('f', '/name', 'Bob')])];

    it('an earlier version cannot be typed in or pressed; the live one can', async () => {
        const user = userEvent.setup();
        const onReply = vi.fn();
        render(<Chat messages={LATER} onReply={onReply} />);
        const stub = screen.getByTestId('a2ui-stub');
        await user.click(within(stub).getByRole('button', { name: 'Show this version' }));
        const old = within(stub).getByTestId('a2ui-surface');
        expect(within(old).getByLabelText('Name')).toHaveAttribute('readonly');
        expect(within(old).getByRole('button', { name: 'Send' })).toBeDisabled();
        const live = within(screen.getByTestId('msg-a2')).getByTestId('a2ui-surface');
        expect(within(live).getByLabelText('Name')).toHaveValue('Bob');
        expect(within(live).getByLabelText('Name')).not.toHaveAttribute('readonly');
        await user.click(within(live).getByRole('button', { name: 'Send' }));
        expect(onReply).toHaveBeenCalledTimes(1);
    });

    it('the person\'s edits follow the card to the answer that changed it', async () => {
        const user = userEvent.setup();
        const first = [answer('a1', FORM)];
        const { unmount } = render(<Chat messages={first} />);
        await user.type(screen.getByLabelText('City'), 'Delft');
        await user.type(screen.getByLabelText('Name'), 'ie');
        unmount();
        render(<Chat messages={LATER} />);
        const live = within(screen.getByTestId('msg-a2')).getByTestId('a2ui-surface');
        // The AI's update of /name wins; the city the person typed stands.
        expect(within(live).getByLabelText('Name')).toHaveValue('Bob');
        expect(within(live).getByLabelText('City')).toHaveValue('Delft');
    });
});
