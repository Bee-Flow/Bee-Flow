import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { useTeamsOrgOverview } from '@/api/queries/teamsSetup';
import { CHIP_SUCCESS } from '@/components/shared/adminUi';
import { Select } from '@/ui/fields';
import DiagnosticsChecklist from './DiagnosticsChecklist';
import { failureText, purposeText, skipText } from './checkText';
import type { TeamsMemberRow, TeamsOrgOverview } from './types';

const WINDOWS = [7, 14, 30] as const;

const TH = 'px-3 py-2 text-left text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)] font-medium text-[var(--ui-text-subtle)]';
const TD = 'px-3 py-2.5 align-top text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] text-[var(--ui-text)]';
const BADGE = 'inline-block rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] px-1.5 py-0.5 text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)] font-medium text-[var(--ui-text-muted)]';

function connectionText(t: TranslateFn, state: TeamsMemberRow['microsoft']): string {
    switch (state) {
        case 'active': return t('teams_setup.members.connection_active');
        case 'needs_reauth': return t('teams_setup.members.connection_needs_reauth');
        case 'revoked': return t('teams_setup.members.connection_revoked');
        default: return t('teams_setup.members.connection_none');
    }
}

const CONNECTION_INK: Record<TeamsMemberRow['microsoft'], string> = {
    active: 'text-[var(--ui-success)]',
    needs_reauth: 'text-[var(--ui-warning)]',
    revoked: 'text-[var(--ui-danger)]',
    none: 'text-[var(--ui-text-muted)]',
};

/** Bee Flow can reach this member's meetings: an own connection with the Teams permissions, or organisation-wide import. */
function reachable(row: TeamsMemberRow): boolean {
    return row.meetingNotesAccess && (row.teamsReady || row.appImportCovered);
}

/**
 * Whether Bee Flow makes Teams meeting notes for this member by itself now: Meeting Notes
 * access, a way to reach their meetings, and automatic import switched on for the
 * organisation. Reachable alone imports nothing, so it is not "Ready".
 */
function isReady(row: TeamsMemberRow, orgAutoImport: boolean | null): boolean {
    return reachable(row) && orgAutoImport === true;
}

/** The first thing that stands between this member and their notes, in the order to fix it. */
function notReadyText(t: TranslateFn, row: TeamsMemberRow): string {
    if (!row.meetingNotesAccess) return t('teams_setup.members.ready_needs_access');
    if (reachable(row)) return t('teams_setup.members.ready_auto_import_off');
    switch (row.microsoft) {
        case 'none': return t('teams_setup.members.ready_not_connected');
        case 'needs_reauth': return t('teams_setup.members.ready_expired');
        case 'revoked': return t('teams_setup.members.ready_revoked');
        default: return t('teams_setup.members.ready_missing_permissions');
    }
}

function ReadyCell({ row, orgAutoImport }: { row: TeamsMemberRow; orgAutoImport: boolean | null }) {
    const { t } = useTranslation();
    if (isReady(row, orgAutoImport)) return <span className={CHIP_SUCCESS}>{t('teams_setup.members.ready_yes')}</span>;
    return <span className="text-[var(--ui-warning)]">{notReadyText(t, row)}</span>;
}

/**
 * The automatic-import cell for a member without a recorded skip. The poller only looks at a
 * member whose automatic import is on, and a skip is only recorded when it looked, so "runs"
 * needs more than a usable connection or coverage: the organisation must have switched
 * automatic import on for everyone. With the org value left to members (null) the row carries
 * no per-member value, so the cell says it depends on the member rather than guessing.
 */
function AutoImportCell({ row, orgAutoImport }: { row: TeamsMemberRow; orgAutoImport: boolean | null }) {
    const { t } = useTranslation();
    // Organisation-wide import gives a covered member without their own connection the access.
    if (!row.teamsReady && !row.appImportCovered) return null;
    if (orgAutoImport === true) return <span className="text-[var(--ui-success)]">{t('teams_setup.members.runs')}</span>;
    if (orgAutoImport === false) return <span className="text-[var(--ui-text-muted)]">{t('teams_setup.members.auto_import_off')}</span>;
    return <span className="text-[var(--ui-text-muted)]">{t('teams_setup.members.auto_import_member_decides')}</span>;
}

