import { Mic } from 'lucide-react';
import EmptyState from '@/components/shared/EmptyState';
import useTranslation from '@/hooks/useTranslation';
import useMeetingAppNames from '../hooks/useMeetingAppNames';

interface LibraryEmptyStateProps {
    onCapture: () => void;
}

export default function LibraryEmptyState({ onCapture }: LibraryEmptyStateProps) {
    const { t } = useTranslation();
    // Only the meeting apps this person has are named; without one the sentence names none.
    const apps = useMeetingAppNames();
    return (
        <EmptyState
            icon={<Mic className="w-14 h-14" />}
            title={t('meetings.empty_title', 'No meetings yet')}
            description={apps
                ? t('meetings.empty_desc_apps', 'Record live, upload a file, or connect {apps} to import recorded meetings automatically.', { apps })
                : t('meetings.empty_desc_any', 'Record a meeting live, or upload a recording.')}
            action={{
                label: t('meetings.record', 'Record'),
                onClick: onCapture,
                icon: <Mic className="w-4 h-4" />,
            }}
        />
    );
}
