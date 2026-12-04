import { ArrowLeft, FileJson, Pencil } from 'lucide-react';
import type React from 'react';
import type { TranslateFn } from '@/hooks/useTranslation';
import ScoreRing from '../../shared/ScoreRing';
import StatusPill from '../../shared/StatusPill';
import QuestionnaireImport from './QuestionnaireImport';
import type { CustomFramework } from '../CustomFrameworksPage.types';
import { Button, BUTTON_VARIANT_CLASSES } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

// The framework card and the open framework's header bar of CustomFrameworksPage.

/**
 * The kit's small secondary Button as classes, for what cannot be a <button>:
 * a download link, the label of a file input.
 */
export const SECONDARY_BUTTON = cx(
    'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[var(--ui-radius-md)] font-medium no-underline transition-colors',
    'h-[var(--ui-height-control-sm)] px-3 [&_svg]:size-4',
    BUTTON_VARIANT_CLASSES.secondary, TEXT_SM, FOCUS_RING,
);
interface FrameworkDetailHeaderProps {
    t: TranslateFn;
    selected: CustomFramework;
    exportUrl: string | null | undefined;
    exportsEnabled: boolean;
    importBusy: boolean;
    onImport: React.ComponentProps<typeof QuestionnaireImport>['onImport'];
    onBack: () => void;
    onEdit: () => void;
}

/** The open framework's bar: back, name, code and status, then import, the answer pack and Edit. */
export function FrameworkDetailHeader({ t, selected, exportUrl, exportsEnabled, importBusy, onImport, onBack, onEdit }: FrameworkDetailHeaderProps) {
    return (
        <div className="flex items-center gap-3 flex-wrap">
            <Button variant="secondary" size="sm" icon={ArrowLeft} onClick={onBack} data-testid="custom-back">
                {t('compliance.custom_back', 'All frameworks')}
            </Button>
            <h2 className="m-0 min-w-0 truncate text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]" title={selected.name} data-testid="custom-detail-name">{selected.name}</h2>
            <span className={cx('font-mono text-[var(--ui-text-subtle)]', TEXT_XS)}>{selected.code}</span>
            <StatusPill tone={selected.status === 'active' ? 'success' : 'neutral'} testId="custom-detail-status">
                {t(`compliance.custom_status_fw_${selected.status}`, selected.status === 'active' ? 'Active' : 'Draft')}
            </StatusPill>
            <div className="ml-auto flex items-center gap-2">
                <QuestionnaireImport onImport={onImport} busy={importBusy} />
                {exportUrl && exportsEnabled && (
                    <a className={SECONDARY_BUTTON} href={exportUrl} data-testid="custom-export">
                        <FileJson aria-hidden="true" />{t('compliance.custom_export', 'Answer pack (JSON)')}
                    </a>
                )}
                <Button variant="secondary" size="sm" icon={Pencil} onClick={onEdit} data-testid="custom-edit">
                    {t('common.edit', 'Edit')}
                </Button>
            </div>
        </div>
    );
}

/** One framework on the list: score, name, code and reference, item and expiring counts, status. */
export function FrameworkCard({ t, f, expiring, onOpen }: { t: TranslateFn; f: CustomFramework; expiring: number | null; onOpen: () => void }) {
    return (
                <button
                    type="button"
                    onClick={onOpen}
                    className={cx('rounded-[var(--ui-radius-lg)] bg-[var(--ui-bg-surface)] border border-[var(--ui-border)] p-4 flex items-center gap-3 text-left transition-colors hover:border-[var(--ui-border-strong)] hover:bg-[var(--ui-bg-subtle)]', TEXT_MD, FOCUS_RING)}
                    data-testid="custom-card"
                    data-framework={f.id}
                >
                    <ScoreRing score={f.score} size={36} label={f.name} testId="custom-card-score" />
                    <div className="min-w-0 flex flex-col gap-0.5">
                        <span className="font-semibold text-[var(--ui-text)] truncate" title={f.name}>{f.name}</span>
                        <span className={cx('font-mono text-[var(--ui-text-subtle)] truncate', TEXT_XS)}>{f.code}{f.reference ? ` · ${f.reference}` : ''}</span>
                        <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                            {typeof f.checks_count === 'number' && t('compliance.custom_card_items', '{n} items', { n: f.checks_count })}
                            {expiring !== null && expiring > 0 && (
                                <span data-testid="custom-card-expiring">{typeof f.checks_count === 'number' ? ' · ' : ''}{t('compliance.custom_card_expiring', '{n} expiring', { n: expiring })}</span>
                            )}
                        </span>
                    </div>
                    <StatusPill className="ml-auto" tone={f.status === 'active' ? 'success' : 'neutral'} testId="custom-card-status">
                        {t(`compliance.custom_status_fw_${f.status}`, f.status === 'active' ? 'Active' : 'Draft')}
                    </StatusPill>
                </button>
    );
}
