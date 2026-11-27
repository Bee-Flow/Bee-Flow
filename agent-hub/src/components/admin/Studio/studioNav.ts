import type { TranslateFn } from '@/hooks/useTranslation';
import { firstOpenStudioSection, makeCanUse, resolveStudioNav, studioPermissionHeld } from './studioGates';
import type { StudioGateCtx, StudioNavDescriptor } from './studioGates';
import { isStudioStart, STUDIO_SECTIONS, type StudioSectionDescriptor } from './studioSections';

/** The user fields makeCanUse reads. */
type CanUseUserFields = NonNullable<Parameters<typeof makeCanUse>[0]>;

/** The user fields the Studio gates read. */
export interface StudioNavUser extends CanUseUserFields {
    isAdmin?: boolean | null;
    orgRole?: string | null;
}

/** A nav section as the gates leave it: `locked` is the lock reason, `topLevelEntrance` a row of its own. */
interface EntrySection {
    locked?: unknown;
    topLevelEntrance?: unknown;
}

type Sections<T> = ReadonlyArray<T | null | undefined> | null | undefined;

/** `label(t, locale)`; the method-style signature keeps parameter bivariance, so a runtime module's `(t, locale: string)` fits. */
type StudioLabelFn = { bivarianceHack(t: TranslateFn, locale?: string): string }['bivarianceHack'];

/** What `studioSectionLabel` reads: a runtime module's `label(t, locale)`, or a built-in section's key. */
export interface StudioLabelled {
    id?: string;
    label?: StudioLabelFn | string;
    labelKey?: string | null;
    labelFallback?: string | null;
}

/** What `studioSectionAccess` answers. */
export interface StudioSectionAccess {
    allowed: boolean;
    redirectTo: string | null;
}

/**
 * The two steps between "the registry" and "the rows a person sees", in one
 * place so the rail (StudioRail.jsx), the sidebar's Studio flyout
 * (Sidebar.jsx) and the Start screen (StudioStart.jsx) cannot answer the gate
 * question three different ways.
 *
 * Pure functions, not a hook, on purpose: each caller already holds the
 * context values from its own position in the tree (Sidebar reads them beside
 * a dozen other things; Studio's Start screen reads them in a lazy chunk), and
 * a hook here would either subscribe to those contexts a second time or force
 * the caller to hand them over anyway.
 */

/**
 * The ctx every `gate(ctx)` in the registry is called with.
 *
 * `lockReason` is deliberately NOT passed through while the entitlements are
 * still loading or their fetch failed: `can` answers false for everything in
 * both states, so lockReason would call each gated section 'ceiling' and a
 * licensed org would watch Apps / Webpages / Meeting notes / Solutions /
 * Skills flash "Available on a higher plan" on every page load. A row is only
 * locked once the answer is real; until then a failed gate hides the row, as
 * it always did.
 */
export function studioGateContext({
    user, hasLicenseFeature, hasPermission,
    can, lockReason, entitlementsLoading = false, entitlementsError = null,
}: {
    user?: StudioNavUser | null;
    hasLicenseFeature: StudioGateCtx['hasLicenseFeature'];
    hasPermission: StudioGateCtx['hasPermission'];
    can: StudioGateCtx['can'];
    lockReason?: StudioGateCtx['lockReason'] | null;
    entitlementsLoading?: boolean;
    entitlementsError?: unknown;
}): StudioGateCtx {
    const answerIsReal = !entitlementsLoading && !entitlementsError && typeof lockReason === 'function';
    return {
        user,
        hasLicenseFeature,
        hasPermission,
        canUse: makeCanUse(user),
        can,
        lockReason: answerIsReal ? lockReason : () => null,
    };
}

/**
 * The nav rows for a gate context: every gate-passing section plus the ones
 * locked on a licence/capability (spread with `locked`), minus the sections
 * that carry their own top-level entrance.
 *
 * `hiddenFromNav` is filtered HERE rather than in resolveStudioNav because it
 * is a nav concern and the shell still has to route to those sections:
 * Approvals is one, and it stays fully renderable from its own sidebar row,
 * the notification bell and every e-mail deep link.
 */
export function studioNavSections<T extends StudioNavDescriptor & { hiddenFromNav?: boolean }>(
    apps: readonly T[] | null | undefined,
    ctx: StudioGateCtx,
): Array<T & { locked: string | null }> {
    return resolveStudioNav(apps, ctx).filter((app) => !app.hiddenFromNav);
}

/**
 * Who had Studio before sections opened per permission: an admin, or someone
 * whose role builds agents or skills. Builders keep exactly the Studio they
 * had — every section their gates pass, the locked signposts, Documents and
 * the Start screen — so this is kept as its own answer rather than folded
 * into the section count below.
 */
export function isStudioBuilder(user: StudioNavUser | null | undefined): boolean {
    const perms = user?.permissions || [];
    return !!user?.isAdmin || perms.includes('all')
        || perms.includes('create_agents') || perms.includes('manage_agents') || perms.includes('manage_skills')
        || user?.orgRole === 'admin' || user?.orgRole === 'org_admin';
}

/**
 * The sections that earn someone a Studio entry: open (a locked row is a
 * signpost, not a door) and not reachable from a sidebar row of their own
 * (Documents, `topLevelEntrance`). A member whose role opens Meeting Notes
 * gets Studio for it; a member whose role opens nothing in Studio does not get
 * a Studio holding only Documents.
 */
export function studioEntrySections<T extends EntrySection>(sections: Sections<T>): T[];
export function studioEntrySections(sections: Sections<EntrySection>): Array<EntrySection | null | undefined> {
    return (sections || []).filter((s) => s && !s.locked && !s.topLevelEntrance);
}

