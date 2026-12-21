import { Suspense } from 'react';
import { lazyWithI18n } from '@/utils/lazyWithReload';
import useTranslation from '@/hooks/useTranslation';
import Spinner from '@/components/shared/Spinner';
import type { SettingsPageProps } from './settings/SettingsPage';

// Keep the settings sections and their queries out of the initial canvas load.
const SettingsPage = lazyWithI18n(() => import('./settings/SettingsPage'));

export default function SettingsTab(props: SettingsPageProps) {
    const { t } = useTranslation();
    return (
        <Suspense fallback={<div className="flex h-full items-center justify-center"><Spinner label={t('common.loading', 'Loading…')} /></div>}>
            <SettingsPage {...props} />
        </Suspense>
    );
}
