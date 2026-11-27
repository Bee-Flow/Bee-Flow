import { Users } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';

interface TeamsAutoImportStatusProps {
    /** The effective setting (organisation over member). */
    autoImport: boolean;
    /** The organisation turned it off for everyone: the member cannot switch it on. */
    orgOff: boolean;
}

/**
 * One line in Upcoming: are the recorded Teams meetings this member organises
 * imported by themselves? The member's switch lives in Settings > Preferences,
 * so "Turn on" goes there; when the organisation turned it off the line says
 * so instead of offering a switch that cannot work.
 */
export default function TeamsAutoImportStatus({ autoImport, orgOff }: TeamsAutoImportStatusProps) {
    const { t } = useTranslation();
    let text: string;
    if (autoImport) text = t('meeting_notes.teams_auto_on', 'Teams: recorded meetings you organise are imported automatically.');
    else if (orgOff) text = t('meeting_notes.teams_auto_org_off', 'Teams: your admin has turned automatic import off.');
    else text = t('meeting_notes.teams_auto_off', 'Teams: recorded meetings you organise are not imported automatically.');
    return (
        <div className="mx-3 mb-2 flex items-center gap-2 px-3 py-2 rounded-lg border text-[11px] bg-[var(--bg-card)] border-[var(--border-default)] text-[var(--text-secondary)]"
            data-testid="upcoming-teams-auto-import" data-state={autoImport ? 'on' : orgOff ? 'org_off' : 'off'}>
            <Users className="w-3.5 h-3.5 flex-shrink-0 text-[var(--text-tertiary)]" aria-hidden="true" />
            <span className="flex-1">{text}</span>
            {!autoImport && !orgOff && (
                <a href="/app/settings/integrations" className="font-medium underline text-[var(--accent-primary)]">
                    {t('meeting_notes.teams_auto_turn_on', 'Turn on')}
                </a>
            )}
        </div>
    );
}
