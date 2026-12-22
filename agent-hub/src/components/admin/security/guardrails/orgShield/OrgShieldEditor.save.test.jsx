/**
 * Saving the Privacy Shield must not destroy what the page cannot see.
 *
 * The PUT handler rebuilds the whole shield row from the request body, and this
 * page sent a fixed list of keys. Every key it did not send therefore came back
 * as a server default — so every admin save silently:
 *
 *   - emptied `customSensitiveTerms` (the org's own redaction patterns, which
 *     the runtime really does read),
 *   - reset `dlpScope`, `dlpFailureMode`, `dlpAllowlistedHosts` and
 *     `attachmentLargeInputPolicy`,
 *   - overwrote `scope` and `action` with hardcoded values.
 *
 * The fix keeps the loaded document and lays this page's fields over it. That
 * is invisible in the UI, so it needs a test that reads the actual PUT body —
 * including a field this code has never heard of, because the next release will
 * add one.
 *
 * Run: npx vitest run src/components/admin/guardrails/orgShield/OrgShieldEditor.save.test.jsx
 */

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderWithClient } from '@/test/render';

vi.mock('@/utils/helpers', () => ({
    API_BASE: '',
    authFetch: vi.fn(),
}));

vi.mock('@/hooks/useTranslation', () => import('@/test/useTranslationParamsMock'));

vi.mock('@/components/licensing/LicenseContext', () => ({
    useLicenseContext: () => ({ tier: 'enterprise', hasFeature: () => true, hasTier: () => true }),
}));

import { authFetch } from '@/utils/helpers';
import OrgShieldEditor from './OrgShieldEditor';

const ORG_ID = 'org-alpha';

/**
 * A stored document that exercises every field this page does NOT render,
 * plus one it cannot possibly know about.
 */
const STORED = {
    enabled: true,
    collectionIds: ['col-1'],
    scope: { userInput: false, agentOutput: true },
    action: 'redact',
    piiDetectionCategories: ['Email'],
    piiDetectionConfidenceThreshold: 0.7,
    piiDetectionAction: 'block',
    piiFailureMode: 'fail_closed',
    toolPiiPolicy: { external: { blockCategories: [] }, internal: { blockCategories: [] } },
    // Not rendered by this page — all previously destroyed on save.
    customSensitiveTerms: [{ id: 't1', label: 'Codename', pattern: 'AURORA', type: 'literal', caseSensitive: false }],
    dlpScope: 'all',
    dlpFailureMode: 'fail_open',
    dlpAllowlistedHosts: ['intern.example'],
    attachmentLargeInputPolicy: 'fail_closed',
    webSearchGuardPiiCategories: ['Person'],
    // A field from a future release. It must survive too.
    somethingAddedLater: { deeply: ['nested'] },
    // Response-only keys — these must NOT be echoed back into the row.
    updatedAt: '2020-01-01T00:00:00.000Z',
    updatedBy: 'someone-else',
};

let requested = [];
let putBodies = [];
let shieldStatus = 200;

const ok = (body) => ({ ok: true, status: 200, json: async () => body });

/**
 * The server this page talks to: `doc` is the stored shield, `put` answers a
 * save (default: the row as written).
 */
function serve({ doc = STORED, put } = {}) {
    authFetch.mockImplementation(async (url, opts) => {
        requested.push(url);
        if (url.includes('/auth/organizations')) return ok([{ id: ORG_ID, name: 'Alpha BV' }]);
        // Also answers /ai/config/chat-models-eu.
        if (url.includes('/ai/config')) return ok({});
        if (url.includes('/api/org-privacy-shield/')) {
            if (opts?.method === 'PUT') {
                const body = JSON.parse(opts.body);
                putBodies.push(body);
                // Echo the row as WRITTEN, which is what the real handler
                // returns. Replying with the pre-edit document instead would
                // leave the form legitimately dirty after a successful save —
                // the server having stored something other than what was sent
                // is exactly the state the dirty flag is supposed to report —
                // and the old UI only looked clean because it suppressed the
                // "Unsaved changes" label whenever any message was showing.
                return ok(put ? put(body) : { ok: true, config: { ...doc, ...body }, termErrors: [], typeErrors: [] });
            }
            if (shieldStatus !== 200) {
                return { ok: false, status: shieldStatus, json: async () => ({ error: 'nope' }) };
            }
            return ok(doc);
        }
        return ok({});
    });
}

