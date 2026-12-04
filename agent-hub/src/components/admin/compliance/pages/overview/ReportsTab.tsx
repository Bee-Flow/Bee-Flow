import { FileDown, FileArchive, ShieldCheck, Scale } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { BUTTON_VARIANT_CLASSES } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';

/** A download link in the shape of the kit's small secondary Button (the kit has no link button). */
const DOWNLOAD_LINK = cx(
    'inline-flex h-[var(--ui-height-control-sm)] shrink-0 items-center gap-2 whitespace-nowrap rounded-[var(--ui-radius-md)] px-3 font-medium transition-colors [text-decoration:none]!',
    TEXT_SM, FOCUS_RING, BUTTON_VARIANT_CLASSES.secondary,
);

interface ReportItem {
    id: string;
    path: string;
    kind: string;
    labelKey: string;
    labelEn: string;
    descKey: string;
    descEn: string;
}

interface ReportGroup {
    id: string;
    icon: LucideIcon;
    titleKey: string;
    titleEn: string;
    iso?: boolean;
    items: readonly Readonly<ReportItem>[];
}

interface ReportsTabProps {
    api?: string;
    dl?: (url: string) => string | null | undefined;
    exportsEnabled?: boolean;
    isoEnabled?: boolean | null;
    className?: string;
    testId?: string;
}

/**
 * ReportsTab — Overview › Reports (C6). One place for every PDF/ZIP the hub
 * can hand an auditor; it replaces `IsoOverviewPage`'s five export links plus
 * the old header `report.pdf` and the ROPA page's `ropa.pdf`.
 *
 * Every href goes through `dl(url)` (the public-demo seam: it returns null
 * when downloads are off). When `exportsEnabled` is false the tab renders one
 * sentence and no links at all — a dead download button is worse than none.
 *
 *   api             API base ('/api/compliance')
 *   dl(url)         → url | null
 *   exportsEnabled  licence/demo gate
 *   isoEnabled      true | false | null (null = framework list not loaded →
 *                   the ISO group is shown, because hiding a working export on
 *                   an unknown state is the worse mistake)
 */
const REPORT_GROUPS: readonly Readonly<ReportGroup>[] = Object.freeze([
    Object.freeze({
        id: 'compliance',
        icon: Scale,
        titleKey: 'compliance.ovw_reports_group_core', titleEn: 'Compliance',
        items: Object.freeze([
            Object.freeze({
                id: 'report', path: '/report.pdf', kind: 'pdf',
                labelKey: 'compliance.ovw_dl_report', labelEn: 'Compliance report (PDF)',
                descKey: 'compliance.ovw_dl_report_desc', descEn: 'Scores, the verification split and every check with its latest result and evidence hash.',
            }),
            Object.freeze({
                id: 'ropa', path: '/ropa.pdf', kind: 'pdf',
                labelKey: 'compliance.ovw_dl_ropa', labelEn: 'Records of processing (PDF)',
                descKey: 'compliance.ovw_dl_ropa_desc', descEn: 'Art. 30 register: activities, processors and transfer safeguards.',
            }),
        ]),
    }),
    Object.freeze({
        id: 'iso',
        icon: ShieldCheck,
        titleKey: 'compliance.ovw_reports_group_iso', titleEn: 'ISO 27001 — Stage 1 pack',
        iso: true,
        items: Object.freeze([
            Object.freeze({
                id: 'soa', path: '/iso/soa.pdf', kind: 'pdf',
                labelKey: 'compliance.ovw_dl_soa', labelEn: 'Statement of Applicability (PDF)',
                descKey: 'compliance.ovw_dl_soa_desc', descEn: 'All 93 Annex A controls with their decision and justification.',
            }),
            Object.freeze({
                id: 'clauses', path: '/iso/clause-conformity.pdf', kind: 'pdf',
                labelKey: 'compliance.ovw_dl_clauses', labelEn: 'Clause conformity (PDF)',
                descKey: 'compliance.ovw_dl_clauses_desc', descEn: 'Clauses 4–10 with the records that evidence each one.',
            }),
            Object.freeze({
                id: 'risks', path: '/iso/risks.pdf', kind: 'pdf',
                labelKey: 'compliance.ovw_dl_risks', labelEn: 'Risk register (PDF)',
                descKey: 'compliance.ovw_dl_risks_desc', descEn: 'Risks, scores and treatment plans.',
            }),
            Object.freeze({
                id: 'policies', path: '/iso/policy-pack.pdf', kind: 'pdf',
                labelKey: 'compliance.ovw_dl_policies', labelEn: 'Policy pack (PDF)',
                descKey: 'compliance.ovw_dl_policies_desc', descEn: 'Every published ISMS document in one file.',
            }),
            Object.freeze({
                id: 'bundle', path: '/iso/evidence-bundle.zip', kind: 'zip',
                labelKey: 'compliance.ovw_dl_bundle', labelEn: 'Evidence bundle (ZIP)',
                descKey: 'compliance.ovw_dl_bundle_desc', descEn: 'The pack above plus the hashed evidence rows behind it.',
            }),
        ]),
    }),
]);

