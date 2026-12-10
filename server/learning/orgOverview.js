// @typecheck
// Org-wide Learning Center aggregation for the admin Academy panel.
//
// Members are the org's users (direct organizationId plus group-based
// membership — same filter the admin /users route applies); their progress and
// certificate blobs are read in TWO batched SQL round-trips via
// configStore.getConfigsByKeys regardless of org size, then reduced with the
// pure completion math. Serials and verify-token hashes never leave this
// module — the panel only sees certificate ids, levels and issue dates.

const configStore = require('../stores/configStore');
const userStore = require('../stores/userStore');
const { getUserPermissions } = require('../auth/permissions');
const { resolveCapabilitySet } = require('../core/entitlements/entitlements');
const { COURSES, buildVisibleByCourse } = require('./courseCatalog');
const { completedCourses, computeEarnedBadges, lessonDone } = require('./completion');
const { fallback } = require('../utils/bestEffort');
const { isPlatformOperator } = require('../auth/platformOperator');
const learningContentStore = require('../stores/learningContentStore');

const CACHE_TTL_MS = 60_000;
const cache = new Map(); // orgId → { value, ts }

/** @param {{ groups?: unknown }} u @returns {string[]} */
function groupIdsOf(u) {
    try {
        const raw = Array.isArray(u.groups) ? u.groups : JSON.parse(String(u.groups || '[]'));
        return Array.isArray(raw) ? raw.map(String) : [];
    } catch (err) { fallback('learning/orgOverview:groupIdsOf', err); return []; }
}

// The org's human members: direct organizationId match or membership of one of
// the org's groups. Excludes the system admin row and pending invites.
/**
 * @param {string | undefined} orgId
 */
async function orgMembers(orgId) {
    const [users, allGroups] = await Promise.all([
        userStore.getAllUsers(),
        userStore.getAllGroups(),
    ]);
    const orgGroups = (allGroups || []).filter((g) => g.organizationId === orgId);
    const orgGroupIds = new Set(orgGroups.map((g) => g.id));
    const members = (users || []).filter((u) => {
        if (!u || u.isSystem || isPlatformOperator(u)) return false;
        if (u.status === 'pending') return false;
        if (u.organizationId === orgId) return true;
        return groupIdsOf(u).some((gid) => orgGroupIds.has(gid));
    });
    return { members, orgGroups };
}

/** @param {import('./completion').ProgressMap | null | undefined} progress */
function lastActivity(progress) {
    /** @type {string | null} */
    let latest = null;
    for (const entry of Object.values(progress || {})) {
        const at = entry?.completedAt;
        if (at && (!latest || at > latest)) latest = at;
    }
    return latest;
}

/**
 * Everything the org-wide learning views read, in a fixed number of batched
 * reads: the members (with their org group ids), their progress and
 * certificate blobs, the lessons each can open, the built-in courses plus the
 * org's own published ones, and the org's group names.
 * @param {string | undefined} orgId
 */
async function loadOrgLearning(orgId) {
    const { members: users, orgGroups } = await orgMembers(orgId);
    const ids = users.map((u) => u.id);
    const orgGroupIds = new Set(orgGroups.map((g) => g.id));

    // Two batched reads: all progress blobs, all certificate blobs.
    const [progressByKey, certsByKey, orgPublished] = await Promise.all([
        configStore.getConfigsByKeys(ids.map((id) => `learning_progress_user_${id}`)),
        configStore.getConfigsByKeys(ids.map((id) => `learning_certificate_user_${id}`)),
        orgId ? learningContentStore.getPublishedCourses(orgId).catch((/** @type {unknown} */ err) => fallback('learning/orgOverview:orgCourses', err, [])) : Promise.resolve([]),
    ]);

    // Same visible-lesson semantics as the member-facing achievements endpoint:
    // the plan/feature set is org-level (resolved once); permissions are
    // per-member but Redis-cached, so this is cheap. Falls back to strict
    // all-lessons math per member when a lookup fails.
    /** @type {((id: string) => boolean) | null} */
    let hasFeature = null;
    try {
        const capSet = await resolveCapabilitySet({ orgId });
        if (capSet && !capSet.degraded) hasFeature = (id) => capSet.has(id);
    } catch (err) { fallback('learning/orgOverview:buildOrgOverview', err); /* strict fallback */ }
    /** @type {Record<string, Record<string, string[]>>} */
    const visibleByUser = {};
    await Promise.all(users.map(async (u) => {
        try {
            const perms = await getUserPermissions(u.id);
            if (Array.isArray(perms) && hasFeature) {
                visibleByUser[u.id] = buildVisibleByCourse(perms, hasFeature);
            }
        } catch (err) { fallback('learning/orgOverview:buildOrgOverview#2', err); /* strict fallback for this member */ }
    }));

    /** @type {Record<string, import('./completion').ProgressMap>} */
    const progressByUser = {};
    /** @type {Record<string, Record<string, any>>} */
    const certsByUser = {};
    for (const id of ids) {
        const progressRaw = progressByKey[`learning_progress_user_${id}`];
        progressByUser[id] = (progressRaw && typeof progressRaw === 'object') ? progressRaw : {};
        const certsRaw = certsByKey[`learning_certificate_user_${id}`];
        certsByUser[id] = (certsRaw && typeof certsRaw === 'object') ? certsRaw : {};
    }
    const members = users.map((u) => ({
        id: String(u.id),
        displayName: u.displayName || u.username || u.id,
        email: u.email || null,
        orgRole: u.orgRole || null,
        groups: groupIdsOf(u).filter((gid) => orgGroupIds.has(gid)),
        user: u,
    }));
    const courses = [
        ...COURSES.map((c) => ({ id: c.id, title: c.title, lessonIds: [...(c.lessonIds || [])], own: false })),
        ...(orgPublished || []).map((/** @type {{ course: { id: string, title: string, lessonIds?: string[] } }} */ { course }) => ({
            id: course.id, title: course.title, lessonIds: [...(course.lessonIds || [])], own: true,
        })),
    ];
    /** @type {Record<string, string>} */
    const groupNames = Object.fromEntries(orgGroups.map((g) => [String(g.id), String(g.name || g.id)]));
    return { members, progressByUser, certsByUser, visibleByUser, courses, groupNames };
}

