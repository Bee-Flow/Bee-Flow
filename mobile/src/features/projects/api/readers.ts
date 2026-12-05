/**
 * Contract readers for projects (stores/projectStore.js, projects/membership.js)
 * and the names of the people on them. A role the server did not list reads as the
 * narrowest one, `viewer`, never as a role the person does not hold.
 *
 * The Solution-side payloads (summary, graph, checks) are read in
 * ./solutionReaders.ts and the Blueprint ones in ./packageReaders.ts.
 */

import { field, pick, shapeListOf, shapeOf } from '@/core/api/contract';
import type { LibraryDocument, ProjectMeeting } from '@/features/projectLibrary';
import { withId } from '@/shared/lib/withId';

import { SECTIONS } from '../model/sections';
import type {
    ActivityPage,
    FiledItem,
    Principal,
    Project,
    ProjectDetail,
    ProjectMembers,
    ProjectResources,
    ProjectRole,
    ProjectShare,
    ProjectThread,
    SectionKey,
} from '../model/types';

export const PROJECT_ROLES: readonly ProjectRole[] = ['owner', 'editor', 'viewer'];

const projectSpec = {
    id: field.str(''),
    name: field.str('Untitled project'),
    description: field.strOrNull,
    customInstructions: field.strOrNull,
    knowledgeBaseIds: field.strArray,
    color: field.strOrNull,
    icon: field.strOrNull,
    ownerId: field.str(''),
    organizationId: field.strOrNull,
    extractMemories: field.optBool,
    editorsCanInvite: field.optBool,
    kind: field.oneOfOrNull(['workspace', 'solution'] as const),
    archivedAt: field.strOrNull,
    version: field.num(0),
    permission: field.optOneOf(PROJECT_ROLES),
    installedFromBlueprintId: field.strOrNull,
    installedVersion: field.numOrNull,
    createdAt: field.strOrNull,
    updatedAt: field.strOrNull,
};
export const readProjectRows: (raw: unknown) => Project[] = shapeListOf(projectSpec);

/** POST /api/projects and PUT /api/projects/:id answer the project itself. */
export const readProject: (raw: unknown) => Project = shapeOf(projectSpec);

const readShare: (raw: unknown) => ProjectShare = shapeOf({
    id: field.str(''),
    projectId: field.str(''),
    sharedWithType: field.str('user'),
    sharedWithId: field.str(''),
    permission: field.oneOf(PROJECT_ROLES, 'viewer'),
    createdAt: field.strOrNull,
});

export const readShares = field.list(readShare);

export const readProjectDetail: (raw: unknown) => ProjectDetail = shapeOf({
    ...projectSpec,
    shares: readShares,
    role: field.oneOf(PROJECT_ROLES, 'viewer'),
});

/**
 * `{ [id]: { name?, … } }` as `{ [id]: name }`: the name is the only field
 * read, so nothing else a row may carry (a picture, an address an older
 * server sent) ever reaches a screen. An entry without a name is left out.
 */
function readNames(raw: unknown): Record<string, string> {
    const out: Record<string, string> = {};
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
        const name = pick(entry, 'name');
        if (typeof name === 'string' && name.trim()) out[id] = name;
    }
    return out;
}

export const readProjectMembers: (raw: unknown) => ProjectMembers = shapeOf({
    ownerId: field.str(''),
    members: readShares,
    people: readNames,
    groups: readNames,
});

export const readThreadRows: (raw: unknown) => ProjectThread[] = shapeListOf({
    id: field.str(''),
    type: field.str('direct'),
    ownerId: field.str(''),
    projectId: field.str(''),
    title: field.strOrNull,
    updatedAt: field.strOrNull,
    createdAt: field.strOrNull,
});

/**
 * One filed item, whatever its kind. Every spelling of a label and an owner
 * the member listings use is kept; `description` is read too, because the
 * knowledge-base row shows it as its sub-line.
 */
export const readFiledItem: (raw: unknown) => FiledItem = shapeOf({
    id: field.str(''),
    name: field.optStr,
    title: field.optStr,
    prompt: field.optStr,
    description: field.optStr,
    userId: field.optStr,
    ownerId: field.optStr,
    ownerUserId: field.optStr,
    isActive: field.optBool,
    isDraft: field.optBool,
    isPublished: field.optBool,
    status: field.optStr,
});

const readDocument: (raw: unknown) => LibraryDocument = shapeOf({
    id: field.str(''),
    name: field.str(''),
    docType: field.str('document'),
    userId: field.strOrNull,
    updatedBy: field.strOrNull,
    updatedAt: field.strOrNull,
    createdAt: field.strOrNull,
});

const readMeeting: (raw: unknown) => ProjectMeeting = shapeOf({
    id: field.str(''),
    title: field.str(''),
    status: field.str('completed'),
    durationSeconds: field.num(0),
    actionItemCount: field.num(0),
    createdAt: field.strOrNull,
});

/** A team project's documents and meeting notes: cards only, never a body or a transcript. */
const listOrNullWithId = <R extends { id: string }>(read: (raw: unknown) => R) => (raw: unknown): R[] | null => {
    const rows = field.listOrNull(read)(raw);
    return rows ? withId(rows) : null;
};

const sectionReaders = Object.fromEntries(
    SECTIONS.map((s) => [s.key, field.listOrNull(readFiledItem)]),
) as Record<SectionKey, (raw: unknown) => FiledItem[] | null>;

/** Each section `null` when its store was unavailable — kept apart from `[]`. */
export const readProjectResources: (raw: unknown) => ProjectResources = shapeOf({
    role: field.oneOf(PROJECT_ROLES, 'viewer'),
    documents: listOrNullWithId(readDocument),
    meetings: listOrNullWithId(readMeeting),
    ...sectionReaders,
});

export const readActivityPage: (raw: unknown) => ActivityPage = shapeOf({
    items: field.list(
        shapeOf({
            id: field.str(''),
            actorId: field.strOrNull,
            action: field.str(''),
            targetType: field.strOrNull,
            targetId: field.strOrNull,
            details: field.record<Record<string, unknown>>({}),
            createdAt: field.strOrNull,
        }),
    ),
    hasMore: field.bool(false),
});

const readPrincipalRows = (type: Principal['type']) => (raw: unknown): Principal[] =>
    shapeListOf({ id: field.str(''), name: field.str(''), memberCount: field.numOrNull })(raw)
        .filter((row) => row.id && row.name)
        .map((row) => ({ type, id: row.id, name: row.name, memberCount: type === 'group' ? row.memberCount : null }));

/**
 * GET /api/projects/:id/principals: who the invite may reach, groups first as
 * on the web. Id, name and a group's head count only — never an address.
 */
export function readPrincipals(raw: unknown): Principal[] {
    return [...readPrincipalRows('group')(pick(raw, 'groups')), ...readPrincipalRows('user')(pick(raw, 'users'))];
}

/** A row a resource picker offers: an id and its words, nothing else. */
export const readCandidates: (raw: unknown) => { id: string; label: string | null }[] = (raw) =>
    shapeListOf({ id: field.str(''), name: field.optStr, title: field.optStr })(raw).map((row) => ({
        id: row.id,
        label: row.name || row.title || null,
    }));
