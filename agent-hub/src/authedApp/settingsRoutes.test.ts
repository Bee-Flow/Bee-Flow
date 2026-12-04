// @vitest-environment node
/**
 * FROZEN_LEGACY (F2) — the /app/settings/* segment space.
 *
 * Sibling of appRoutes.test.js, one level deeper: pageFromPath stops at
 * 'settings', and everything below that second segment is decided here. Two
 * things are pinned, for the same two reasons as in appRoutes.test.js:
 *
 * 1. The shapes that have gone OUT. /app/settings/account/license and
 *    /app/settings/organisation/license are the Stripe checkout return URLs
 *    (BFSF-244), /app/settings/help_support?thread= and /app/settings/learning
 *    are notification links. server/core/appPaths.js mints them and
 *    appPaths.test.js pins the mint side; this file pins the parse side.
 *
 * 2. The G3 collision. 'account' and 'organisation' are group parents, matched
 *    before the top-level lookup. A top-level tab that took one of those names
 *    would be unreachable, and reversing the order to let it win would strand
 *    every payment receipt. The guard below fails the moment someone adds a
 *    tab id that collides — which is the whole reason the tables moved out of
 *    AdvancedSettings.jsx.
 *
 * Renaming a segment is a route move: the new name here, the old one in
 * SETTINGS_LEGACY_SEGMENT_ALIASES, and this freeze updated in the same commit.
 *
 * Third thing pinned, and it is not a freeze but a coupling: the sidebar rows
 * in pages/settings/settingsNavItems.jsx are DERIVED from
 * SETTINGS_TOP_LEVEL_TAB_IDS. G1 (a section in the nav with no address) came
 * from those being two literals, so the tests below read the real nav module
 * rather than a copy of it.
 */

import { describe, it, expect } from 'vitest';
import {
    SETTINGS_TOP_LEVEL_TAB_IDS,
    SETTINGS_PAGE_TABS,
    SETTINGS_GROUP_SEGMENTS,
    SETTINGS_LEGACY_SEGMENT_ALIASES,
    SETTINGS_ACCOUNT_ID_TO_URL,
    SETTINGS_ORG_ID_TO_URL,
    isUnknownSettingsPath,
    settingsTabFromPath,
    settingsPathForTab,
    settingsOrgDeepSegsFromPath,
    SETTINGS_ORG_ADMIN_TARGETS,
    settingsOrgAdminTarget,
    orgSettingsAdminTarget,
    orgSettingsStudioTarget,
    orgLicensePage,
    isOrgLicensePath,
} from './settingsRoutes';
import {
    NAV_ITEMS,
    MOBILE_VISIBLE_TOP_TABS,
    SETTINGS_DESKTOP_ONLY_TABS,
    SETTINGS_NAV_ROW_IDS,
    SETTINGS_SECTION_IDS,
} from '../pages/settings/settingsNavItems';

const MOVE_HINT = 'Renaming a settings segment = ONE commit across '
    + 'SETTINGS_TOP_LEVEL_TAB_IDS + SETTINGS_LEGACY_SEGMENT_ALIASES for the old '
    + 'segment + this freeze. See the header of this file and of settingsRoutes.js.';

