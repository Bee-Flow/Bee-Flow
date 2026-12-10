/**
 * The training record of an organisation (AI literacy, EU AI Act art. 4): per person, the courses they finished in
 * a period, plus the assigned courses they have not finished yet, as CSV or PDF.
 *
 * One row per person and course: name, e-mail address, organisation role, the organisation's groups they are in,
 * course, status, completion date, quiz score (when known), the certificate ids that course counts toward, and the
 * due date when the course was assigned. The certificate id is the certificate's catalogue id (`cert-foundations`),
 * never its serial number: the same rule as the admin overview (orgOverview.js).
 *
 * The record says what was completed in Bee Flow. It is evidence for the organisation's own assessment, and its
 * header says so; it never states that the organisation meets the AI Act.
 *
 * Pure row building (`trainingRecordRows`) is separate from the reads (`loadTrainingRecord`), so a test drives the
 * rows with plain data. The PDF render and the file for a request live in usecases/trainingRecordFile.mts.
 */

import { createRequire } from 'node:module';
import type { LearningAssignment } from '../stores/learningAssignmentStore.mts';
import {
    appliesTo, assignmentCourses, courseProgress, courseTitleKey,
    type AssignmentMember, type CourseRef, type CourseStatus, type ProgressMap, type VisibleByCourse,
} from './assignments.mts';

const nodeRequire = createRequire(import.meta.url);

export interface RecordMember extends AssignmentMember {
    orgRole: string | null;
}

export interface CertificateSnapshot {
    certificateId?: string;
    courses?: Array<{ courseId?: string }>;
}

export interface TrainingRecordRow {
    userId: string;
    name: string;
    email: string | null;
    role: string;
    groups: string;
    courseId: string;
    course: string;
    status: CourseStatus;
    completedOn: string | null;
    score: number | null;
    certificate: string;
    dueDate: string | null;
}

export interface RecordInputs {
    members: readonly RecordMember[];
    courses: readonly CourseRef[];
    assignments: readonly LearningAssignment[];
    groupNames: Record<string, string>;
    progressByUser: Record<string, ProgressMap | undefined>;
    visibleByUser: Record<string, VisibleByCourse>;
    certsByUser: Record<string, Record<string, CertificateSnapshot | null | undefined> | undefined>;
    /** YYYY-MM-DD, inclusive; null = no bound. */
    from: string | null;
    to: string | null;
    now: number;
}

function inRange(iso: string | null, from: string | null, to: string | null): boolean {
    if (!iso) return false;
    const day = iso.slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
}

/** The earliest due date among the member's assignments that include this course; '' when assigned without one. */
function assignedDue(member: AssignmentMember, courseId: string, assignments: readonly LearningAssignment[], courses: readonly CourseRef[]): string | null | undefined {
    let found: string | null | undefined;
    for (const a of assignments) {
        if (!appliesTo(a, member) || !assignmentCourses(a, courses).some((c) => c.id === courseId)) continue;
        if (found === undefined) found = a.dueDate;
        else if (a.dueDate && (!found || a.dueDate < found)) found = a.dueDate;
    }
    return found;
}

/** The rows of the record, sorted by person and then completion date. */
export function trainingRecordRows(input: RecordInputs): TrainingRecordRow[] {
    const rows: TrainingRecordRow[] = [];
    const sorted = [...input.members].sort((a, b) => a.displayName.localeCompare(b.displayName));
    for (const m of sorted) {
        const progress = input.progressByUser[m.id] || {};
        const visible = input.visibleByUser[m.id];
        const certs = Object.values(input.certsByUser[m.id] || {}).filter((c): c is CertificateSnapshot => !!c && !!c.certificateId);
        const groups = m.groups.map((g) => input.groupNames[g]).filter(Boolean).join('; ');
        const mine: TrainingRecordRow[] = [];
        for (const course of input.courses) {
            const due = assignedDue(m, course.id, input.assignments, input.courses);
            const assigned = due !== undefined;
            const cp = courseProgress(course, progress, visible, due ?? null, input.now);
            const doneInRange = cp.status === 'done' && inRange(cp.completedAt, input.from, input.to);
            const openAssigned = assigned && cp.status !== 'done' && cp.status !== 'unavailable';
            if (!doneInRange && !openAssigned) continue;
            mine.push({
                userId: m.id,
                name: m.displayName,
                email: m.email,
                role: m.orgRole || '',
                groups,
                courseId: course.id,
                course: course.title,
                status: cp.status,
                completedOn: cp.completedAt ? cp.completedAt.slice(0, 10) : null,
                score: cp.score,
                certificate: certs.filter((c) => (c.courses || []).some((x) => x?.courseId === course.id)).map((c) => String(c.certificateId)).join('; '),
                dueDate: due || null,
            });
        }
        mine.sort((a, b) => (a.completedOn || '9999').localeCompare(b.completedOn || '9999') || a.course.localeCompare(b.course));
        rows.push(...mine);
    }
    return rows;
}

