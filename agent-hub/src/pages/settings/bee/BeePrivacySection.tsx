import type { ReactNode } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import AiParticipationSection from '../AiParticipationSection';
import VoiceprintSection from '../VoiceprintSection';

interface BeePrivacySectionProps {
    /** The memory block (switch, memories, import), drawn by the shell with its data. */
    memory: ReactNode;
    /** "Bee in team chats" acts only in projects: shown where they can be used. */
    projectsOn: boolean;
}

/**
 * Settings → Bee and privacy: what Bee remembers about you (memory on/off,
 * your memories, import from another AI), whether Bee joins in after your
 * messages in team chats, and your voice profile for meetings.
 */
export default function BeePrivacySection({ memory, projectsOn }: BeePrivacySectionProps) {
    const { t } = useTranslation();
    return (
        <div className="space-y-8" data-testid="settings-bee-privacy">
            <header>
                <h2 className="text-lg font-semibold text-[var(--text-primary)] m-0">{t('member_settings.bee_privacy', 'Bee and privacy')}</h2>
                <p className="m-0 mt-1 text-sm text-[var(--text-muted)]">{t('member_settings.bee_privacy_intro', 'What Bee remembers about you, and when Bee joins in.')}</p>
            </header>
            {memory}
            <AiParticipationSection enabled={projectsOn} />
            <VoiceprintSection />
        </div>
    );
}