describe('the top-level tab segments are frozen', () => {
    it('matches the frozen list of segments exactly', () => {
        // The freeze itself: a hand-written table, so a segment cannot change
        // quietly. What it does NOT do is compare anything to the nav — that
        // is the test below, and its absence was G1's actual cause.
        // 'security' moved into Account (an alias below keeps its address).
        expect(SETTINGS_TOP_LEVEL_TAB_IDS, MOVE_HINT).toEqual([
            'preferences',
            'appearance',
            'memory',
            'notifications',
            'integrations',
            'learning',
            'help_support',
        ]);
        expect(SETTINGS_PAGE_TABS).toEqual(['learning']);
    });

    it('is the list the settings nav is built from — same ids, same order (G1)', () => {
        // The real coupling, read from the nav module instead of retyped. G1
        // was a nav row without an address ('security' rendered, clicked, and
        // changed nothing in the URL); the mirror image is an address with no
        // way in. Deriving NAV_ITEMS from SETTINGS_TOP_LEVEL_TAB_IDS makes both
        // impossible, and this is what proves the derivation is still there —
        // add an eighth row by hand and it goes red instead of shipping G1
        // again.
        // Help and Learn are addressable here but are pages of their own, not rows.
        expect(SETTINGS_SECTION_IDS).toEqual(SETTINGS_TOP_LEVEL_TAB_IDS.filter(id => !SETTINGS_PAGE_TABS.includes(id)));
        expect(NAV_ITEMS.map(item => item.id), MOVE_HINT).toEqual(SETTINGS_SECTION_IDS);
        // Every row is renderable: a derived id with no presentation entry
        // falls back to a placeholder row, which must never reach a user.
        const unlabelled = NAV_ITEMS.filter(item => !item.labelKey || !item.icon).map(item => item.id);
        expect(unlabelled, 'Give the tab a labelKey + icon in pages/settings/settingsNavItems.jsx.').toEqual([]);
        // And the other way round: a presentation row for an id that is not
        // addressable would simply never be built, which is a silent no-op
        // rather than a visible bug — so it fails here.
        expect([...SETTINGS_NAV_ROW_IDS].sort(), 'A nav row needs its segment in '
            + 'SETTINGS_TOP_LEVEL_TAB_IDS, or it renders nowhere.').toEqual([...SETTINGS_SECTION_IDS].sort());
        // Preferences stays first: Simple Mode renders NAV_ITEMS[0] alone, and
        // it is where every bounce (simple mode, self-hosted, phone, unknown
        // segment) lands.
        expect(NAV_ITEMS[0].id).toBe('preferences');
        expect(settingsTabFromPath('/app/settings')).toBe(NAV_ITEMS[0].id);
    });

    it('keeps the phone subset a real subset, subtracted from this list', () => {
        // The comment above MOBILE_VISIBLE_TOP_TABS used to claim 'a strict
        // subset' with nothing enforcing it. It is built by subtraction now;
        // this pins the result, so hiding a section on phones is one edit to
        // SETTINGS_DESKTOP_ONLY_TABS.
        expect(SETTINGS_DESKTOP_ONLY_TABS, MOVE_HINT).toEqual(['learning']);
        expect(MOBILE_VISIBLE_TOP_TABS).toEqual(
            SETTINGS_TOP_LEVEL_TAB_IDS.filter(id => !SETTINGS_DESKTOP_ONLY_TABS.includes(id)),
        );
        expect(MOBILE_VISIBLE_TOP_TABS).toEqual(['preferences', 'appearance', 'memory', 'notifications', 'integrations', 'help_support']);
        // A phone-visible tab is a deep link a phone may follow: /app/settings
        // is on MOBILE_ALLOWED_PAGES, so each of these must still resolve.
        for (const id of MOBILE_VISIBLE_TOP_TABS) {
            expect(settingsTabFromPath(`/app/settings/${id}`), MOVE_HINT).toBe(id);
        }
    });

    it('round-trips every tab: id → path → id', () => {
        for (const id of SETTINGS_TOP_LEVEL_TAB_IDS) {
            const path = settingsPathForTab(id);
            expect(path, MOVE_HINT).toBe(id === 'learning' ? '/app/learn' : `/app/settings/${id}`);
            expect(settingsTabFromPath(path), `${path} must stay the address of '${id}'. ${MOVE_HINT}`).toBe(id);
        }
    });

    it('knows a section that does not exist from one that does, moved or is a group', () => {
        expect(isUnknownSettingsPath('/app/settings/not-a-section-2026')).toBe(true);
        for (const path of ['/app/settings', '/app/settings/memory', '/app/settings/security', '/app/settings/organisation/license', '/app/settings/account/license', '/app/settings/learning/course-foundations', '/app/projects/nope']) {
            expect(isUnknownSettingsPath(path), path).toBe(false);
        }
    });

    it('opens Preferences on the bare path and on an unknown segment', () => {
        expect(settingsTabFromPath('/app/settings')).toBe('preferences');
        expect(settingsTabFromPath('/app/settings/')).toBe('preferences');
        expect(settingsTabFromPath('/app/settings/not-a-section-2026')).toBe('preferences');
    });

    it('answers null outside the settings tree, so the caller keeps its own tab', () => {
        expect(settingsTabFromPath('/app')).toBeNull();
        expect(settingsTabFromPath('/app/studio/approvals')).toBeNull();
    });
});

