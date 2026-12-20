import { useState } from 'react';
import { ArrowLeft, ChevronRight, ExternalLink, UsersRound } from 'lucide-react';
import { useDependencyOwners, useOwnerDependencies, type Dependency, type Holder } from '@/api/queries/automation/ownership';
import type { AppUserLike } from '@/components/projects/workspace/types';
import Modal from '@/components/shared/Modal';
import { useTranslation } from '@/hooks/useTranslation';
import { SearchField } from '@/ui/fields';
import useDebouncedValue from '@/hooks/useDebouncedValue';
import { hrefOf, stageSettingsTarget } from '@/utils/managedPart';

export type OwnershipViewer = Pick<AppUserLike, 'isAdmin' | 'orgRole' | 'permissions'>;
type Stage = Extract<Dependency, { kind: 'stage' }>;

const BUTTON = 'inline-flex items-center gap-1.5 rounded-lg py-2 px-2.5 text-sm font-medium hover:bg-[var(--bg-tertiary)] disabled:opacity-50';
const ROW = 'flex w-full items-center gap-3 px-3 py-3 rounded-lg text-left hover:bg-[var(--bg-tertiary)]';

function stageLink(row: Stage) {
    return stageSettingsTarget({
        solutionId: row.solutionId, solutionName: row.title, stage: row.stage, releaseSeq: null, devRef: null,
    });
}

function StageRoles({ row }: { row: Stage }) {
    const { t } = useTranslation();
    return (
        <span>
            {row.ownsStage && t('automation_handover.owns_stage', 'Owns the stage')}
            {row.ownsStage && row.runsAs && ' · '}
            {row.runsAs && t('automation_handover.runs_stage', 'Runs under this account')}
        </span>
    );
}

function Item({ row }: { row: Dependency }) {
    const { t } = useTranslation();
    const isStep = row.kind === 'block';
    const target = row.kind === 'stage' ? stageLink(row)
        : `studio/automations/${isStep ? 'steps/' : ''}${encodeURIComponent(row.id)}?view=settings`;
    const name = row.kind === 'stage' ? `${row.title || row.solutionId} · ${row.stage.toUpperCase()}` : row.title || row.id;
    const type = isStep ? t('automation_handover.block', 'Reusable Step') : t('automation_handover.automation', 'Automation');
    return (
        <li>
            <a className={ROW} href={hrefOf(target)} target="_blank" rel="noopener noreferrer">
                <span className="flex-1 min-w-0">
                    <span className="block font-medium break-words">{name}</span>
                    <span className="text-xs text-[var(--text-secondary)]">
                        {row.kind === 'stage' ? <StageRoles row={row} /> : type}
                    </span>
                </span>
                {!isStep && <span className="text-xs text-[var(--text-secondary)]">
                    {row.enabled ? t('automation_handover.active', 'Active') : t('automation_handover.inactive', 'Inactive')}
                </span>}
                <ExternalLink size={16} aria-hidden />
                <span className="sr-only">{t('automation_handover.open_tab', 'Open settings in a new tab')}</span>
            </a>
        </li>
    );
}

function Pager({ page, more, onPage }: { page: number; more: boolean; onPage: (page: number) => void }) {
    const { t } = useTranslation();
    if (!page && !more) return null;
    return (
        <div className="flex justify-between items-center pt-2">
            <button type="button" className={BUTTON} disabled={!page} onClick={() => onPage(page - 1)}>
                {t('automation_handover.previous', 'Previous')}
            </button>
            <span>{t('automation_handover.page', 'Page {number}', { number: page + 1 })}</span>
            <button type="button" className={BUTTON} disabled={!more} onClick={() => onPage(page + 1)}>
                {t('automation_handover.next', 'Next')}
            </button>
        </div>
    );
}

function Feedback({ failed, retry }: { failed: boolean; retry: () => void }) {
    const { t } = useTranslation();
    if (!failed) return <p role="status">{t('automation_handover.loading', 'Loading ownership details…')}</p>;
    return (
        <div role="alert">
            {t('automation_handover.load_failed', 'Could not load ownership details. Check your organisation permissions and try again.')}
            <button type="button" className={BUTTON} onClick={retry}>{t('automation_handover.retry', 'Try again')}</button>
        </div>
    );
}