// ── Reads ────────────────────────────────────────────────────────────────

type OrgLearning = {
    members: Array<RecordMember & { user?: unknown }>;
    courses: CourseRef[];
    groupNames: Record<string, string>;
    progressByUser: Record<string, ProgressMap>;
    visibleByUser: Record<string, Record<string, string[]>>;
    certsByUser: Record<string, Record<string, CertificateSnapshot>>;
};

/** The organisation's record for a period, read through the same loader as the admin overview. */
export async function loadTrainingRecord(orgId: string, { from = null, to = null }: { from?: string | null; to?: string | null } = {}): Promise<TrainingRecordRow[]> {
    const { loadOrgLearning } = nodeRequire('./orgOverview') as { loadOrgLearning: (orgId: string) => Promise<OrgLearning> };
    const { learningAssignmentStore } = nodeRequire('../stores/learningAssignmentStore.mts') as typeof import('../stores/learningAssignmentStore.mts');
    const [data, assignments] = await Promise.all([loadOrgLearning(orgId), learningAssignmentStore().listForOrg(orgId)]);
    return trainingRecordRows({ ...data, assignments, from, to, now: Date.now() });
}

// ── Words and files ──────────────────────────────────────────────────────

export const RECORD_COLUMNS = ['name', 'email', 'role', 'groups', 'course', 'status', 'completed', 'score', 'certificate', 'due'] as const;
export type RecordColumn = typeof RECORD_COLUMNS[number];

const COLUMN_FALLBACK: Record<RecordColumn, string> = {
    name: 'Name', email: 'Email', role: 'Role', groups: 'Groups', course: 'Course', status: 'Status',
    completed: 'Completed on', score: 'Quiz score (%)', certificate: 'Certificate id', due: 'Due date',
};
const STATUS_FALLBACK: Record<CourseStatus, string> = {
    not_started: 'Not started', in_progress: 'In progress', done: 'Done', overdue: 'Overdue', unavailable: 'Not available to this person',
};

export interface RecordWords {
    title: string;
    disclaimer: string;
    period: string;
    generated: string;
    organisation: string;
    empty: string;
    columns: Record<RecordColumn, string>;
    status: Record<CourseStatus, string>;
    /** Built-in course titles in this locale, by course id; an organisation's own course keeps its stored title. */
    courses: Record<string, string>;
}

type Translate = (locale: string, key: string, vars?: Record<string, unknown>) => Promise<string>;

/** Every sentence of the record in one locale (English when the locale has no value). */
export async function recordWords(
    locale: string,
    { orgName, from, to, now }: { orgName: string; from: string | null; to: string | null; now: number },
    translate: Translate = (nodeRequire('../i18n/translate') as { translate: Translate }).translate,
): Promise<RecordWords> {
    const t = (key: string, vars?: Record<string, unknown>) => translate(locale, `learn_admin.${key}`, vars);
    const columns = {} as Record<RecordColumn, string>;
    for (const c of RECORD_COLUMNS) columns[c] = await t(`record.col.${c}`);
    const status = {} as Record<CourseStatus, string>;
    for (const s of Object.keys(STATUS_FALLBACK) as CourseStatus[]) status[s] = await t(`status.${s}`);
    const courses: Record<string, string> = {};
    const { COURSES } = nodeRequire('./courseCatalog') as { COURSES: Array<{ id: string; title: string }> };
    for (const c of COURSES) {
        const key = courseTitleKey(c);
        if (!key) continue;
        const text = await translate(locale, key);
        courses[c.id] = text && text !== key ? text : c.title;
    }
    return {
        title: await t('record.title'),
        disclaimer: await t('record.disclaimer'),
        period: from || to
            ? await t('record.period', { from: from || '…', to: to || '…' })
            : await t('record.period_all'),
        generated: await t('record.generated', { date: new Date(now).toISOString().slice(0, 10) }),
        organisation: await t('record.organisation', { name: orgName }),
        empty: await t('record.empty'),
        columns,
        status,
        courses,
    };
}

