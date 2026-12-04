import { BarChart3, Inbox, RefreshCw, Settings as SettingsIcon } from 'lucide-react';
import { useTranslation } from '../../hooks/useTranslation';
import { SegmentedControl } from '@/ui/SegmentedControl';
import { IconButton } from '@/ui/IconButton';
import { TEXT_SM, cx } from '@/ui/cx';
import type { SupportView } from './supportPath';

interface SupportInboxHeaderProps {
    activeTotal: number;
    resolved: number;
    view: string;
    setView: (view: string) => void;
    loading: boolean;
    onRefresh: () => void;
}

/**
 * The toolbar above the inbox: the counters, the view switch (Inbox, Settings,
 * Insights) and the refresh button. The page's name is the dashboard's (the
 * page header "Support inbox"), so the bar draws no title of its own.
 */
export default function SupportInboxHeader({ activeTotal, resolved, view, setView, loading, onRefresh }: SupportInboxHeaderProps) {
    const { t } = useTranslation();
    const views: { id: SupportView; label: string; icon: typeof Inbox }[] = [
        { id: 'inbox', label: t('support.support_inbox_inbox', 'Inbox'), icon: Inbox },
        { id: 'settings', label: t('support.inbox_view_settings', 'Settings'), icon: SettingsIcon },
        { id: 'insights', label: t('support.ai_config_tab_insights', 'Insights'), icon: BarChart3 },
    ];
    return (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('support.support_inbox_active_counter_resolved', '{active} active · {resolved} resolved', { active: activeTotal, resolved })}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2">
                <SegmentedControl value={view as SupportView} onChange={setView} options={views} label={t('support.inbox_views', 'Support views')} />
                {view === 'inbox' && (
                    <IconButton
                        icon={RefreshCw}
                        size="sm"
                        label={t('support.support_inbox_refresh', 'Refresh')}
                        onClick={onRefresh}
                        className={loading ? '[&_svg]:animate-spin' : undefined}
                    />
                )}
            </div>
        </div>
    );
}