describe('G3: the group parents own their segment', () => {
    it('never lets a top-level tab claim a group segment', () => {
        // The runtime guarantee, stated as a test because the branch order in
        // settingsTabFromPath is what enforces it: 'organisation' and
        // 'account' are matched first, so a tab id equal to either would be
        // dead on arrival. G2 renames the first row's LABEL to 'Account' — the
        // segment stays 'preferences'.
        const collisions = SETTINGS_TOP_LEVEL_TAB_IDS.filter(id => SETTINGS_GROUP_SEGMENTS.includes(id));
        expect(collisions, 'A top-level settings tab may not use a group segment: '
            + '/app/settings/account/* and /app/settings/organisation/* are the '
            + 'consumer and org sub-tab parents, and account/license is a Stripe '
            + 'return URL. Give the tab its own segment instead.').toEqual([]);
    });

    it('keeps /app/settings/account the consumer group, not a tab', () => {
        expect(settingsTabFromPath('/app/settings/account')).toBe('consumer_license');
        expect(settingsTabFromPath('/app/settings/organisation')).toBe('license');
    });
});

describe('FROZEN_LEGACY: settings paths the server has minted', () => {
    it('parses every shape appPaths.js mints back to its own tab', () => {
        // [link as minted, tab id it must open, writer]. The query is stripped
        // the same way the settings reader does it — it routes on the pathname.
        const frozen = [
            ['/app/settings/account/license?checkout=success', 'consumer_license', 'Stripe checkout return (BFSF-244)'],
            ['/app/settings/organisation/license?checkout=cancelled', 'license', 'Stripe checkout return (BFSF-244)'],
            ['/app/settings/help_support?thread=t1', 'help_support', 'routes/support/threads.js'],
            ['/app/settings/learning', 'learning', 'jobs/learningNudge.js'],
            ['/app/learn', 'learning', 'the Learning Center'],
            ['/app/learn/course-foundations', 'learning', 'a course'],
        ];
        const wrong = frozen
            .map(([link, tab, writer]) => {
                const got = settingsTabFromPath(link.split('?')[0]);
                return got === tab ? null : `${link} (${writer}): expected '${tab}', got '${got}'`;
            })
            .filter(Boolean);
        expect(wrong, `These links are already in mailboxes and payment receipts. ${MOVE_HINT}`).toEqual([]);
    });

    it('keeps the consumer and organisation sub-segments parsing', () => {
        expect(SETTINGS_ACCOUNT_ID_TO_URL, MOVE_HINT).toEqual({
            consumer_license: 'license',
            consumer_privacy: 'privacy',
            consumer_usage: 'usage',
            consumer_integrations: 'integrations',
            consumer_beta: 'beta',
        });
        expect(SETTINGS_ORG_ID_TO_URL, MOVE_HINT).toEqual({
            license: 'license',
            auth: 'auth',
            privacy: 'privacy',
            encryption: 'encryption',
            ai_context: 'ai-context',
            integration_cache: 'integration-cache',
            info: 'info',
            org_usage: 'usage',
            org_compliance: 'compliance',
            org_users: 'users',
            org_academy: 'academy',
            org_integrations: 'integrations',
            org_mcp: 'mcp',
            org_mcp_access: 'mcp-access',
            org_github_sync: 'github-sync',
            org_nextcloud_sync: 'nextcloud-sync',
            org_meeting_templates: 'meeting-templates',
            org_azure: 'azure',
            cowork: 'cowork',
        });
        for (const [id, url] of Object.entries(SETTINGS_ACCOUNT_ID_TO_URL)) {
            expect(settingsPathForTab(id)).toBe(`/app/settings/account/${url}`);
            expect(settingsTabFromPath(`/app/settings/account/${url}`)).toBe(id);
        }
        for (const [id, url] of Object.entries(SETTINGS_ORG_ID_TO_URL)) {
            expect(settingsPathForTab(id)).toBe(`/app/settings/organisation/${url}`);
            expect(settingsTabFromPath(`/app/settings/organisation/${url}`)).toBe(id);
        }
    });

    it('keeps the renamed segment alive: /app/settings/simple-mode', () => {
        // Simple Mode is a toggle inside Preferences now. The alias is not a
        // retention window — an old bookmark does not expire.
        expect(SETTINGS_LEGACY_SEGMENT_ALIASES, MOVE_HINT).toEqual({ 'simple-mode': 'preferences', security: 'preferences' });
        expect(settingsTabFromPath('/app/settings/simple-mode')).toBe('preferences');
        // Security is part of Account ("Sign-in and security") now.
        expect(settingsTabFromPath('/app/settings/security')).toBe('preferences');
    });

    it('reads the two deep segments under an organisation sub-tab', () => {
        // ComplianceHub's section + check id, and a usage report.
        expect(settingsOrgDeepSegsFromPath('/app/settings/organisation/compliance/dsr/req%2F1'))
            .toEqual({ seg1: 'dsr', seg2: 'req/1' });
        expect(settingsOrgDeepSegsFromPath('/app/settings/organisation/usage/safety'))
            .toEqual({ seg1: 'safety', seg2: '' });
        expect(settingsOrgDeepSegsFromPath('/app/settings/security')).toEqual({ seg1: '', seg2: '' });
    });
});

