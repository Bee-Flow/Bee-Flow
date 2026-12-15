import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { API_BASE, setSessionToken } from '../utils/helpers';

const authFetch = vi.fn();
vi.mock('../utils/authFetch', () => ({ default: authFetch, authFetch }));

const { default: PublicFormPage } = await import('./PublicFormPage');

const TOKEN = 'a'.repeat(48);
const FORM = {
    title: 'Contact us',
    description: 'We answer within a day.',
    submitLabel: 'Send it',
    successMessage: 'Thanks — we got your answer.',
    theme: { primary: '#0F766E', radius: 'md', density: 'comfortable', fontScale: 'md', appearance: 'light' },
    fields: [
        { name: 'email', type: 'email', label: 'Your email', required: true, placeholder: 'you@work.nl' },
        { name: 'topic', type: 'select', label: 'Topic', required: false, options: [{ value: 'sales', label: 'Sales' }] },
        { name: 'note', type: 'textarea', label: 'Message', required: false },
    ],
};

function mockFetch(handlers) {
    return vi.fn(async (url, init = {}) => {
        const method = (init.method || 'GET').toUpperCase();
        const key = `${method} ${String(url).replace(/^.*\/api\/automation\/form/, '')}`;
        const h = handlers[key];
        if (!h) throw new Error(`unmocked fetch: ${key}`);
        const r = await h(init);
        return { ok: r.ok !== false, status: r.status || 200, json: async () => r.body ?? {} };
    });
}

const okLoad = { [`GET /${TOKEN}`]: async () => ({ body: { form: FORM, csrf: 'csrf-1', issuedAt: Date.now() - 10_000 } }) };