function Details({ holder, back }: { holder: Holder; back: () => void }) {
    const { t } = useTranslation();
    const [page, setPage] = useState(0);
    const query = useOwnerDependencies(holder.id, page);
    return (
        <>
            <button type="button" onClick={back} className={BUTTON}>
                <ArrowLeft size={16} aria-hidden />{t('automation_handover.back', 'All owners')}
            </button>
            <h3 className="text-base font-semibold break-words">{holder.name}</h3>
            <p className="text-[var(--text-secondary)]">
                {t('automation_handover.details', 'Use Sharing to transfer an automation to an editor. Change stage ownership and run accounts in the Solution settings.')}
            </p>
            {query.isSuccess ? (
                <>
                    {!query.data.rows.length && <p role="status">{t('automation_handover.cleared', 'No dependencies remain on this page.')}</p>}
                    <ul className="divide-y divide-[var(--border-default)]">
                        {query.data.rows.map(row => <Item key={row.kind + row.id} row={row} />)}
                    </ul>
                    <Pager page={page} more={query.data.more} onPage={setPage} />
                </>
            ) : <Feedback failed={query.isError} retry={() => void query.refetch()} />}
        </>
    );
}

function Directory({ select }: { select: (holder: Holder) => void }) {
    const { t } = useTranslation();
    const [q, setQ] = useState('');
    const [page, setPage] = useState(0);
    const search = useDebouncedValue(q.trim(), 250);
    const query = useDependencyOwners(search, page);
    return (
        <>
            <p className="text-[var(--text-secondary)]">
                {t('automation_handover.choose_owner', 'Select a colleague to see which automations, reusable Steps and Solution stages depend on them. Disabled accounts are included.')}
            </p>
            <SearchField value={q} maxLength={120} onChange={value => { setQ(value); setPage(0); }}
                label={t('automation_handover.search', 'Search by name')} />
            {query.isSuccess && search === q.trim() ? (
                <>
                    {!query.data.rows.length && <p role="status">{t('automation_handover.no_names', 'No matching owners found.')}</p>}
                    <ul className="divide-y divide-[var(--border-default)]">
                        {query.data.rows.map(holder => (
                            <li key={holder.id}>
                                <button type="button" className={ROW} onClick={() => select(holder)}>
                                    <span className="flex-1 break-words min-w-0">{holder.name}</span>
                                    {!holder.active && <span className="text-xs font-medium">{t('automation_handover.disabled', 'Disabled')}</span>}
                                    <ChevronRight size={16} aria-hidden />
                                </button>
                            </li>
                        ))}
                    </ul>
                    <Pager page={page} more={query.data.more} onPage={setPage} />
                </>
            ) : <Feedback failed={query.isError} retry={() => void query.refetch()} />}
        </>
    );
}

// Like Approvals, the session hint only controls visibility of the entry.
// The server checks current admin membership and manage_automations on every read.
export default function OwnershipReview({ viewer }: { viewer?: OwnershipViewer | null }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [holder, select] = useState<Holder | null>(null);
    if (!viewer || !(viewer.isAdmin || viewer.orgRole === 'admin' || viewer.orgRole === 'org_admin'
        || viewer.permissions?.includes('org_admin'))) return null;
    const title = t('automation_handover.title', 'Review ownership');
    return (
        <>
            <button type="button" className={`${BUTTON} text-[var(--text-secondary)]`} title={title}
                aria-label={title} aria-haspopup="dialog" onClick={() => setOpen(true)}>
                <UsersRound size={17} aria-hidden />
                <span className="hidden @[82rem]/library:inline">{t('automation_handover.menu', 'Ownership')}</span>
            </button>
            {open && (
                <Modal open onClose={() => { setOpen(false); select(null); }} title={title} size="lg">
                    <div className="space-y-3 text-sm text-[var(--text-primary)]">
                        {holder ? <Details holder={holder} back={() => select(null)} /> : <Directory select={select} />}
                    </div>
                </Modal>
            )}
        </>
    );
}