/**
 * The member's own Microsoft 365 connection. Organisation-wide import reaches a covered member's
 * meetings without it, so for them anything but a working connection is "not needed", not a warning.
 */
function ConnectionCell({ row }: { row: TeamsMemberRow }) {
    const { t } = useTranslation();
    if (row.appImportCovered && row.microsoft !== 'active') {
        return <td className={`${TD} text-[var(--ui-text-muted)]`}>{t('teams_setup.members.connection_not_needed')}</td>;
    }
    return <td className={`${TD} ${CONNECTION_INK[row.microsoft] ?? CONNECTION_INK.none}`}>{connectionText(t, row.microsoft)}</td>;
}

/**
 * The permissions the member's own connection lacks, in words: required ones (notes cannot be
 * made) in warning ink, optional ones muted as what the member goes without. The Graph names are
 * in the tooltip. A covered member does not need them.
 */
function PermissionsCell({ row }: { row: TeamsMemberRow }) {
    const { t } = useTranslation();
    if (row.microsoft === 'none') return <td className={TD} />;
    if (row.missingPermissions.length === 0) return <td className={TD}><span className="text-[var(--ui-text-muted)]">{t('teams_setup.members.none')}</span></td>;
    if (row.appImportCovered) return <td className={TD}><span className="text-[var(--ui-text-muted)]">{t('teams_setup.members.not_needed')}</span></td>;
    const purposes = row.missingPurposes;
    if (!purposes) return <td className={TD}><span className="font-mono text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)] text-[var(--ui-warning)]">{row.missingPermissions.join(', ')}</span></td>;
    const required = purposes.filter((p) => p.required).map((p) => purposeText(t, p.purpose));
    const optional = purposes.filter((p) => !p.required).map((p) => purposeText(t, p.purpose));
    return (
        <td className={TD} title={row.missingPermissions.join(', ')}>
            {required.length > 0 && <span className="block text-[var(--ui-warning)]">{required.join(', ')}</span>}
            {optional.length > 0 && <span className="block text-[var(--ui-text-muted)]">{t('teams_setup.members.without_purposes', { purposes: optional.join(', ') })}</span>}
        </td>
    );
}

/** What stands between members and their notes, one line per problem that has a fix. */
function ProblemLines({ totals }: { totals: TeamsOrgOverview['totals'] }) {
    const { t } = useTranslation();
    const lines: string[] = [];
    if (totals.needsReauth > 0) lines.push(t('teams_setup.members.problem_expired', { count: totals.needsReauth }));
    if (totals.missingPermissions > 0) lines.push(t('teams_setup.members.problem_permissions', { count: totals.missingPermissions }));
    if (totals.skipped > 0 || totals.failedImports > 0) lines.push(t('teams_setup.members.problem_imports', { skipped: totals.skipped, failed: totals.failedImports }));
    if (lines.length === 0) return null;
    return (
        <ul className="flex flex-col gap-0.5 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]" data-testid="teams-members-totals">
            {lines.map((line) => <li key={line}>{line}</li>)}
        </ul>
    );
}

function MemberRow({ row, orgAutoImport }: { row: TeamsMemberRow; orgAutoImport: boolean | null }) {
    const { t } = useTranslation();
    return (
        <tr data-user-id={row.userId}>
            <td className={TD}>
                <span className="font-medium">{row.displayName || row.username || row.userId}</span>
                <span className="mt-0.5 flex flex-wrap gap-1">
                    {!row.meetingNotesAccess && <span className={BADGE}>{t('teams_setup.members.no_access')}</span>}
                    {!row.verifiedMicrosoftIdentity && <span className={BADGE}>{t('teams_setup.members.no_identity')}</span>}
                    {row.appImportCovered && <span className={CHIP_SUCCESS}>{t('teams_setup.members.app_import_covered')}</span>}
                </span>
            </td>
            <td className={TD} data-cell="ready"><ReadyCell row={row} orgAutoImport={orgAutoImport} /></td>
            <ConnectionCell row={row} />
            <PermissionsCell row={row} />
            <td className={TD}>
                {row.autoImportSkip
                    ? <span className="text-[var(--ui-warning)]">{skipText(t, row.autoImportSkip.reason, row.autoImportSkip.missingPermissions)}</span>
                    : <AutoImportCell row={row} orgAutoImport={orgAutoImport} />}
            </td>
            <td className={TD}>
                {row.failures.length === 0
                    ? <span className="text-[var(--ui-text-muted)]">{t('teams_setup.members.none')}</span>
                    : (
                        <ul className="flex flex-col gap-0.5">
                            {row.failures.map((f) => <li key={f.code}>{failureText(t, f.code)} ({f.count})</li>)}
                        </ul>
                    )}
            </td>
        </tr>
    );
}

