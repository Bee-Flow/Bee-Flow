/**
 * The A2UI renderer in a chat (./MessageA2ui.tsx, ./A2uiSurface.tsx): surfaces under the answer that created them,
 * two-way binding, templates, checks, the action a button sends, and what it refuses to load.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BASIC_CATALOG_ID } from '@shared/a2ui/index.mjs';
import { API_BASE } from '@/utils/helpers';
import type { A2uiReply } from './actions';
import { forgetA2uiEdits } from './liveEdits';
import { AnswerA2ui, UserA2uiAction } from './MessageA2ui';

type Msg = { id: string; role: string; content?: string; a2ui?: unknown[]; a2uiAction?: unknown };

const create = (surfaceId: string, extra: Record<string, unknown> = {}) => ({ version: '1.0', createSurface: { surfaceId, catalogId: BASIC_CATALOG_ID, ...extra } });
const components = (surfaceId: string, list: unknown[]) => ({ version: '1.0', updateComponents: { surfaceId, components: list } });
const data = (surfaceId: string, path: string, value: unknown) => ({ version: '1.0', updateDataModel: { surfaceId, path, value } });

function answer(id: string, a2ui: unknown[]): Msg {
    return { id, role: 'assistant', content: '', a2ui };
}

function show(messages: Msg[], at: string, props: { onReply?: ((reply: A2uiReply) => void) | null; busy?: boolean } = {}) {
    const msg = messages.find(m => m.id === at)!;
    return render(<AnswerA2ui msg={msg} allMessages={messages} onReply={props.onReply ?? null} busy={props.busy} />);
}

// The contact form of the protocol's own test cases (v1_0/test/cases/contact_form_example.jsonl), without its delete.
const CONTACT_FORM = [
    create('contact_form_1'),
    components('contact_form_1', [
        { id: 'root', component: 'Card', child: 'form_container' },
        { id: 'form_container', component: 'Column', children: ['header_row', 'name_row', 'email_group', 'pref_group', 'divider_1', 'newsletter_checkbox', 'submit_button'] },
        { id: 'header_row', component: 'Row', children: ['header_icon', 'header_text'], align: 'center' },
        { id: 'header_icon', component: 'Icon', name: 'mail' },
        { id: 'header_text', component: 'Text', text: '# Contact Us' },
        { id: 'name_row', component: 'Row', children: ['first_name_field', 'last_name_field'], justify: 'spaceBetween' },
        { id: 'first_name_field', component: 'TextField', label: 'First Name', value: { '@path': '/contact/firstName' }, weight: 1 },
        { id: 'last_name_field', component: 'TextField', label: 'Last Name', value: { '@path': '/contact/lastName' }, weight: 1 },
        { id: 'email_group', component: 'Column', children: ['email_field'] },
        {
            id: 'email_field', component: 'TextField', label: 'Email', value: { '@path': '/contact/email' },
            '@checks': [{ condition: { '@call': 'email', args: { value: { '@path': '/contact/email' } } }, message: 'Please enter a valid email address.' }],
        },
        { id: 'pref_group', component: 'Column', children: ['pref_picker'] },
        {
            id: 'pref_picker', component: 'ChoicePicker', label: 'Preferred contact', variant: 'mutuallyExclusive',
            options: [{ label: 'Email', value: 'email' }, { label: 'Phone', value: 'phone' }], value: { '@path': '/contact/preference' },
        },
        { id: 'divider_1', component: 'Divider' },
        { id: 'newsletter_checkbox', component: 'CheckBox', label: 'Subscribe to our newsletter', value: { '@path': '/contact/subscribe' } },
        { id: 'submit_button_label', component: 'Text', text: 'Send Message' },
        {
            id: 'submit_button', component: 'Button', child: 'submit_button_label', variant: 'primary',
            action: { event: { name: 'submitContactForm', context: { formId: 'contact_form_1', email: { '@path': '/contact/email' } } } },
        },
    ]),
    data('contact_form_1', '/contact', { firstName: 'John', lastName: 'Doe', email: 'john.doe@example.com', preference: ['email'], subscribe: true }),
];

afterEach(() => {
    vi.restoreAllMocks();
    forgetA2uiEdits();
});

describe('an A2UI surface under an answer', () => {
    it('draws the contact form with the data model filled in', () => {
        show([answer('a1', CONTACT_FORM)], 'a1', { onReply: vi.fn() });
        const surface = screen.getByTestId('a2ui-surface');
        expect(within(surface).getByRole('heading', { name: 'Contact Us' })).toBeInTheDocument();
        expect(screen.getByLabelText('First Name')).toHaveValue('John');
        expect(screen.getByLabelText('Last Name')).toHaveValue('Doe');
        expect(screen.getByRole('textbox', { name: 'Email' })).toHaveValue('john.doe@example.com');
        expect(screen.getByRole('radio', { name: 'Email' })).toBeChecked();
        expect(screen.getByRole('checkbox', { name: 'Subscribe to our newsletter' })).toBeChecked();
        expect(screen.getByRole('button', { name: 'Send Message' })).toBeEnabled();
    });

    it('a read-only card: its event buttons cannot send', () => {
        show([answer('a1', CONTACT_FORM)], 'a1', { onReply: null });
        expect(screen.getByRole('button', { name: 'Send Message' })).toBeDisabled();
    });

    it('waits while a turn runs', () => {
        show([answer('a1', CONTACT_FORM)], 'a1', { onReply: vi.fn(), busy: true });
        expect(screen.getByRole('button', { name: 'Send Message' })).toBeDisabled();
    });

    it('sends the action with its context resolved at the click, and the data model when the surface asks for it', async () => {
        const user = userEvent.setup();
        const onReply = vi.fn();
        const form = [create('contact_form_1', { sendDataModel: true }), ...CONTACT_FORM.slice(1)];
        show([answer('a1', form)], 'a1', { onReply });
        const email = screen.getByRole('textbox', { name: 'Email' });
        await user.clear(email);
        await user.type(email, 'jane@example.com');
        await user.click(screen.getByRole('button', { name: 'Send Message' }));
        expect(onReply).toHaveBeenCalledTimes(1);
        const reply = onReply.mock.calls[0][0];
        expect(reply.a2uiAction).toMatchObject({
            name: 'submitContactForm',
            surfaceId: 'contact_form_1',
            sourceComponentId: 'submit_button',
            context: { formId: 'contact_form_1', email: 'jane@example.com' },
        });
        expect(new Date(reply.a2uiAction.timestamp).toISOString()).toBe(reply.a2uiAction.timestamp);
        expect(reply.a2uiAction.dataModel).toMatchObject({ contact: { email: 'jane@example.com', firstName: 'John' } });
        expect(typeof reply.text).toBe('string');
        expect(reply.text).toContain('submitContactForm');
    });

    it('an action too large to send says so on the card instead of doing nothing', async () => {
        const user = userEvent.setup();
        const onReply = vi.fn();
        const rows = Array.from({ length: 300 }, (_, i) => `Row ${i} ${'x'.repeat(90)}`);
        const form = [create('contact_form_1', { sendDataModel: true }), ...CONTACT_FORM.slice(1), data('contact_form_1', '/rows', rows)];
        show([answer('a1', form)], 'a1', { onReply });
        expect(screen.queryByTestId('a2ui-too-large')).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Send Message' }));
        expect(onReply).not.toHaveBeenCalled();
        expect(screen.getByTestId('a2ui-too-large')).toHaveTextContent('This is too large to send from the card. Shorten it, or type your answer in the chat.');
    });

    it('sends no data model when the surface did not ask for it', async () => {
        const user = userEvent.setup();
        const onReply = vi.fn();
        show([answer('a1', CONTACT_FORM)], 'a1', { onReply });
        await user.click(screen.getByRole('button', { name: 'Send Message' }));
        expect(onReply.mock.calls[0][0].a2uiAction).not.toHaveProperty('dataModel');
    });
});

describe('two-way binding', () => {
    const BOUND = [
        create('s'),
        components('s', [
            { id: 'root', component: 'Column', children: ['field', 'echo'] },
            { id: 'field', component: 'TextField', label: 'Name', value: { '@path': '/name' } },
            { id: 'echo', component: 'Text', text: { '@path': '/name' } },
        ]),
        data('s', '/name', 'Ann'),
    ];

    it('a bound Text follows what the person types', async () => {
        const user = userEvent.setup();
        show([answer('a1', BOUND)], 'a1');
        expect(await screen.findByText('Ann')).toBeInTheDocument();
        await user.type(screen.getByLabelText('Name'), 'ie');
        expect(await screen.findByText('Annie')).toBeInTheDocument();
    });

    it('the AI\'s later update of that path wins over the person\'s edit', async () => {
        const user = userEvent.setup();
        const first = [answer('a1', BOUND)];
        const { rerender } = show(first, 'a1');
        await user.type(screen.getByLabelText('Name'), 'ie');
        expect(screen.getByLabelText('Name')).toHaveValue('Annie');
        const later = [...first, { id: 'u2', role: 'user', content: 'x' }, answer('a2', [data('s', '/name', 'Bob')])];
        // The card moved to a2, the answer that changed it.
        rerender(<AnswerA2ui msg={later[2]} allMessages={later} onReply={null} />);
        expect(screen.getByLabelText('Name')).toHaveValue('Bob');
    });
});

describe('templates', () => {
    it('repeats a component per item, with relative paths and @index', async () => {
        // Not "1. Alice": Text is Markdown, and that would be a numbered list.
        const list = [
            create('s'),
            components('s', [
                { id: 'root', component: 'List', children: { componentId: 'row', path: '/people' } },
                { id: 'row', component: 'Text', text: { '@call': 'formatString', args: { value: '#${@index(offset: 1)} ${name} at ${/company}' } } },
            ]),
            data('s', '/', { company: 'Acme', people: [{ name: 'Alice' }, { name: 'Bob' }] }),
        ];
        show([answer('a1', list)], 'a1');
        expect(await screen.findByText('#1 Alice at Acme')).toBeInTheDocument();
        expect(await screen.findByText('#2 Bob at Acme')).toBeInTheDocument();
    });

    it('a stored surface that would draw too many components is not drawn: a short note stands in its place', () => {
        // 1 + 75 + 75 * 75 nodes from three components: shared children multiply.
        const wide = [create('s'), components('s', [
            { id: 'root', component: 'Column', children: Array.from({ length: 75 }, () => 'a') },
            { id: 'a', component: 'Column', children: Array.from({ length: 75 }, () => 't') },
            { id: 't', component: 'Text', text: 'x' },
        ])];
        show([answer('a1', wide)], 'a1');
        const surface = screen.getByTestId('a2ui-surface');
        expect(surface.querySelectorAll('[data-a2ui]')).toHaveLength(0);
        expect(within(surface).getByText('This card is too large to show.')).toBeInTheDocument();
    });

    it('a component that contains itself stops there', () => {
        const loop = [create('s'), components('s', [{ id: 'root', component: 'Card', child: 'inner' }, { id: 'inner', component: 'Card', child: 'root' }])];
        show([answer('a1', loop)], 'a1');
        expect(screen.getByTestId('a2ui-surface').querySelectorAll('[data-a2ui="Card"]')).toHaveLength(2);
    });
});

describe('checks', () => {
    it('a failing check disables the Button and says why', () => {
        const checked = [
            create('s'),
            components('s', [
                { id: 'root', component: 'Column', children: ['go'] },
                { id: 'label', component: 'Text', text: 'Go' },
                {
                    id: 'go', component: 'Button', child: 'label', action: { event: { name: 'go' } },
                    '@checks': [{ condition: { '@call': 'required', args: { value: { '@path': '/terms' } } }, message: 'Accept the terms first.' }],
                },
            ]),
        ];
        show([answer('a1', checked)], 'a1', { onReply: vi.fn() });
        expect(screen.getByRole('button', { name: 'Go' })).toBeDisabled();
        expect(screen.getByText('Accept the terms first.')).toBeInTheDocument();
    });
});

describe('the surfaces of a conversation', () => {
    it('a later answer\'s update moves the card under that answer; a deleted surface disappears', () => {
        const first = answer('a1', [
            create('s'),
            components('s', [{ id: 'root', component: 'Text', text: { '@path': '/status' } }]),
            data('s', '/status', 'Waiting'),
        ]);
        const second = answer('a2', [data('s', '/status', 'Done')]);
        const messages = [first, { id: 'u2', role: 'user', content: 'go' }, second];
        const { unmount } = show(messages, 'a2');
        expect(screen.getByTestId('a2ui-surface')).toHaveTextContent('Done');
        unmount();
        const earlier = show(messages, 'a1');
        expect(screen.queryByTestId('a2ui-surface')).toBeNull();
        expect(screen.getByTestId('a2ui-stub')).toBeInTheDocument();
        earlier.unmount();
        const deleted = [...messages, answer('a3', [{ version: '1.0', deleteSurface: { surfaceId: 's' } }])];
        show(deleted, 'a2');
        expect(screen.queryByTestId('a2ui-surface')).toBeNull();
    });
});

describe('what a surface will not load or run', () => {
    const media = (url: string) => [
        create('s'),
        components('s', [{ id: 'root', component: 'Image', url, description: 'A picture' }]),
    ];

    it('draws no image for javascript:, data: or http: addresses', () => {
        for (const url of ['javascript:alert(1)', 'data:image/png;base64,AAAA', 'http://example.com/a.png', '//example.com/a.png']) {
            const { container, unmount } = show([answer('a1', media(url))], 'a1');
            expect(container.querySelector('img')).toBeNull();
            unmount();
        }
    });

    it('an image on another host waits for a click; one of this server loads at once', () => {
        const { unmount } = show([answer('a1', media('https://example.com/a.png'))], 'a1');
        expect(screen.getByTestId('remote-image-deferred')).toBeInTheDocument();
        unmount();
        const { container } = show([answer('a1', media('/api/web-images/abc'))], 'a1');
        // Resolved against the API base, as every /api/ address in the chat (a prefix in the embedded app).
        expect(container.querySelector('img')).toHaveAttribute('src', `${API_BASE}/api/web-images/abc`);
    });

    it('Text is Markdown without raw HTML', () => {
        const text = [create('s'), components('s', [{ id: 'root', component: 'Text', text: '**bold** <img src=x onerror=alert(1)><script>alert(1)</script>' }])];
        const { container } = show([answer('a1', text)], 'a1');
        expect(container.querySelector('strong')).toHaveTextContent('bold');
        expect(container.querySelector('script')).toBeNull();
        expect(container.querySelector('img')).toBeNull();
    });

    it('openUrl opens http(s) in a new tab without an opener, from a click only', async () => {
        const user = userEvent.setup();
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        const link = (url: string) => [
            create('s'),
            components('s', [
                { id: 'root', component: 'Button', child: 'label', action: { functionCall: { '@call': 'openUrl', args: { url } } } },
                { id: 'label', component: 'Text', text: 'Open' },
            ]),
        ];
        const { unmount } = show([answer('a1', link('https://example.com/x'))], 'a1');
        expect(open).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Open' }));
        expect(open).toHaveBeenCalledWith('https://example.com/x', '_blank', 'noopener,noreferrer');
        unmount();
        open.mockClear();
        show([answer('a1', link('javascript:alert(1)'))], 'a1');
        await user.click(screen.getByRole('button', { name: 'Open' }));
        expect(open).not.toHaveBeenCalled();
    });
});

describe('the person\'s message after a button', () => {
    it('shows the action\'s own words, else a readable form of its name', () => {
        const { unmount } = render(<UserA2uiAction msg={{ id: 'u', role: 'user', content: 'raw', a2uiAction: { name: 'book', userMessage: 'Booked table 4' } }} />);
        expect(screen.getByTestId('a2ui-action')).toHaveTextContent('Booked table 4');
        expect(screen.queryByText('raw')).toBeNull();
        unmount();
        render(<UserA2uiAction msg={{ id: 'u', role: 'user', content: 'raw', a2uiAction: { name: 'submitContactForm' } }} />);
        expect(screen.getByTestId('a2ui-action')).toHaveTextContent('Submit contact form');
    });
});