/**
 * Does this person get Studio at all (the sidebar row, the rail)? A builder
 * as before, and now also anyone with at least one section of their own.
 * `sections` is the studioNavSections output — every gate already applied,
 * so a section counts only when its licence, programme AND permission pass.
 * Simple Mode and phone width are the caller's (Sidebar.jsx).
 */
export function canSeeStudio({ user, sections }: { user?: StudioNavUser | null; sections?: Sections<EntrySection> }): boolean {
    return isStudioBuilder(user) || studioEntrySections(sections).length > 0;
}

/**
 * Where the Studio row lands. A builder: the first open section, as before.
 * Anyone else: the first section that earned them Studio — never Documents,
 * which they have a row for, and never a fallback they may not open (null).
 */
export function studioLanding<T extends EntrySection>(args: { user?: StudioNavUser | null; sections?: Sections<T>; fallback: null }): T | null;
export function studioLanding<T extends EntrySection>(args: { user?: StudioNavUser | null; sections?: Sections<T>; fallback?: StudioSectionDescriptor }): T | StudioSectionDescriptor | null;
export function studioLanding<T extends EntrySection>(
    { user, sections, fallback = STUDIO_SECTIONS[0] }: { user?: StudioNavUser | null; sections?: Sections<T>; fallback?: StudioSectionDescriptor | null },
): T | StudioSectionDescriptor | null {
    return isStudioBuilder(user)
        ? firstOpenStudioSection(sections, fallback)
        : firstOpenStudioSection(studioEntrySections(sections), null);
}

/**
 * May the shell render `section` for this person? The sidebar and the rail
 * only LIST what passes; this is the same answer for a direct URL, so a
 * section that is hidden from someone cannot be reached by typing its address.
 *
 *   - Start is a builder's dashboard (the map, the makers figure, the "New"
 *     menu over every kind): someone who has Studio for one or two sections
 *     lands on their first section instead.
 *   - A section whose PERMISSION leg fails is refused. Only that leg: a
 *     licence or capability miss still renders, and the section's own
 *     upgrade panel or the server's 403 says why — exactly as before, and
 *     without bouncing anyone while the entitlements are still loading.
 *   - `hiddenFromNav` sections (Approvals) are not refused here: they have
 *     their own entrance, e-mail and bell deep links land on them, and the
 *     section decides itself what an assignee may see.
 *   - An unknown id or a runtime module (no `permission`) renders as before.
 *
 * Returns { allowed, redirectTo } — redirectTo is the urlSegment of the first
 * section this person may open, or null when there is none (the shell then
 * shows its no-access state).
 */
export function studioSectionAccess({ section, apps, user, hasPermission, sections }: {
    section: string;
    apps?: ReadonlyArray<(Pick<StudioNavDescriptor, 'id' | 'permission'> & { hiddenFromNav?: boolean }) | null | undefined> | null;
    user?: StudioNavUser | null;
    hasPermission?: ((permission: string) => unknown) | null;
    sections?: Sections<EntrySection & { urlSegment: string }>;
}): StudioSectionAccess {
    const allowed: StudioSectionAccess = { allowed: true, redirectTo: null };
    const refuse = (): StudioSectionAccess => {
        const to = studioLanding({ user, sections, fallback: null });
        return { allowed: false, redirectTo: to ? to.urlSegment : null };
    };
    if (isStudioStart(section)) return isStudioBuilder(user) ? allowed : refuse();
    const app = (apps || []).find((a) => a?.id === section);
    if (!app || app.hiddenFromNav) return allowed;
    return studioPermissionHeld(app, hasPermission) ? allowed : refuse();
}

/**
 * The name of one section.
 *
 * Two kinds of descriptors, one answer: a runtime module carries a locale-aware
 * `label(t, locale)`, a built-in section an i18n key with an English fallback.
 * Here because the same three lines already stood in four places (rail, flyout,
 * Start, and now "Recently edited"), and a section that is called one thing on one
 * screen and another thing on another is exactly the drift this file must prevent.
 */
export function studioSectionLabel(app: StudioLabelled | null | undefined, t: TranslateFn, locale?: string): string {
    if (!app) return '';
    if (typeof app.label === 'function') return app.label(t, locale);
    if (!app.labelKey) return app.labelFallback || app.id || '';
    return app.labelFallback ? t(app.labelKey, app.labelFallback) : t(app.labelKey);
}

/**
 * The section that manages a KIND, from the register — first hit wins.
 *
 * Two sections can carry the same `kind` (Runs and Solutions), and the first is the
 * section that the thing itself is. Here because two derivations of precisely this
 * walk had already appeared: the card (map/studioMap.js REGISTRY_BY_KIND) and the
 * attention list (attention/attentionLink.js SEGMENT_BY_KIND), both new on the same
 * day. Two copies of "which section belongs to this kind" are two answers to the
 * question where the "Show" button leads.
 *
 * Only the BUILT-IN sections: a runtime module carries no `kind` today, and
 * STUDIO_SECTIONS is the list that is the same on every build.
 */
const APP_BY_KIND = (() => {
    const out: Record<string, StudioSectionDescriptor> = {};
    for (const app of STUDIO_SECTIONS) {
        if (app?.kind && !out[app.kind]) out[app.kind] = app;
    }
    return out;
})();

/** The register record of a kind, or null. */
export function studioAppForKind(kind: string | null | undefined): StudioSectionDescriptor | null {
    return (kind && APP_BY_KIND[kind]) || null;
}
