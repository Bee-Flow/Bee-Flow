// Whose data an admin page is about, in the page header's home slot
// (scopeBarView decides which kind): a quiet chip in the HomeChip shape for one
// organisation, all organisations and the viewer's own account; the same chip
// on the warning tone with a server icon for the whole server, whose tooltip
// says that a change reaches every organisation; and, for a platform admin on a
// page that follows the organisation choice, a compact select to choose it.
// `data-kind` is the view's kind, `data-reach` what the page covers.

import type { ReactNode } from 'react';
import { Building2, Layers, Lock, Server } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { cx, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { Select } from '@/ui/fields';
import type { AdminOrgChoice } from './useAdminOrg';
import type { ScopeBarView } from './scopeBarView';

/** What the page covers. */
type Reach = 'server' | 'personal' | 'one-org' | 'all-orgs';

const ICON: Readonly<Record<Reach, LucideIcon>> = { server: Server, personal: Lock, 'one-org': Building2, 'all-orgs': Layers };

const CHIP = cx('inline-flex max-w-[280px] items-center gap-1.5 rounded-full border px-2.5 py-1', TEXT_XS);
const QUIET = 'border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]';
const SERVER = 'border-transparent bg-[var(--ui-warning-soft)] text-[var(--ui-text)]';

interface ChipProps {
    kind: ScopeBarView['kind'];
    reach: Reach;
    label: string;
    /** The sentence behind the chip: its tooltip, and read after the label. */
    hint?: string;
    fullName?: boolean;
}

function Chip({ kind, reach, label, hint, fullName }: ChipProps) {
    const Icon = ICON[reach];
    const style = fullName
        ? cx('inline-flex max-w-full items-center gap-2 text-[var(--ui-text-muted)]', TEXT_SM)
        : cx(CHIP, reach === 'server' ? SERVER : QUIET);
    return (
        <span className={style} title={hint} data-testid="admin-scope" data-kind={kind} data-reach={reach}>
            <Icon className={cx('size-3.5 shrink-0', reach === 'server' && 'text-[var(--ui-warning)]')} aria-hidden="true" data-icon={reach} />
            <span className={fullName ? 'min-w-0 [overflow-wrap:anywhere]' : 'truncate'}>{label}</span>
            {hint && <span className="sr-only">{`. ${hint}`}</span>}
        </span>
    );
}

/** "Organisation: {name}", or "Your organisation" when the name is not known. */
function orgLabel(t: TranslateFn, name: string | null): string {
    return name ? t('admin.scope_org_named', 'Organisation: {name}', { name }) : t('admin.scope_org', 'Your organisation');
}

function OrgPicker({ choice }: { choice: AdminOrgChoice }) {
    const { t } = useTranslation();
    const { orgId, orgName, organizations, setOrgId } = choice;
    return (
        <span className="inline-flex min-w-0 items-center" data-testid="admin-scope" data-kind="picker" data-reach={orgId ? 'one-org' : 'all-orgs'}>
            <Select
                aria-label={t('admin_org.access_panel_organisation', 'Organisation')}
                value={orgId ?? ''}
                onChange={(e) => setOrgId(e.target.value || null)}
                className="h-7! font-medium"
                wrapperClassName="w-56 max-w-full"
                data-testid="admin-org-picker"
            >
                <option value="">{t('admin.scope_all_orgs', 'All organisations')}</option>
                {organizations.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
            <span className="sr-only" aria-live="polite">
                {orgId
                    ? t('admin.scope_one_org_hint', 'Showing {name} only', { name: orgName ?? orgId })
                    : t('admin.scope_all_orgs_showing', 'Showing every organisation on this server')}
            </span>
        </span>
    );
}

export default function AdminScope({ view, choice, fullName }: { view: ScopeBarView; choice: AdminOrgChoice; fullName?: boolean }): ReactNode {
    const { t } = useTranslation();
    switch (view.kind) {
        case 'server':
            return <Chip kind="server" reach="server" label={t('admin.scope_instance', 'Whole server')} hint={t('admin.scope_instance_changes', 'Changes here apply to every organisation on this server')} />;
        case 'personal':
            return <Chip kind="personal" reach="personal" label={t('admin_shell.scope_personal', 'Only for you')} />;
        case 'picker':
            return <OrgPicker choice={choice} />;
        case 'all-orgs':
            return <Chip kind="all-orgs" reach="all-orgs" label={t('admin.scope_all_orgs', 'All organisations')} hint={t('admin.scope_all_orgs_showing', 'Showing every organisation on this server')} />;
        default:
            return (
                <Chip kind="org" reach="one-org" label={orgLabel(t, view.name)} fullName={fullName}
                    hint={view.note === 'compliance' ? t('admin.scope_compliance_home', 'Compliance shows your own organisation') : undefined} />
            );
    }
}
