import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { readReportDelivery, saveReportDelivery, type ReportDelivery } from '@/api/studioReports';
import Toggle from '@/components/shared/Toggle';
import useTranslation from '@/hooks/useTranslation';
import { useDataContext } from '../DataContext';

/**
 * "Reports by mail": a person's own say over the reports the owner of the app mails to them
 * (server/routes/studio/appReportDelivery.mts). Shown in the person's menu only in an app that mails
 * reports at all; it switches off the mails to this person for this app, and nobody else's.
 */

export default function ReportMailToggle() {
    const { t } = useTranslation();
    const { appId } = useDataContext();
    const client = useQueryClient();
    const key = ['studio-app-report-delivery', appId];
    const query = useQuery<ReportDelivery>({ queryKey: key, enabled: !!appId, staleTime: 60_000, retry: false, queryFn: () => readReportDelivery(String(appId)) });
    const save = useMutation({
        mutationFn: (deliver: boolean) => saveReportDelivery(String(appId), deliver),
        onSuccess: (deliver) => client.setQueryData<ReportDelivery>(key, (old) => ({ offered: true, ...(old ?? {}), deliver })),
    });
    const label = t('studio_reports.delivery.pref_label', 'Mail me the reports of this app');
    if (!query.data?.offered) return null;
    return (
        <div className="border-t px-3 py-2 [border-color:var(--border-subtle)]!" data-app-report-mail="">
            <div className="mb-1 text-xs text-[var(--text-muted)]">{t('studio_reports.delivery.pref_title', 'Reports by mail')}</div>
            <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-[var(--text-primary)]">{label}</span>
                <Toggle ariaLabel={label} checked={query.data.deliver} onChange={(v) => save.mutate(v)} disabled={save.isPending} size="sm" />
            </div>
            {save.isError ? <p className="mt-1 text-xs [color:var(--error)]!" role="alert">{t('studio_reports.delivery.pref_failed', 'Your choice could not be saved.')}</p> : null}
        </div>
    );
}