describe('the organisation pages moved to the admin dashboard (desktop)', () => {
    // One target per organisation sub-tab: the old address is a lookup, and a
    // new sub-tab without a target goes red here. Changed on purpose (wave 2):
    // AI context, Users and Meeting templates point at their new rows.
    const EXPECTED: Record<string, string> = {
        info: 'admin/organisation/info',
        auth: 'admin/organisation/auth',
        license: 'admin/organisation/license',
        org_academy: 'admin/organisation/academy',
        encryption: 'admin/organisation/encryption',
        ai_context: 'admin/organisation/conversations',
        integration_cache: 'admin/organisation/integration-cache',
        cowork: 'admin/organisation/cowork',
        org_meeting_templates: 'admin/organisation/meeting-notes',
        org_integrations: 'admin/organisation/integrations',
        org_mcp: 'admin/organisation/mcp',
        org_mcp_access: 'admin/organisation/mcp-access',
        org_github_sync: 'admin/organisation/github-sync',
        org_nextcloud_sync: 'admin/organisation/nextcloud-sync',
        org_azure: 'admin/organisation/azure',
        org_users: 'admin/people',
        org_usage: 'admin/monitoring',
        privacy: 'admin/security/guardrails',
        org_compliance: 'admin/compliance',
    };

    it('has exactly one target for every organisation sub-tab', () => {
        expect(SETTINGS_ORG_ADMIN_TARGETS).toEqual(EXPECTED);
        expect(Object.keys(SETTINGS_ORG_ADMIN_TARGETS).sort()).toEqual(Object.keys(SETTINGS_ORG_ID_TO_URL).sort());
    });

    it.each(Object.entries(SETTINGS_ORG_ID_TO_URL))('%s: /app/settings/organisation/%s resolves to its target', (id, segment) => {
        expect(settingsOrgAdminTarget(settingsTabFromPath(`/app/settings/organisation/${segment}`) as string)).toBe(EXPECTED[id]);
    });

    it('keeps the Compliance section and check, and opens a usage report as its Monitoring page', () => {
        const deep = (path: string) => settingsOrgAdminTarget(settingsTabFromPath(path) as string, settingsOrgDeepSegsFromPath(path));
        expect(deep('/app/settings/organisation/compliance')).toBe('admin/compliance');
        expect(deep('/app/settings/organisation/compliance/dsr/req%2F7')).toBe('admin/compliance/dsr/req%2F7');
        expect(deep('/app/settings/organisation/compliance/frameworks')).toBe('admin/compliance/frameworks');
        expect(deep('/app/settings/organisation/usage/adoption')).toBe('admin/monitoring/adoption');
        expect(deep('/app/settings/organisation/usage/spend')).toBe('admin/monitoring/spend');
        expect(deep('/app/settings/organisation/usage/quality')).toBe('admin/monitoring/feedback');
        expect(deep('/app/settings/organisation/usage/terminations')).toBe('admin/monitoring/terminations');
        expect(deep('/app/settings/organisation/usage/unknown')).toBe('admin/monitoring');
    });

    // Changed on purpose (wave 2): People holds the users, invitations, groups and roles; the model tiers are
    // Organisation > Models and the Nextcloud sync Organisation > Nextcloud.
    it('opens a Users & Groups sub-tab as its page: People, Models or Nextcloud', () => {
        const deep = (path: string) => settingsOrgAdminTarget(settingsTabFromPath(path) as string, settingsOrgDeepSegsFromPath(path));
        expect(deep('/app/settings/organisation/users')).toBe('admin/people');
        expect(deep('/app/settings/organisation/users/customTiers')).toBe('admin/organisation/models');
        expect(deep('/app/settings/organisation/users/roles')).toBe('admin/people/org-roles');
        expect(deep('/app/settings/organisation/users/groups')).toBe('admin/people/groups');
        expect(deep('/app/settings/organisation/users/sync')).toBe('admin/organisation/nextcloud-sync');
        expect(deep('/app/settings/organisation/users/unknown')).toBe('admin/people');
    });

    it('leaves the personal and consumer tabs where they are', () => {
        for (const id of [...SETTINGS_TOP_LEVEL_TAB_IDS, ...Object.keys(SETTINGS_ACCOUNT_ID_TO_URL)]) {
            expect(settingsOrgAdminTarget(id), id).toBeNull();
        }
    });

    // Changed on purpose (wave 2): Knowledge bases is a dashboard row too now. Changed again: Agents left the
    // dashboard for Studio → Agents.
    it('maps every old /app/org-settings tab onto its dashboard row', () => {
        expect(orgSettingsAdminTarget('organisation')).toBe('admin/organisation/info');
        // The dashboard has no Agents page any more: that tab is Studio's (orgSettingsStudioTarget).
        expect(orgSettingsAdminTarget('agents')).toBeNull();
        expect(orgSettingsStudioTarget('agents')).toBe('studio/agents');
        for (const seg of ['organisation', 'users', '', undefined]) expect(orgSettingsStudioTarget(seg)).toBeNull();
        expect(orgSettingsAdminTarget('knowledge-bases')).toBe('admin/organisation/knowledge-bases');
        expect(orgSettingsAdminTarget('github-sync')).toBe('admin/organisation/github-sync');
        expect(orgSettingsAdminTarget('nextcloud-sync')).toBe('admin/organisation/nextcloud-sync');
        expect(orgSettingsAdminTarget('users')).toBe('admin/people');
        expect(orgSettingsAdminTarget('users', 'groups')).toBe('admin/people/groups');
        expect(orgSettingsAdminTarget('users', 'customTiers')).toBe('admin/organisation/models');
        expect(orgSettingsAdminTarget('users', 'roles')).toBe('admin/people/org-roles');
        expect(orgSettingsAdminTarget('users', 'other')).toBe('admin/people');
        for (const seg of ['', 'nope', undefined]) expect(orgSettingsAdminTarget(seg)).toBeNull();
    });

    it('the subscription gate: the dashboard licence page on a desktop, the Settings one on a phone; both are the licence page', () => {
        expect(orgLicensePage(false)).toBe('admin/organisation/license');
        expect(orgLicensePage(true)).toBe('settings/organisation/license');
        expect(isOrgLicensePath('/app/admin/organisation/license')).toBe(true);
        // The Stripe return address keeps working (and redirects on a desktop).
        expect(isOrgLicensePath('/app/settings/organisation/license')).toBe(true);
        expect(isOrgLicensePath('/app/admin/organisation/info')).toBe(false);
        expect(isOrgLicensePath('/app/agents')).toBe(false);
    });
});
