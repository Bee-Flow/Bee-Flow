// Spend → Other services: the AI services billed outside the model table
// (document intelligence, content safety, PII detection, embeddings), which
// only exist on Azure deployments.

import { Binary, FileText, ScanEye, Server, ShieldCheck, type LucideIcon } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { fInt, fMoney } from '../adoption/format';
import { fNum } from '../format';
import type { AzureServiceType, AzureTypeRow } from '../OverviewTab.types';
import type { SpendViewProps } from './spend.types';
import { cx, TEXT_MD, TEXT_XS } from '@/ui/cx';
import { HEADING } from '../kitClasses';
import { CARD } from './tableStyle';

type T = ReturnType<typeof useTranslation>['t'];

interface ServiceInfo { label: string; icon: LucideIcon; metric: string }

function serviceInfo(svc: AzureTypeRow, showTokens: boolean, t: T): ServiceInfo {
    const kinds: Record<AzureServiceType, ServiceInfo> = {
        doc_intelligence: { label: t('usage.azure_doc_intelligence', 'Document Intelligence'), icon: FileText, metric: t('usage.spend_pages', '{n} pages', { n: fNum(svc.total_pages) }) },
        content_safety: { label: t('usage.azure_content_safety', 'Content Safety'), icon: ShieldCheck, metric: t('usage.spend_chars', '{n} chars', { n: fNum(svc.total_chars) }) },
        pii_detection: { label: t('usage.azure_pii_detection', 'PII Detection'), icon: ScanEye, metric: t('usage.spend_chars', '{n} chars', { n: fNum(svc.total_chars) }) },
        embedding: { label: t('usage.azure_embeddings', 'Embeddings'), icon: Binary, metric: showTokens ? t('usage.ov_tokens', '{n} tokens', { n: fNum(svc.total_tokens) }) : '' },
    };
    return kinds[svc.service_type] ?? { label: svc.service_type, icon: Server, metric: '' };
}

export function OtherServicesPanel({ azureServices, currency, showTokens }: Pick<SpendViewProps, 'azureServices' | 'currency' | 'showTokens'>) {
    const { t } = useTranslation();
    const byType = (azureServices.byType || []) as AzureTypeRow[];
    const total = (azureServices.summary as { total_cost?: number } | null)?.total_cost;
    if (byType.length === 0) {
        return (
            <section className={`${CARD} px-6 py-5`}>
                <h3 className={cx(HEADING, 'mb-1.5')}>{t('usage.spend_other_ai', 'Other AI services')}</h3>
                <p className="m-0 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                    {t('usage.spend_other_empty', 'Document intelligence, content safety, PII detection and embeddings are billed outside the model table. Nothing was used in this period.')}
                </p>
            </section>
        );
    }
    return (
        <section aria-label={t('usage.azure_services', 'Azure Services')} className={`${CARD} overflow-hidden`}>
            <ul className="m-0 grid list-none p-0 [grid-template-columns:repeat(auto-fit,minmax(220px,1fr))]">
                {byType.map((svc) => {
                    const info = serviceInfo(svc, showTokens, t);
                    const Icon = info.icon;
                    return (
                        <li key={svc.service_type} className="flex items-center gap-3 border-b border-[var(--ui-border)] px-4 py-3">
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]"><Icon className="size-4" strokeWidth={1.75} aria-hidden="true" /></span>
                            <div className="min-w-0 flex-1">
                                <div className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>{info.label}</div>
                                <div className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{fInt(svc.calls)} {t('usage.calls')}{info.metric ? ` · ${info.metric}` : ''}</div>
                            </div>
                            <div className={cx('shrink-0 font-semibold tabular-nums text-[var(--ui-text)]', TEXT_MD)}>{fMoney(svc.total_cost, currency)}</div>
                        </li>
                    );
                })}
            </ul>
            <div className="flex items-center justify-between bg-[var(--ui-bg-subtle)] px-4 py-2.5">
                <span className={cx('font-medium text-[var(--ui-text-muted)]', TEXT_MD)}>{t('usage.total', 'Total')}</span>
                <span className="text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] tabular-nums text-[var(--ui-text)]">{fMoney(total, currency)}</span>
            </div>
        </section>
    );
}
