import { History, RotateCcw } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import type { LedgerVersion, MarketplaceHubVersion } from '@/api/queries/modules.types';
import { CHIP, CHIP_ERROR, CHIP_SUCCESS, CHIP_WARNING } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

export interface VersionRow {
    version: string;
    channel: string | null;
    changelog: string | null;
    yanked: boolean;
    ledger: LedgerVersion | null;
}

interface VersionHistoryProps {
    hubVersions?: MarketplaceHubVersion[] | null;
    ledgerVersions?: LedgerVersion[] | null;
    busy?: boolean;
    onRollback?: (version: string) => void;
    onActivateStaged?: (version: string) => void;
}

// Unified version list for the detail drawer: hub catalogue versions joined
// with the local install ledger. Pure join/gating helpers are exported for
// unit tests.

/**
 * Join hub versions with local ledger rows by version string. Hub order is
 * kept (newest first from the hub); ledger-only versions (e.g. sideloads or
 * versions the hub no longer lists) are appended.
 */
export function mergeVersionRows(hubVersions?: MarketplaceHubVersion[] | null, ledgerVersions?: LedgerVersion[] | null): VersionRow[] {
    const hub = (Array.isArray(hubVersions) ? hubVersions : []).filter((v: MarketplaceHubVersion) => v && v.version);
    const ledger = (Array.isArray(ledgerVersions) ? ledgerVersions : []).filter((v: LedgerVersion) => v && v.version);
    const ledgerByVersion = new Map<string, LedgerVersion>(ledger.map((l: LedgerVersion) => [l.version, l]));
    const seen = new Set<string>();
    const rows: VersionRow[] = [];
    for (const h of hub) {
        if (seen.has(h.version)) continue;
        seen.add(h.version);
        rows.push({
            version: h.version,
            channel: h.channel || null,
            changelog: h.changelog || null,
            yanked: !!h.yanked,
            ledger: ledgerByVersion.get(h.version) || null,
        });
    }
    for (const l of ledger) {
        if (seen.has(l.version)) continue;
        seen.add(l.version);
        rows.push({ version: l.version, channel: null, changelog: null, yanked: false, ledger: l });
    }
    return rows;
}

/** Rollback is only offered for retired versions whose package is still on disk. */
export function canRollback(row: VersionRow | null | undefined) {
    return !!(row && row.ledger && row.ledger.status === 'retired' && row.ledger.hasPackageFile);
}

// Ledger status → dict key (variable lookup; all values exist in the dict).
const STATUS_KEY: Record<string, string> = {
    active: 'modules.version_status_active',
    retired: 'modules.version_status_retired',
    staged: 'modules.version_status_staged',
    failed: 'modules.version_status_failed',
    incompatible: 'modules.version_status_incompatible',
    quarantined: 'modules.version_status_quarantined',
};

// Ledger status → chip (the theme's status pairs; retired and unknown are neutral).
const STATUS_CHIP: Record<string, string> = {
    active: CHIP_SUCCESS,
    staged: CHIP_WARNING,
    failed: CHIP_ERROR,
    incompatible: CHIP_ERROR,
    quarantined: CHIP_ERROR,
};

export default function VersionHistory({ hubVersions, ledgerVersions, busy = false, onRollback, onActivateStaged }: VersionHistoryProps) {
    const { t } = useTranslation();
    const rows = mergeVersionRows(hubVersions, ledgerVersions);

    if (rows.length === 0) {
        return <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('modules.no_versions')}</p>;
    }

    return (
        <ul className="m-0 list-none divide-y divide-[var(--ui-border)] p-0" data-testid="version-history">
            {rows.map((row: VersionRow) => {
                const status = row.ledger?.status || null;
                return (
                    <li key={row.version} className="py-2.5" data-testid={`version-row-${row.version}`}>
                        <div className="flex items-center gap-2 flex-wrap">
                            <History className="size-4 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                            <span className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>v{row.version}</span>
                            {row.channel && row.channel !== 'stable' && (
                                <span className={CHIP_WARNING}>
                                    {row.channel}
                                </span>
                            )}
                            {row.yanked && (
                                <span className={CHIP_ERROR}>
                                    {t('modules.yanked')}
                                </span>
                            )}
                            {status && (
                                <span className={STATUS_CHIP[status] || CHIP}>
                                    {t(STATUS_KEY[status] || 'modules.version_status_retired')}
                                </span>
                            )}
                            <div className="flex-1" />
                            {status === 'staged' && onActivateStaged && (
                                <Button variant="primary" size="sm" busy={busy} onClick={() => onActivateStaged(row.version)}>
                                    {t('modules.activate_staged')}
                                </Button>
                            )}
                            {canRollback(row) && onRollback && (
                                <Button variant="secondary" size="sm" icon={RotateCcw} busy={busy} onClick={() => onRollback(row.version)} data-testid={`rollback-${row.version}`}>
                                    {t('modules.rollback')}
                                </Button>
                            )}
                        </div>
                        {row.changelog && (
                            <p className={cx('m-0 ml-6 mt-1 whitespace-pre-wrap text-[var(--ui-text-muted)]', TEXT_SM)}>
                                {row.changelog}
                            </p>
                        )}
                        {row.ledger?.error && (
                            <p className={cx('m-0 ml-6 mt-1 text-[var(--ui-danger)]', TEXT_SM)}>{row.ledger.error}</p>
                        )}
                    </li>
                );
            })}
        </ul>
    );
}