describe('PublicFormPage', () => {
    beforeEach(() => { cleanup(); authFetch.mockClear(); document.documentElement.removeAttribute('data-theme'); });
    afterEach(() => { vi.unstubAllGlobals(); });

    it('renders the form the server described', async () => {
        vi.stubGlobal('fetch', mockFetch(okLoad));
        render(<PublicFormPage token={TOKEN} />);
        expect(await screen.findByText('Contact us')).toBeTruthy();
        expect(screen.getByText('We answer within a day.')).toBeTruthy();
        expect(screen.getByLabelText(/Your email/)).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Send it' })).toBeTruthy();
    });

    it('never calls authFetch — a 401 reload would trap an anonymous visitor', async () => {
        const f = mockFetch(okLoad);
        vi.stubGlobal('fetch', f);
        render(<PublicFormPage token={TOKEN} />);
        await screen.findByText('Contact us');
        expect(f).toHaveBeenCalled();
        expect(authFetch).not.toHaveBeenCalled();
    });

    it('stamps data-theme itself, because applyThemeToDocument never runs here', async () => {
        vi.stubGlobal('fetch', mockFetch(okLoad));
        const { unmount } = render(<PublicFormPage token={TOKEN} />);
        await screen.findByText('Contact us');
        expect(document.documentElement.getAttribute('data-theme')).toBe('light');
        unmount();
        // …and puts it back, so the builder preview can't leak a theme.
        expect(document.documentElement.getAttribute('data-theme')).toBeNull();
    });

    it('applies the author theme as --app-* custom properties', async () => {
        vi.stubGlobal('fetch', mockFetch(okLoad));
        const { container } = render(<PublicFormPage token={TOKEN} />);
        await screen.findByText('Contact us');
        const form = container.querySelector('form');
        expect(form.style.getPropertyValue('--app-primary')).toBe('#0F766E');
        expect(form.style.getPropertyValue('--app-radius')).toBe('8px');
    });

    it('a required field blocks submission client-side', async () => {
        const user = userEvent.setup();
        const f = mockFetch(okLoad);
        vi.stubGlobal('fetch', f);
        render(<PublicFormPage token={TOKEN} />);
        await screen.findByText('Contact us');
        await user.click(screen.getByRole('button', { name: 'Send it' }));
        expect(await screen.findByText('Your email is required.')).toBeTruthy();
        expect(f).toHaveBeenCalledTimes(1); // only the initial GET
    });

    it('a successful submission replaces the form with the thank-you message', async () => {
        const user = userEvent.setup();
        let posted = null;
        vi.stubGlobal('fetch', mockFetch({
            ...okLoad,
            [`POST /${TOKEN}`]: async (init) => { posted = JSON.parse(init.body); return { status: 202, body: { accepted: true } }; },
        }));
        render(<PublicFormPage token={TOKEN} />);
        await screen.findByText('Contact us');
        await user.clear(screen.getByLabelText(/Your email/));
        await user.type(screen.getByLabelText(/Your email/), 'a@example.test');
        await user.click(screen.getByRole('button', { name: 'Send it' }));

        expect(await screen.findByText('Thanks — we got your answer.')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Send it' })).toBeNull();
        expect(posted.email).toBe('a@example.test');
        // The anti-bot payload the server expects.
        expect(posted.csrf).toBe('csrf-1');
        expect(posted.website_url).toBe('');
        expect(typeof posted.nonce).toBe('string');
        expect(posted.issuedAt).toBeGreaterThan(0);
    });

    it('preserves answers even when questions have delivery field names', async () => {
        const user = userEvent.setup();
        const answers = { website_url: 'https://example.test', csrf: 'Space', nonce: 'Time', issuedAt: 'Date' };
        const fields = Object.keys(answers).map(name => ({ name, type: 'text', label: name }));
        let posted;
        vi.stubGlobal('fetch', mockFetch({
            [`GET /${TOKEN}`]: async () => ({ body: { form: { ...FORM, fields }, csrf: 'signed', issuedAt: 456 } }),
            [`POST /${TOKEN}`]: async init => { posted = JSON.parse(init.body); return { status: 202, body: { accepted: true } }; },
        }));
        render(<PublicFormPage token={TOKEN} />);
        for (const [key, value] of Object.entries(answers)) await user.type(await screen.findByLabelText(key), value);
        await user.click(screen.getByRole('button', { name: 'Send it' }));
        await screen.findByText('Thanks — we got your answer.');
        expect(posted).toEqual({ __answers: answers, csrf: 'signed', nonce: expect.stringMatching(/^[a-f0-9]{48}$/), issuedAt: 456, website_url: '' });
    });

    it('leaves a single-page form open when no delivery was confirmed', async () => {
        const user = userEvent.setup();
        vi.stubGlobal('fetch', mockFetch({
            ...okLoad,
            [`POST /${TOKEN}`]: async () => ({ status: 200, body: { accepted: true } }),
        }));
        render(<PublicFormPage token={TOKEN} />);
        await user.type(await screen.findByLabelText(/Your email/), 'a@example.test');
        await user.click(screen.getByRole('button', { name: 'Send it' }));
        expect((await screen.findByRole('alert')).textContent).toMatch(/could not confirm/i);
        expect(screen.getByLabelText(/Your email/).value).toBe('a@example.test');
    });

    it('per-field server errors land on the right fields', async () => {
        const user = userEvent.setup();
        vi.stubGlobal('fetch', mockFetch({
            ...okLoad,
            [`POST /${TOKEN}`]: async () => ({ ok: false, status: 400, body: { error: 'Some answers need attention', fields: [{ field: 'email', message: 'Your email is not a valid email address.' }] } }),
        }));
        render(<PublicFormPage token={TOKEN} />);
        await screen.findByText('Contact us');
        await user.clear(screen.getByLabelText(/Your email/));
        await user.type(screen.getByLabelText(/Your email/), 'nope');
        await user.click(screen.getByRole('button', { name: 'Send it' }));
        expect(await screen.findByText('Your email is not a valid email address.')).toBeTruthy();
    });

    it('an unknown token shows one neutral message, not a hint that it once existed', async () => {
        vi.stubGlobal('fetch', mockFetch({ [`GET /${TOKEN}`]: async () => ({ ok: false, status: 404, body: { error: 'Not found' } }) }));
        render(<PublicFormPage token={TOKEN} />);
        expect(await screen.findByText('This form is not available')).toBeTruthy();
    });

    it('survives an unreachable server', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
        render(<PublicFormPage token={TOKEN} />);
        await waitFor(() => expect(screen.getByText('Could not reach the server')).toBeTruthy());
    });
});