export default function ReportsTab({ api = '/api/compliance', dl, exportsEnabled = true, isoEnabled = null, className = '', testId = 'ovw-reports' }: ReportsTabProps) {
    const { t } = useTranslation();

    if (!exportsEnabled) {
        return (
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD, className)} data-testid={`${testId}-disabled`}>
                {t('compliance.ovw_reports_disabled', 'Downloads are switched off in this workspace.')}
            </p>
        );
    }

    const groups = REPORT_GROUPS.filter((g: ReportGroup) => !g.iso || isoEnabled !== false);

    return (
        <div className={cx('flex flex-col gap-4', className)} data-testid={testId}>
            {groups.map((group: ReportGroup) => {
                const Icon = group.icon;
                const links = group.items
                    .map((item: ReportItem) => ({ item, href: typeof dl === 'function' ? dl(`${api}${item.path}`) : `${api}${item.path}` }))
                    .filter((l: { item: ReportItem; href: string | null | undefined }): l is { item: ReportItem; href: string } => !!l.href);
                if (!links.length) return null;
                return (
                    <section
                        key={group.id}
                        className="flex flex-col rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4"
                        data-testid={`${testId}-group-${group.id}`}
                        aria-label={t(group.titleKey, group.titleEn)}
                    >
                        <header className="flex items-center gap-2">
                            <Icon className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden />
                            <h3 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t(group.titleKey, group.titleEn)}</h3>
                        </header>
                        <ul className="m-0 mt-2 list-none p-0">
                            {links.map(({ item, href }) => (
                                <li
                                    key={item.id}
                                    className="flex flex-wrap items-center gap-3 border-t border-[var(--ui-border)] py-3 first:border-t-0"
                                    data-testid={`${testId}-row`}
                                    data-report={item.id}
                                >
                                    <div className="min-w-0 flex-1">
                                        <div className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>{t(item.labelKey, item.labelEn)}</div>
                                        <div className={cx('mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{t(item.descKey, item.descEn)}</div>
                                    </div>
                                    <a
                                        href={href}
                                        download
                                        className={DOWNLOAD_LINK}
                                        data-testid={`${testId}-dl-${item.id}`}
                                    >
                                        {item.kind === 'zip'
                                            ? <FileArchive className="size-4" aria-hidden />
                                            : <FileDown className="size-4" aria-hidden />}
                                        {t('compliance.ovw_download', 'Download')}
                                    </a>
                                </li>
                            ))}
                        </ul>
                    </section>
                );
            })}
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid={`${testId}-note`}>
                {t('compliance.ovw_reports_note', 'PDF and JSON only — a CSV of personal data is not an export this product offers.')}
            </p>
        </div>
    );
}