/**
 * For the organisation admin: per member whether they can get notes now and, if not, what
 * is missing first; then whether Microsoft 365 is connected, which Teams
 * permissions are missing, whether automatic import runs or was skipped and why, and the
 * failed imports in the chosen window (GET /api/teams-setup/org/overview). Built from what
 * Bee Flow stored; nothing is asked of Microsoft and no meeting is shown. The org checks
 * (consent link, recorded admin consent) come with it.
 */
export default function TeamsMembersOverview() {
    const { t } = useTranslation();
    const [days, setDays] = useState<number>(7);
    const overview = useTeamsOrgOverview(days);
    const data = overview.data;

    return (
        <section className="flex flex-col gap-3" aria-labelledby="teams-members-title" data-testid="teams-members-overview">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h4 id="teams-members-title" className="text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-semibold text-[var(--ui-text)]">{t('teams_setup.members.ready_title')}</h4>
                    <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('teams_setup.members.ready_intro')}</p>
                </div>
                <Select
                    value={days} onChange={(e) => setDays(Number(e.target.value))}
                    aria-label={t('teams_setup.members.col_failures')}
                >
                    {WINDOWS.map((d) => <option key={d} value={d}>{t('teams_setup.members.window', { days: d })}</option>)}
                </Select>
            </div>

            {overview.isLoading && (
                <div className="flex items-center gap-2 rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-subtle)] px-4 py-3">
                    <Loader2 className="size-4 animate-spin text-[var(--ui-text-muted)]" aria-hidden="true" />
                    <span className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('common.loading', 'Loading…')}</span>
                </div>
            )}
            {overview.isError && (
                <p role="alert" className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-danger-soft)] px-4 py-3 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] text-[var(--ui-text)]">
                    {t('teams_setup.members.load_failed')}
                </p>
            )}

            {data && (
                <>
                    {data.checks.length > 0 && <DiagnosticsChecklist checks={data.checks} />}
                    {data.checks.length > 0 && <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('teams_setup.members.org_vs_members_hint')}</p>}
                    {!data.truncated && data.members.length > 0 && (
                        <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] font-medium text-[var(--ui-text)]" data-testid="teams-members-ready">
                            {t('teams_setup.members.ready_summary', { ready: data.members.filter((row) => isReady(row, data.settings?.autoImport ?? null)).length, members: data.members.length })}
                        </p>
                    )}
                    <ProblemLines totals={data.totals} />
                    {data.truncated && (
                        <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-warning)]">{t('teams_setup.members.truncated', { count: data.members.length })}</p>
                    )}
                    {data.members.length === 0 ? (
                        <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('teams_setup.members.empty')}</p>
                    ) : (
                        <div className="overflow-x-auto rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)]">
                            <table className="w-full min-w-[760px] divide-y divide-[var(--ui-border)]">
                                <thead>
                                    <tr>
                                        <th scope="col" className={TH}>{t('teams_setup.members.col_member')}</th>
                                        <th scope="col" className={TH}>{t('teams_setup.members.col_ready')}</th>
                                        <th scope="col" className={TH}>{t('teams_setup.members.col_connection')}</th>
                                        <th scope="col" className={TH}>{t('teams_setup.members.col_permissions')}</th>
                                        <th scope="col" className={TH}>{t('teams_setup.members.col_auto_import')}</th>
                                        <th scope="col" className={TH}>{t('teams_setup.members.col_failures')}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-[var(--ui-border)]">
                                    {data.members.map((row) => <MemberRow key={row.userId} row={row} orgAutoImport={data.settings?.autoImport ?? null} />)}
                                </tbody>
                            </table>
                        </div>
                    )}
                </>
            )}
        </section>
    );
}
