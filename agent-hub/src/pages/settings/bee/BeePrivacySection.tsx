import type { ReactNode } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import AdvancedDisclosure from '../AdvancedDisclosure';
import AiParticipationSection from '../AiParticipationSection';
import TokenVaultSection from '../TokenVaultSection';
import VoiceprintSection from '../VoiceprintSection';

/** The address fragments that open the placeholder list. */
const PLACEHOLDER_HASHES = ['placeholders'] as const;

interface BeePrivacySectionProps {
    /** The memory block (switch, memories, import), drawn by the shell with its data. */
    memory: ReactNode;
    /** "Bee in team chats" acts only in projects: shown where they can be used. */
    projectsOn: boolean;
}

/**
 * Settings → Memory: what Bee remembers about you (memory on/off,
 * your memories, import from another AI), whether Bee joins in after your
 * messages in team chats, your voice profile for meetings, and the Privacy
 * Shield placeholder list (which real value each placeholder stands for),
 * folded and loaded when opened (#placeholders opens it).
 */
export default function BeePrivacySection({ memory, projectsOn }: BeePrivacySectionProps) {
    const { t } = useTranslation();
    return (
        <div className="space-y-8" data-testid="settings-bee-privacy">
            <header>
                <h2 className="text-lg font-semibold text-[var(--text-primary)] m-0">{t('member_settings.bee_privacy', 'Memory')}</h2>
                <p className="m-0 mt-1 text-sm text-[var(--text-muted)]">{t('member_settings.bee_privacy_intro', 'What Bee remembers about you and uses in later chats. Below it: Bee in team chats, your voice profile and hidden details.')}</p>
            </header>
            {memory}
            <AiParticipationSection enabled={projectsOn} />
            <VoiceprintSection />
            <AdvancedDisclosure
                testId="bee-privacy-placeholders"
                openOn={PLACEHOLDER_HASHES}
                label={t('member_settings.placeholders_title', 'Hidden details (placeholders)')}
                hint={t('member_settings.placeholders_hint', 'Which real detail each Privacy Shield placeholder stands for.')}
            >
                <TokenVaultSection />
            </AdvancedDisclosure>
        </div>
    );
}