/**
 * @param {string | undefined} orgId
 */
async function buildOrgOverview(orgId) {
    const data = await loadOrgLearning(orgId);
    const { members, progressByUser, certsByUser, visibleByUser } = data;
    const { teamAssignmentProgress } = require('./assignments.mts');
    const assignmentRows = orgId
        ? await require('../stores/learningAssignmentStore.mts').learningAssignmentStore().listForOrg(orgId)
            .catch((/** @type {unknown} */ err) => fallback('learning/orgOverview:assignments', err, []))
        : [];
    const team = teamAssignmentProgress({
        assignments: assignmentRows, members, courses: data.courses, groupNames: data.groupNames,
        progressByUser, visibleByUser, now: Date.now(),
    });

    const totals = { members: members.length, coursesCompleted: 0, badges: 0, certificatesIssued: 0, activeLast30d: 0 };
    const cutoff30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

    const rows = members.map((m) => {
        const u = m.user;
        const progress = progressByUser[m.id] || {};
        const certBlob = certsByUser[m.id] || {};

        const visible = visibleByUser[m.id];
        const coursesDone = completedCourses(progress, visible).map((c) => c.id);
        const badges = computeEarnedBadges(progress, visible).map((b) => b.badgeId);
        const lessonsDone = Object.keys(progress).filter((id) => lessonDone(progress, id)).length;
        const certificates = Object.values(certBlob)
            .filter((r) => r && r.certificateId)
            .map((r) => ({ certificateId: r.certificateId, level: r.level || null, issuedAt: r.issuedAt || null }));
        const last = lastActivity(progress);

        totals.coursesCompleted += coursesDone.length;
        totals.badges += badges.length;
        totals.certificatesIssued += certificates.length;
        if (last && last >= cutoff30d) totals.activeLast30d += 1;

        return {
            userId: m.id,
            displayName: m.displayName,
            email: u.email || null,
            avatar: u.avatar || null,
            avatarType: u.avatarType || null,
            lessonsDone,
            coursesDone,
            badges,
            certificates,
            lastActivity: last,
            groups: m.groups,
            assigned: team.byMember[m.id] || [],
        };
    });

    return {
        orgId,
        generatedAt: new Date().toISOString(),
        courses: COURSES.map((c) => ({ id: c.id, title: c.title, lessonCount: (c.lessonIds || []).length })),
        totals,
        members: rows,
        assignments: team.assignments,
        // Every course an assignment can name (built-in and the org's own), for its title.
        assignableCourses: data.courses.map((c) => ({ id: c.id, title: c.title, own: !!c.own })),
        groups: Object.entries(data.groupNames).map(([id, name]) => ({ id, name })),
    };
}

// 60s TTL cache — the panel polls/re-mounts freely and the underlying data
// changes at human learning speed. No invalidation needed at this staleness.
/**
 * @param {string | undefined} orgId
 */
async function getOrgOverview(orgId) {
    const hit = cache.get(orgId);
    if (hit && Date.now() - hit.ts < CACHE_TTL_MS) return hit.value;
    const value = await buildOrgOverview(orgId);
    cache.set(orgId, { value, ts: Date.now() });
    return value;
}

/**
 * Drop the cached overview of an org, so a change an admin just made (an
 * assignment) shows on the next read instead of a minute later.
 * @param {string | undefined} orgId
 */
function forgetOrgOverview(orgId) {
    cache.delete(orgId);
}

module.exports = { getOrgOverview, buildOrgOverview, loadOrgLearning, forgetOrgOverview, orgMembers };