// ── Multi-page ────────────────────────────────────────────────────────────
//
// An automation can pause at a form_page step. The visitor never leaves /f/<token>:
// the page polls its session and swaps in whatever comes back.

const SESSION = 'c'.repeat(48);
const MULTI = { ...FORM, multiPage: true };
const PAGE_2 = {
    title: 'Nearly there',
    description: '',
    submitLabel: 'Finish',
    successMessage: 'Done!',
    theme: FORM.theme,
    fields: [{ name: 'address', type: 'text', label: 'Your address', required: true }],
};

const multiLoad = { [`GET /${TOKEN}`]: async () => ({ body: { form: MULTI, csrf: 'csrf-1', issuedAt: Date.now() - 10_000 } }) };
const acceptFirst = { [`POST /${TOKEN}`]: async () => ({ status: 202, body: { accepted: true, sessionId: SESSION } }) };
const poll = (...responses) => {
    let i = 0;
    return async () => ({ body: responses[Math.min(i++, responses.length - 1)] });
};

describe('PublicFormPage — multi-page', () => {
    beforeEach(() => {
        cleanup();
        authFetch.mockClear();
        document.documentElement.removeAttribute('data-theme');
        window.history.replaceState(null, '', '/f/' + TOKEN);
    });
    afterEach(() => { vi.unstubAllGlobals(); });

    /** Fill page one and submit it. */
    async function submitPageOne() {
        const user = userEvent.setup();
        await screen.findByText('Contact us');
        await user.clear(screen.getByLabelText(/Your email/));
        await user.type(screen.getByLabelText(/Your email/), 'a@example.test');
        await user.click(screen.getByRole('button', { name: 'Send it' }));
    }

    it('the next page appears on the SAME url, without a navigation', async () => {
        vi.stubGlobal('fetch', mockFetch({
            ...multiLoad,
            ...acceptFirst,
            [`GET /${TOKEN}/s/${SESSION}`]: poll({ state: 'working' }, { state: 'form', form: PAGE_2, csrf: 'csrf-2', issuedAt: Date.now() }),
        }));
        const pathBefore = window.location.pathname;
        render(<PublicFormPage token={TOKEN} />);
        await submitPageOne();

        expect(await screen.findByText('Nearly there', {}, { timeout: 4000 })).toBeTruthy();
        expect(screen.getByLabelText(/Your address/)).toBeTruthy();
        expect(window.location.pathname).toBe(pathBefore);
        // Page one's answers are gone from the DOM — the form is remounted, so
        // nothing bleeds from one page into the next.
        expect(screen.queryByLabelText(/Your email/)).toBeNull();
    });

    it('the session id is mirrored into ?s= so a reload resumes instead of restarting', async () => {
        vi.stubGlobal('fetch', mockFetch({
            ...multiLoad,
            ...acceptFirst,
            [`GET /${TOKEN}/s/${SESSION}`]: poll({ state: 'form', form: PAGE_2, csrf: 'csrf-2', issuedAt: Date.now() }),
        }));
        render(<PublicFormPage token={TOKEN} />);
        await submitPageOne();
        await screen.findByText('Nearly there', {}, { timeout: 4000 });
        expect(new URLSearchParams(window.location.search).get('s')).toBe(SESSION);
    });

    it('landing with ?s= asks the session first and never re-submits page one', async () => {
        window.history.replaceState(null, '', `/f/${TOKEN}?s=${SESSION}`);
        const f = mockFetch({
            ...multiLoad,
            [`GET /${TOKEN}/s/${SESSION}`]: poll({ state: 'form', form: PAGE_2, csrf: 'csrf-2', issuedAt: Date.now() }),
        });
        vi.stubGlobal('fetch', f);
        render(<PublicFormPage token={TOKEN} />);

        expect(await screen.findByText('Nearly there')).toBeTruthy();
        // Page one was never fetched, let alone posted.
        const urls = f.mock.calls.map(c => String(c[0]));
        expect(urls.some(u => u.endsWith(`/s/${SESSION}`))).toBe(true);
        expect(urls.some(u => u.endsWith(TOKEN))).toBe(false);
    });

    it('keeps the current journey on a transient reload failure and retries that page', async () => {
        window.history.replaceState(null, '', `/f/${TOKEN}?s=${SESSION}`);
        let reads = 0;
        const f = mockFetch({
            [`GET /${TOKEN}/s/${SESSION}`]: async () => ++reads === 1
                ? { ok: false, status: 503 }
                : { body: { state: 'form', form: PAGE_2, csrf: 'second' } },
        });
        vi.stubGlobal('fetch', f);
        render(<PublicFormPage token={TOKEN} />);
        await screen.findByText('Could not reach the server');
        expect(window.location.search).toBe(`?s=${SESSION}`);
        expect(f).toHaveBeenCalledTimes(1);
        await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByText('Nearly there')).toBeTruthy();
        expect(f).toHaveBeenCalledTimes(2);
    });

    it('recovers the original session after a lost 202 with one identical request', async () => {
        const requests = [];
        vi.stubGlobal('fetch', mockFetch({
            ...multiLoad,
            [`POST /${TOKEN}`]: async init => {
                requests.push(init.body);
                if (requests.length === 1) return { status: 502, ok: false };
                return { body: { accepted: true, duplicate: true, sessionId: SESSION } };
            },
            [`GET /${TOKEN}/s/${SESSION}`]: poll({ state: 'form', form: PAGE_2, csrf: 'second' }),
        }));
        render(<PublicFormPage token={TOKEN} />);
        await submitPageOne();
        expect(await screen.findByText('Nearly there', {}, { timeout: 4000 })).toBeTruthy();
        expect(requests).toHaveLength(2);
        expect(requests[1]).toBe(requests[0]);
        expect(JSON.parse(requests[0]).nonce).toMatch(/^[a-f0-9]{48}$/);
        expect(window.location.search).toBe(`?s=${SESSION}`);
    });

    it('never waits on a missing session after a legacy acknowledgement', async () => {
        vi.stubGlobal('fetch', mockFetch({
            ...multiLoad,
            [`POST /${TOKEN}`]: async () => ({ body: { accepted: true, duplicate: true } }),
        }));
        render(<PublicFormPage token={TOKEN} />);
        await submitPageOne();
        expect((await screen.findByRole('alert')).textContent).toMatch(/could not reopen/);
        expect(screen.getByLabelText(/Your email/).value).toBe('a@example.test');
        expect(screen.queryByTestId('form-waiting')).toBeNull();
    });

    it('embedded downloads use the session header and let the visitor retry a refusal', async () => {
        setSessionToken('embedded-session');
        try {
            window.history.replaceState(null, '', `/f/${TOKEN}?s=${SESSION}`);
            const f = mockFetch({
                [`GET /${TOKEN}/s/${SESSION}`]: poll({ state: 'done', ending: {
                    title: 'Ready', fields: [{ type: 'download', name: 'receipt', filename: 'receipt.pdf', fileId: 'pdf' }],
                } }),
                [`GET /${TOKEN}/s/${SESSION}/file/pdf`]: async () => ({ status: 404, ok: false }),
            });
            vi.stubGlobal('fetch', f);
            render(<PublicFormPage token={TOKEN} authenticated />);
            const button = await screen.findByRole('button', { name: /receipt.pdf/ });
            await userEvent.click(button);
            expect((await screen.findByRole('alert')).textContent).toMatch(/Could not download/);
            expect(button.disabled).toBe(false);
            const [url, init] = f.mock.calls.at(-1);
            expect(url).not.toContain('embedded-session');
            expect(init.headers['X-Session-Token']).toBe('embedded-session');
        } finally { setSessionToken(null); }
    });

    it('a stale ?s= falls back to page one rather than dead-ending', async () => {
        window.history.replaceState(null, '', `/f/${TOKEN}?s=${SESSION}`);
        vi.stubGlobal('fetch', mockFetch({
            ...multiLoad,
            [`GET /${TOKEN}/s/${SESSION}`]: async () => ({ ok: false, status: 404, body: { error: 'Not found' } }),
        }));
        render(<PublicFormPage token={TOKEN} />);
        expect(await screen.findByText('Contact us')).toBeTruthy();
        expect(new URLSearchParams(window.location.search).get('s')).toBeNull();
    });

    it('page two posts to the session endpoint with that page\'s csrf', async () => {
        const user = userEvent.setup();
        let posted = null;
        vi.stubGlobal('fetch', mockFetch({
            ...multiLoad,
            ...acceptFirst,
            [`GET /${TOKEN}/s/${SESSION}`]: poll(
                { state: 'form', form: PAGE_2, csrf: 'csrf-2', issuedAt: Date.now() },
                { state: 'done', ending: { title: 'All done', description: 'Ticket T-9', theme: FORM.theme } },
            ),
            [`POST /${TOKEN}/s/${SESSION}`]: async (init) => { posted = JSON.parse(init.body); return { status: 202, body: { accepted: true } }; },
        }));
        render(<PublicFormPage token={TOKEN} />);
        await submitPageOne();
        await screen.findByText('Nearly there', {}, { timeout: 4000 });

        await user.clear(screen.getByLabelText(/Your address/));
        await user.type(screen.getByLabelText(/Your address/), 'Main Street 1');
        await user.click(screen.getByRole('button', { name: 'Finish' }));

        await waitFor(() => expect(posted).not.toBeNull());
        expect(posted.address).toBe('Main Street 1');
        expect(posted.csrf).toBe('csrf-2');
    });

    it('the closing page shows the summary the automation rendered', async () => {
        vi.stubGlobal('fetch', mockFetch({
            ...multiLoad,
            ...acceptFirst,
            [`GET /${TOKEN}/s/${SESSION}`]: poll({ state: 'done', ending: { title: 'All done', description: 'We created ticket T-9.', theme: FORM.theme } }),
        }));
        render(<PublicFormPage token={TOKEN} />);
        await submitPageOne();

        expect(await screen.findByText('All done', {}, { timeout: 4000 })).toBeTruthy();
        expect(screen.getByText('We created ticket T-9.')).toBeTruthy();
        // …and the finished journey KEEPS ?s=, so a reload brings the result
        // back instead of losing it (BFSF-419).
        expect(new URLSearchParams(window.location.search).get('s')).toBe(SESSION);
    });

    it('reopening a finished journey shows its result again (BFSF-419)', async () => {
        window.history.replaceState(null, '', `/f/${TOKEN}?s=${SESSION}`);
        const f = mockFetch({
            ...multiLoad,
            [`GET /${TOKEN}/s/${SESSION}`]: poll({ state: 'done', ending: { title: 'Your blog post', description: 'The post itself.', theme: FORM.theme } }),
        });
        vi.stubGlobal('fetch', f);
        render(<PublicFormPage token={TOKEN} />);

        expect(await screen.findByText('Your blog post')).toBeTruthy();
        expect(screen.getByText('The post itself.')).toBeTruthy();
        // Page one was never asked for: the result is what comes back.
        expect(f.mock.calls.map(c => String(c[0])).some(u => u.endsWith(TOKEN))).toBe(false);
    });

    it('"Start again" leaves the finished journey for a fresh page one', async () => {
        window.history.replaceState(null, '', `/f/${TOKEN}?s=${SESSION}`);
        vi.stubGlobal('fetch', mockFetch({
            ...multiLoad,
            [`GET /${TOKEN}/s/${SESSION}`]: poll({ state: 'done', ending: { title: 'All done', description: 'Ticket T-9', theme: FORM.theme } }),
        }));
        render(<PublicFormPage token={TOKEN} />);
        await screen.findByText('All done');

        await userEvent.click(screen.getByTestId('form-start-again'));

        expect(await screen.findByText('Contact us')).toBeTruthy();
        expect(new URLSearchParams(window.location.search).get('s')).toBeNull();
    });

    /**
     * The closing page is where a produced document lands, and it is also the
     * page where the journey ends and stops tracking a live session. Those two
     * facts collided: the download URL is scoped to the session, so clearing it
     * left the button with no target. The anchor fell back to `href="#"`, which
     * makes the browser save the CURRENT PAGE under the document's name — a
     * 6 KB index.html called test.pdf, which Chrome refuses to open and Word
     * reports as unreadable content.
     */
    it('still links the download after the journey ends', async () => {
        const ending = {
            title: 'All done',
            description: 'Here is what we made.',
            theme: FORM.theme,
            fields: [{
                name: 'doc', type: 'download', label: 'Download', required: false,
                fileId: 'file_9', filename: 'test.pdf', mimeType: 'application/pdf', size: 38832,
            }],
        };
        vi.stubGlobal('fetch', mockFetch({
            ...multiLoad,
            ...acceptFirst,
            [`GET /${TOKEN}/s/${SESSION}`]: poll({ state: 'done', ending }),
        }));
        render(<PublicFormPage token={TOKEN} />);
        await submitPageOne();

        await screen.findByText('All done', {}, { timeout: 4000 });
        const link = await screen.findByRole('link');
        expect(link.getAttribute('href')).toBe(
            `${API_BASE}/api/automation/form/${TOKEN}/s/${SESSION}/file/file_9`,
        );
        expect(link.getAttribute('href')).not.toBe('#');
    });

    it('a run with no closing page still ends politely', async () => {
        vi.stubGlobal('fetch', mockFetch({
            ...multiLoad,
            ...acceptFirst,
            [`GET /${TOKEN}/s/${SESSION}`]: poll({ state: 'done', ending: null }),
        }));
        render(<PublicFormPage token={TOKEN} />);
        await submitPageOne();
        expect(await screen.findByText('Thanks — we got your answer.', {}, { timeout: 4000 })).toBeTruthy();
    });

    it('a failed run shows a neutral message, never the internal error', async () => {
        vi.stubGlobal('fetch', mockFetch({
            ...multiLoad,
            ...acceptFirst,
            [`GET /${TOKEN}/s/${SESSION}`]: poll({ state: 'error' }),
        }));
        render(<PublicFormPage token={TOKEN} />);
        await submitPageOne();
        expect(await screen.findByText('Something went wrong', {}, { timeout: 4000 })).toBeTruthy();
    });

    it('an expired session says so', async () => {
        vi.stubGlobal('fetch', mockFetch({
            ...multiLoad,
            ...acceptFirst,
            [`GET /${TOKEN}/s/${SESSION}`]: poll({ state: 'expired' }),
        }));
        render(<PublicFormPage token={TOKEN} />);
        await submitPageOne();
        expect(await screen.findByText('This form has expired', {}, { timeout: 4000 })).toBeTruthy();
    });

    it('a single-page form never polls — it shows its thank-you straight away', async () => {
        // The regression this guards: making every form wait on a session would
        // put a spinner in front of the simplest possible case.
        const f = mockFetch({ ...okLoad, ...acceptFirst });
        vi.stubGlobal('fetch', f);
        render(<PublicFormPage token={TOKEN} />);
        await submitPageOne();

        expect(await screen.findByText('Thanks — we got your answer.')).toBeTruthy();
        const urls = f.mock.calls.map(c => String(c[0]));
        expect(urls.some(u => u.includes('/s/'))).toBe(false);
    });

    it('an upload on a later page tells the server which page it is for', async () => {
        const user = userEvent.setup();
        const withFile = { ...PAGE_2, fields: [...PAGE_2.fields, { name: 'proof', type: 'file', label: 'Proof', maxSizeMb: 5 }] };
        let uploadBody = null;
        vi.stubGlobal('fetch', mockFetch({
            ...multiLoad,
            ...acceptFirst,
            [`GET /${TOKEN}/s/${SESSION}`]: poll({ state: 'form', form: withFile, csrf: 'csrf-2', issuedAt: Date.now() }),
            [`POST /${TOKEN}/upload`]: async (init) => { uploadBody = init.body; return { body: { fileId: 'up_1', filename: 'p.pdf', size: 3 } }; },
        }));
        render(<PublicFormPage token={TOKEN} />);
        await submitPageOne();
        await screen.findByText('Nearly there', {}, { timeout: 4000 });

        const input = document.querySelector('input[type="file"]');
        await user.upload(input, [new File(['pdf'], 'p.pdf', { type: 'application/pdf' })]);

        await waitFor(() => expect(uploadBody).not.toBeNull());
        expect(uploadBody.get('sessionId')).toBe(SESSION);
        expect(uploadBody.get('csrf')).toBe('csrf-2');
    });
});