beforeEach(() => {
    window.history.replaceState({}, '', '/app/settings/organisation/privacy');
    requested = [];
    putBodies = [];
    shieldStatus = 200;
    authFetch.mockReset();
    serve();
});

const saveButton = () => screen.getByRole('button', { name: 'Review changes' });

async function apply(user, label = 'Apply changes') {
    await user.click(saveButton());
    const dialog = await screen.findByRole(label === 'Turn off and save' ? 'alertdialog' : 'dialog');
    await user.click(within(dialog).getByRole('button', { name: label }));
}

async function detection(user) {
    await user.click(screen.getByText('More settings'));
    await user.click(screen.getByRole('button', { name: 'What we look for' }));
}

async function renderLoaded() {
    renderWithClient(<OrgShieldEditor orgId={ORG_ID} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Manage settings' }));
}

describe('OrgShieldEditor save payload', () => {
    it('explains who can restore a disabled policy, and does not save until confirmed', async () => {
        const user = userEvent.setup();
        await renderLoaded();
        await user.click(screen.getByRole('switch', { name: 'Organisation protection' }));
        await user.click(saveButton());
        expect(await screen.findByText(/You can turn Privacy Shield back on here/)).toBeVisible();
        await user.click(screen.getByRole('button', { name: /cancel/i }));
        expect(putBodies).toHaveLength(0);
        await apply(user, 'Turn off and save');
        await waitFor(() => expect(putBodies).toHaveLength(1));
        expect(putBodies[0].enabled).toBe(false);
    });

    it('carries every stored field the page does not render', async () => {
        const user = userEvent.setup();
        await renderLoaded();

        // Change one unrelated thing, exactly as an admin would.
        // The sensitivity cards live on the "What we look for" tab; Overview is the
        // landing tab and is deliberately read-only apart from the master
        // switch, so an edit has to start with navigation.
        await detection(user);
        await user.click(screen.getByRole('radio', { name: /Low sensitivity/ }));
        await apply(user);
        await waitFor(() => expect(putBodies).toHaveLength(1));

        const body = putBodies[0];
        expect(body.customSensitiveTerms).toEqual(STORED.customSensitiveTerms);
        expect(body.dlpScope).toBe('all');
        expect(body.dlpFailureMode).toBe('fail_open');
        expect(body.dlpAllowlistedHosts).toEqual(['intern.example']);
        expect(body.attachmentLargeInputPolicy).toBe('fail_closed');
        expect(body.collectionIds).toEqual(['col-1']);
        expect(body.webSearchGuardPiiCategories).toEqual(['Person']);
        // Previously overwritten with hardcoded { true, true } / 'delete'.
        expect(body.scope).toEqual({ userInput: false, agentOutput: true });
        expect(body.action).toBe('redact');
        // The unknown-field guarantee: this is what makes the merge future-proof.
        expect(body.somethingAddedLater).toEqual({ deeply: ['nested'] });
    });

    it('does not echo response-only fields back into the row', async () => {
        const user = userEvent.setup();
        await renderLoaded();
        await apply(user);
        await waitFor(() => expect(putBodies).toHaveLength(1));

        // The server owns these; sending them back would persist a stale
        // author, and a transient plan note, into the stored document.
        expect(putBodies[0]).not.toHaveProperty('updatedAt');
        expect(putBodies[0]).not.toHaveProperty('updatedBy');
        expect(putBodies[0]).not.toHaveProperty('clamped_fields');
        expect(putBodies[0]).not.toHaveProperty('stalenessWarnings');
    });

    it('never persists showRawPayload while the action is not tokenize', async () => {
        const user = userEvent.setup();
        serve({
            // Stored ON, with an action that hides the control entirely.
            doc: { ...STORED, piiDetectionAction: 'block', showRawPayload: true },
            put: () => ({ ok: true, config: STORED }),
        });
        await renderLoaded();
        await apply(user);
        await waitFor(() => expect(putBodies).toHaveLength(1));

        // The checkbox is not rendered at all under 'block', so leaving the
        // value at true kept a transparency panel switched on for every user
        // in the org with nothing on screen saying so.
        expect(putBodies[0].showRawPayload).toBe(false);
    });
});

describe('OrgShieldEditor load failure', () => {
    it('shows nothing to edit and nothing to save', async () => {
        shieldStatus = 500;
        renderWithClient(<OrgShieldEditor orgId={ORG_ID} />);

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(/could not load/i);

        // The whole point. The form used to render constructor defaults —
        // "shield off, no categories" — indistinguishably from a real answer,
        // with Save live. One click then wrote that blank config over the
        // org's real one. With no trustworthy document there is nothing to
        // show and nothing to save, and the page now says exactly that.
        expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
        expect(screen.queryByRole('radio', { name: /Low sensitivity/ })).toBeNull();
        expect(putBodies).toHaveLength(0);
    });

    it('names the access problem specifically on a 403', async () => {
        shieldStatus = 403;
        renderWithClient(<OrgShieldEditor orgId={ORG_ID} />);
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(/do not have access/i);
        expect(screen.queryByRole('button', { name: /save/i })).toBeNull();
    });
});

describe('OrgShieldEditor dirty state', () => {
    it('appears on the first edit and clears after a successful save', async () => {
        const user = userEvent.setup();
        await renderLoaded();

        expect(screen.queryByText('Unsaved changes')).toBeNull();
        // The sensitivity cards live on the "What we look for" tab; Overview is the
        // landing tab and is deliberately read-only apart from the master
        // switch, so an edit has to start with navigation.
        await detection(user);
        await user.click(screen.getByRole('radio', { name: /Low sensitivity/ }));
        expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

        await apply(user);
        await waitFor(() => expect(screen.queryByText('Unsaved changes')).toBeNull());
    });
});

describe('OrgShieldEditor partial save', () => {
    it('says so when the server rejected some custom terms', async () => {
        const user = userEvent.setup();
        serve({
            // The server saves the valid terms and reports the rest — so this
            // is a partial success, not a clean one.
            put: () => ({ ok: true, config: STORED, termErrors: [{ id: 't9', label: 'Bad', error: 'Invalid regular expression' }] }),
        });
        await renderLoaded();
        await apply(user);

        // It has to say three things: the save happened, one term did NOT take
        // effect, and where to look. A partial save reported as a clean one is
        // how an admin ends up believing a pattern is in force that never
        // compiled.
        const note = await screen.findByText(/Saved, with notes/i);
        expect(note).toBeInTheDocument();
        expect(note.textContent).toMatch(/1 of your own words or patterns were refused/i);
        expect(note.textContent).toMatch(/NOT in force/);
    });
});

const TYPE = {
    id: 'cdt_0123456789', name: 'Codes', description: '', method: 'words', tokenKey: 'code',
    origin: 'created', words: { values: ['AURORA'], caseSensitive: false, wholeWord: true },
};
// A server that knows "Your own data": it always sends customDataTypes, and
// writes the old terms' mirror itself.
const NEW_STORED = {
    ...STORED,
    capabilities: { pii_tokenize: true, web_search_guard: true, custom_data_types: true, advanced_usage_monitoring: true },
    piiDetectionCategories: ['Email', TYPE.id],
    toolPiiPolicy: { external: { blockCategories: [TYPE.id] }, internal: { blockCategories: ['Person', TYPE.id] } },
    customDataTypes: [TYPE],
};
const serveOwnData = ({ doc = NEW_STORED, put } = {}) => serve({ doc, put });

describe('OrgShieldEditor save payload with "Your own data"', () => {
    it('keeps the org\'s own type ids in all three lists', async () => {
        // The page filters the lists against the 21 built-in kinds. Without
        // the org's own ids in that filter, every save deleted their switches.
        serveOwnData();
        const user = userEvent.setup();
        await renderLoaded();
        await apply(user);
        await waitFor(() => expect(putBodies).toHaveLength(1));
        const body = putBodies[0];
        expect(body.piiDetectionCategories).toEqual(['Email', TYPE.id]);
        expect(body.toolPiiPolicy.external.blockCategories).toEqual([TYPE.id]);
        expect(body.toolPiiPolicy.internal.blockCategories).toEqual(['Person', TYPE.id]);
        expect(body.customDataTypes).toEqual([TYPE]);
    });

    it('stops echoing the old terms, and leaves the tests alone when it never got them', async () => {
        serveOwnData();
        const user = userEvent.setup();
        await renderLoaded();
        await apply(user);
        await waitFor(() => expect(putBodies).toHaveLength(1));
        // The server writes the mirror itself; sending the old one back
        // beside the types would ask it to migrate the same terms twice.
        expect(putBodies[0]).not.toHaveProperty('customSensitiveTerms');
        // Absent means "unchanged": a caller who may not read the tests
        // must not overwrite them with an empty object.
        expect(putBodies[0]).not.toHaveProperty('customDataTests');
    });

    it('sends the tests back when the server sent them', async () => {
        const tests = { [TYPE.id]: { examples: ['AURORA'], sentences: [] } };
        serveOwnData({ doc: { ...NEW_STORED, customDataTests: tests } });
        const user = userEvent.setup();
        await renderLoaded();
        await apply(user);
        await waitFor(() => expect(putBodies).toHaveLength(1));
        expect(putBodies[0].customDataTests).toEqual(tests);
    });

});

describe('OrgShieldEditor after a save with "Your own data"', () => {
    it('shows the server\'s version of the types after a save, so the page is clean', async () => {
        // The server canonicalises (trims, stamps updatedAt). Without taking
        // its version the form would read as dirty right after a clean save.
        serveOwnData({
            put: (body) => ({
                ok: true,
                config: { ...NEW_STORED, ...body, customDataTypes: [{ ...TYPE, updatedAt: '2026-09-26T10:00:00.000Z' }] },
                typeErrors: [],
            }),
        });
        const user = userEvent.setup();
        await renderLoaded();
        await detection(user);
        await user.click(screen.getByRole('radio', { name: /Low sensitivity/ }));
        await apply(user);
        await waitFor(() => expect(putBodies).toHaveLength(1));
        await waitFor(() => expect(screen.queryByText('Unsaved changes')).toBeNull());
    });

    it('says so, and points at the tab, when the server refused one of the types', async () => {
        serveOwnData({
            put: (body) => ({
                ok: true,
                config: { ...NEW_STORED, ...body },
                typeErrors: [{ id: TYPE.id, field: 'words', code: 'invalid', message: 'Too many words.' }],
            }),
        });
        const user = userEvent.setup();
        await renderLoaded();
        await apply(user);
        const note = await screen.findByText(/1 of your own types were refused/i);
        expect(note).toBeInTheDocument();
        // The banner offers the way there.
        await user.click(screen.getByRole('button', { name: /^Your own data$/ }));
        expect(window.location.search).toContain('tab=owndata');
        // And the row that was refused says why.
        expect(screen.getByRole('alert')).toHaveTextContent('Not saved: Too many words.');
    });
});

describe('versioned organisation policy', () => {
    const policy = { ...NEW_STORED, revision: 'r1', hasDraft: false, draftFields: [], monitorIntegrations: false };
    const orgProtection = () => screen.getByRole('switch', { name: 'Organisation protection' });
    const connectedApps = () => screen.getByRole('switch', { name: 'Scan connected apps' });

    it('reviews a sparse switch edit and leaves the published status and focus intact on cancel', async () => {
        serve({ doc: policy, put: body => ({ config: { ...policy, ...body, revision: 'r2' } }) });
        const user = userEvent.setup();
        await renderLoaded();
        expect(saveButton()).toBeDisabled();

        await user.click(orgProtection());
        expect(screen.getByText('Protection on')).toBeVisible();
        const trigger = saveButton();
        await user.click(trigger);
        const dialog = await screen.findByRole('alertdialog');
        expect(dialog).toHaveTextContent('Alpha BV');
        expect(dialog).toHaveTextContent(/organisation protection will be off/i);
        expect(trigger.closest('[inert]')).toBeInTheDocument();
        expect(dialog.closest('[inert]')).toBeNull();
        await user.keyboard('{Escape}');
        expect(putBodies).toEqual([]);
        expect(trigger).toHaveFocus();
        expect(orgProtection()).not.toBeChecked();
        expect(screen.getByText('Protection on')).toBeVisible();

        await apply(user, 'Turn off and save');
        expect(await screen.findByText('Protection off')).toBeVisible();
        expect(putBodies).toEqual([{ enabled: false, revision: 'r1' }]);
        expect(window.location.pathname).toBe('/app/settings/organisation/privacy');
        expect(screen.getByRole('heading', { name: 'Privacy Shield settings' })).toBeVisible();
    });

    it('identifies exchanged tool categories in review while keeping custom type names private', async () => {
        serve({ doc: {
            ...policy,
            toolPiiPolicy: { ...policy.toolPiiPolicy, external: { blockCategories: ['InternationalBankingAccountNumber', TYPE.id] } },
        } });
        const user = userEvent.setup();
        await renderLoaded();
        await user.click(screen.getByRole('switch', { name: 'Block IBANs in external tools' }));
        await user.click(screen.getByRole('switch', { name: 'Block email addresses in external tools' }));
        await user.click(saveButton());
        const review = await screen.findByRole('dialog');
        expect(review).toHaveTextContent('External tool rules · Add pii.email_address');
        expect(review).toHaveTextContent('External tool rules · Remove pii.iban');
        expect(review).not.toHaveTextContent(TYPE.name);
    });

    it('saves and discards a dormant draft with the authoritative revision, then explicitly resumes', async () => {
        let config = { ...policy, enabled: false };
        serve({
            doc: config,
            put: body => {
                if (body.discardDraft) config = { ...policy, enabled: false, revision: 'r3' };
                else if (body.enabled) config = { ...config, enabled: true, revision: 'r4', hasDraft: false, draftFields: [] };
                else config = { ...config, ...body, revision: 'r2', hasDraft: true, draftFields: ['monitorIntegrations'] };
                return { config };
            },
        });
        const user = userEvent.setup();
        await renderLoaded();
        await user.click(connectedApps());
        await apply(user, 'Save draft');
        expect(await screen.findByText('Draft saved. Privacy Shield is still off.')).toBeVisible();
        expect(screen.getByText('Protection off')).toBeVisible();
        expect(putBodies[0]).toEqual({ enabled: false, revision: 'r1', monitorIntegrations: true });

        await user.click(screen.getByRole('button', { name: 'Overview' }));
        expect(screen.getByRole('heading', { name: 'Draft settings' })).toBeVisible();
        expect(screen.getByText('A saved draft is available in settings.')).toBeVisible();
        expect(screen.queryByText('Scan connected apps')).toBeNull();

        await user.click(screen.getByRole('button', { name: 'Manage settings' }));
        await user.click(screen.getByRole('button', { name: 'Discard draft' }));
        const review = await screen.findByRole('alertdialog');
        expect(review).toHaveTextContent('Alpha BV');
        await user.click(within(review).getByRole('button', { name: 'Discard draft' }));
        await waitFor(() => expect(connectedApps()).not.toBeChecked());
        expect(putBodies[1]).toEqual({ enabled: false, revision: 'r2', discardDraft: true });

        await user.click(orgProtection());
        await apply(user, 'Turn on and apply');
        expect(await screen.findByText('Protection on')).toBeVisible();
        expect(putBodies[2]).toEqual({ enabled: true, revision: 'r3' });
    });

    it('checks premium controls on the target, shows partial failures, and accepts only the saved response', async () => {
        const community = { ...policy, capabilities: { ...policy.capabilities, web_search_guard: false, custom_data_types: false } };
        serve({
            doc: community,
            put: () => ({ ok: false, config: { ...community, revision: 'r2' }, partialFailures: ['custom_registry'] }),
        });
        const user = userEvent.setup();
        await renderLoaded();
        expect(screen.queryByRole('switch', { name: /Block IBANs/ })).toBeNull();
        expect(screen.getAllByText('Not included in this plan')).toHaveLength(3);
        await user.click(connectedApps());
        await apply(user);
        expect(await screen.findByText(/Some changes could not be applied/)).toBeVisible();
        expect(connectedApps()).not.toBeChecked();
        expect(putBodies).toEqual([{ enabled: true, revision: 'r1', monitorIntegrations: true }]);
    });

    it('holds a stale browser at 409 until it loads the new version', async () => {
        const base = authFetch.getMockImplementation();
        let latest = policy;
        authFetch.mockImplementation(async (url, opts) => {
            if (url.endsWith('/' + ORG_ID)) {
                if (opts?.method !== 'PUT') return ok(latest);
                const body = JSON.parse(opts.body);
                putBodies.push(body);
                if (body.revision === 'r1') {
                    latest = { ...policy, revision: 'r2', monitorIntegrations: true };
                    return { ...ok({ error: 'controls_conflict' }), ok: false, status: 409 };
                }
                latest = { ...latest, ...body, revision: 'r3' };
                return ok({ config: latest });
            }
            return base(url, opts);
        });
        const user = userEvent.setup();
        await renderLoaded();
        await user.click(connectedApps());
        await apply(user);
        expect(await screen.findByText(/Another administrator changed these settings/)).toBeVisible();
        expect(saveButton()).toBeDisabled();
        expect(putBodies).toHaveLength(1);
        await user.click(screen.getByRole('button', { name: 'Reload settings' }));
        await waitFor(() => expect(connectedApps()).toBeChecked());
        expect(screen.getByText(/Scan connected apps changed from Off to On/)).toBeVisible();
        expect(saveButton()).toBeDisabled();
        await user.click(connectedApps());
        await apply(user);
        expect(putBodies.at(-1)).toEqual({ enabled: true, revision: 'r2', monitorIntegrations: false });
    });
});

describe('additional safeguards', () => {
    const policy = {
        ...NEW_STORED, revision: 'r1', hasDraft: false, draftFields: [], monitorIntegrations: false,
        patternCollections: [{ id: 'claims', name: 'Claims' }, { id: 'members', name: 'Member codes' }],
    };
    const open = (user, label) => user.click(screen.getByText(label, { selector: 'summary' }));

    it('uses the legacy failure fallback and omits unchanged safeguards from a sparse save', async () => {
        const { piiFailureMode: _old, ...doc } = policy;
        serve({ doc });
        const user = userEvent.setup();
        await renderLoaded();
        await open(user, 'Incomplete checks');
        expect(screen.getByRole('combobox', { name: 'Personal data detector' })).toHaveValue('fail_open');
        expect(screen.getByRole('combobox', { name: 'Notebook AI' })).toHaveValue('fail_open');
        expect(screen.getByRole('combobox', { name: 'Oversized uploads' })).toHaveValue('fail_closed');
        await user.click(screen.getByRole('switch', { name: 'Scan connected apps' }));
        await apply(user);
        expect(putBodies).toEqual([{ enabled: true, revision: 'r1', monitorIntegrations: true }]);
    });

    it('removes a vanished collection and reviews the proposed action and directions', async () => {
        serve({ doc: { ...policy, action: 'delete', collectionIds: ['missing'], stalenessWarnings: [{ collectionId: 'missing' }] } });
        const user = userEvent.setup();
        await renderLoaded();
        await open(user, 'Pattern rules');
        await user.click(screen.getByRole('switch', { name: 'Unavailable collection (missing)' }));
        await user.click(screen.getByRole('switch', { name: 'Member codes' }));
        await user.selectOptions(screen.getByRole('combobox', { name: 'When a pattern matches' }), 'redact');
        await user.click(screen.getByRole('switch', { name: 'Replies from the AI' }));
        expect(screen.getByRole('button', { name: /Privacy Shield settings/ })).toBeVisible();

        await user.click(saveButton());
        const review = await screen.findByRole('dialog');
        expect(review).toHaveTextContent('Hide matches from the selected collections (1).');
        expect(review).toHaveTextContent('Automation output may go unchecked.');
        expect(putBodies).toHaveLength(0);
        await user.click(within(review).getByRole('button', { name: 'Apply changes' }));
        expect(putBodies).toEqual([{
            enabled: true, revision: 'r1', collectionIds: ['members'], action: 'redact',
            scope: { userInput: false, agentOutput: false },
        }]);
    });

    it('reviews existing draft safeguards before a sparse reactivation', async () => {
        serve({ doc: {
            ...policy, enabled: false, hasDraft: true, draftFields: ['collectionIds', 'dlpFailureMode'],
            action: 'delete', collectionIds: ['claims'], dlpFailureMode: 'fail_open', piiFailureMode: 'fail_closed',
        } });
        const user = userEvent.setup();
        await renderLoaded();
        await user.click(screen.getByRole('switch', { name: 'Organisation protection' }));
        await user.click(saveButton());
        const review = await screen.findByRole('dialog');
        expect(review).toHaveTextContent('Block matches from the selected collections (1).');
        expect(review).toHaveTextContent('Notebook AI may process incompletely checked content.');
        expect(review).toHaveTextContent('Sending stops if the detector fails.');
        await user.click(within(review).getByRole('button', { name: 'Turn on and apply' }));
        expect(putBodies).toEqual([{ enabled: true, revision: 'r1' }]);
    });

    it('clears an authorised custom search override without changing tool rules', async () => {
        serve({ doc: { ...policy, webSearchGuardPiiCategories: [TYPE.id] } });
        const user = userEvent.setup();
        await renderLoaded();
        await open(user, 'Search categories');
        expect(screen.getByRole('switch', { name: TYPE.name })).toBeChecked();
        await user.click(screen.getByRole('button', { name: 'Use detection categories' }));
        expect(screen.getByText('Same as detection')).toBeVisible();
        await user.click(saveButton());
        const review = await screen.findByRole('dialog');
        expect(review).toHaveTextContent('Search checks will follow the detection categories.');
        await user.click(within(review).getByRole('button', { name: 'Apply changes' }));
        expect(putBodies).toEqual([{ enabled: true, revision: 'r1', webSearchGuardPiiCategories: [] }]);
    });

    it('reports server validation of a hostname or collection without dropping the pending change', async () => {
        serve({ doc: policy });
        const original = authFetch.getMockImplementation();
        authFetch.mockImplementation(async (url, opts) => {
            if (opts?.method !== 'PUT') return original(url, opts);
            const body = JSON.parse(opts.body);
            const field = body.collectionIds ? 'collectionIds' : 'dlpAllowlistedHosts';
            return { ok: false, status: 400, json: async () => ({
                code: 'invalid_request', error: 'Invalid setting',
                details: [{ path: 'body.' + field, message: 'Invalid value' }],
            }) };
        });
        const user = userEvent.setup();
        await renderLoaded();
        await open(user, 'Trusted model hosts');
        const host = screen.getByRole('textbox', { name: 'Model hostname' });
        await user.type(host, 'https://models.example.com');
        await user.click(screen.getByRole('button', { name: 'Add host' }));
        expect(screen.getByRole('alert')).toHaveTextContent(/Use a full hostname/);
        expect(saveButton()).toBeDisabled();

        await user.clear(host);
        await user.type(host, 'co.uk');
        await user.click(screen.getByRole('button', { name: 'Add host' }));
        await apply(user);
        expect(await screen.findByText(/Use a full hostname/)).toBeVisible();
        expect(screen.getByRole('button', { name: 'Remove co.uk' })).toBeVisible();

        await open(user, 'Pattern rules');
        await user.click(screen.getByRole('switch', { name: 'Member codes' }));
        await apply(user);
        expect(await screen.findByText(/Review the selected pattern collections/)).toBeVisible();
        expect(screen.getByRole('switch', { name: 'Member codes' })).toBeChecked();
    });
});