/** English words without a catalogue, for a test or a fallback. */
export function englishWords(): RecordWords {
    return {
        title: 'Training record (AI literacy, EU AI Act art. 4)',
        disclaimer: '',
        period: '',
        generated: '',
        organisation: '',
        empty: 'No training in this period.',
        columns: { ...COLUMN_FALLBACK },
        status: { ...STATUS_FALLBACK },
        courses: {},
    };
}

function cells(r: TrainingRecordRow, words: RecordWords): Record<RecordColumn, string | number | null> {
    return {
        name: r.name, email: r.email, role: r.role, groups: r.groups, course: words.courses[r.courseId] || r.course,
        status: words.status[r.status] || r.status, completed: r.completedOn, score: r.score,
        certificate: r.certificate, due: r.dueDate,
    };
}

/** The record as a CSV file (BOM, CRLF, formula-shaped text pinned as text). */
export function recordCsv(rows: readonly TrainingRecordRow[], words: RecordWords): string {
    const { toCsv } = nodeRequire('../core/kb/queryLog/csvExport.mts') as { toCsv: (headers: string[], rows: Array<Record<string, string | number | null>>) => string };
    const headers = RECORD_COLUMNS.map((c) => words.columns[c]);
    return toCsv(headers, rows.map((r) => {
        const c = cells(r, words);
        return Object.fromEntries(RECORD_COLUMNS.map((k, i) => [headers[i], c[k]]));
    }));
}

function esc(value: unknown): string {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Self-contained HTML of the record (inline CSS, no outside fetches), for the PDF render. */
export function recordHtml(rows: readonly TrainingRecordRow[], words: RecordWords): string {
    const head = RECORD_COLUMNS.map((c) => `<th>${esc(words.columns[c])}</th>`).join('');
    const body = rows.length
        ? rows.map((r) => {
            const c = cells(r, words);
            return `<tr>${RECORD_COLUMNS.map((k) => `<td>${esc(c[k])}</td>`).join('')}</tr>`;
        }).join('\n')
        : `<tr><td colspan="${RECORD_COLUMNS.length}" class="empty">${esc(words.empty)}</td></tr>`;
    return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>${esc(words.title)}</title>
<style>
  body { font-family: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1A1A1A; margin: 0; font-size: 9.5pt; }
  h1 { font-size: 16pt; margin: 0 0 4pt; }
  .meta { color: #4B5563; margin: 0 0 2pt; }
  .note { color: #4B5563; margin: 8pt 0 12pt; padding: 6pt 8pt; border-left: 3px solid #D4A017; background: #FFFBEB; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-weight: 600; border-bottom: 1.5px solid #1A1A1A; padding: 4pt 4pt; }
  td { border-bottom: 0.5px solid #D1D5DB; padding: 3pt 4pt; vertical-align: top; word-break: break-word; }
  tr { page-break-inside: avoid; }
  .empty { color: #6B7280; text-align: center; padding: 16pt; }
</style></head>
<body>
  <h1>${esc(words.title)}</h1>
  <p class="meta">${esc(words.organisation)}</p>
  <p class="meta">${esc(words.period)}</p>
  <p class="meta">${esc(words.generated)}</p>
  <p class="note">${esc(words.disclaimer)}</p>
  <table><thead><tr>${head}</tr></thead><tbody>
${body}
  </tbody></table>
</body></html>`;
}
