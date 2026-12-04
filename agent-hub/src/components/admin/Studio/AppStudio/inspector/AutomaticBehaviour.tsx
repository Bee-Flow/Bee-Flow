import useTranslation from '@/hooks/useTranslation';
import { SectionTitle } from './AiBrowsingSettings';
import type { AppDefinition } from './appDefinition';
import { automaticRows } from './automaticRows';
import { buildAutomaticChangePrompt } from './describeEffect';
import EventSentence from './EventSentence';
import useEffectLookups from './useEffectLookups';

export interface AutomaticBehaviourProps {
    definition: AppDefinition;
    appId?: string | null;
    disabled?: boolean;
}

/**
 * "Automatic behaviour", shown when nothing is selected: what the app does by itself, as sentences. Read
 * only; changing it is the AI's job (the button drafts the request) or Advanced mode's.
 */
export default function AutomaticBehaviour({ definition, appId = null, disabled = false }: AutomaticBehaviourProps) {
    const { t } = useTranslation();
    const lookups = useEffectLookups(definition, appId);
    const rows = automaticRows(definition, t, lookups.tableName);
    return (
        <div data-testid="automatic-behaviour">
            <SectionTitle>{t('studio_apps_effects.automatic_title', 'Automatic behaviour')}</SectionTitle>
            {rows.length === 0 ? (
                <p className="text-xs text-[var(--text-secondary)]">{t('studio_apps_effects.automatic_empty', 'Nothing runs by itself in this app yet.')}</p>
            ) : (
                <div className="flex flex-col gap-4">
                    {rows.map((row) => (
                        <EventSentence
                            key={row.id}
                            heading={row.heading}
                            actionIds={row.actionIds}
                            definition={definition}
                            lookups={lookups}
                            disabled={disabled}
                            buildPrompt={(current) => buildAutomaticChangePrompt(t, current ?? { sentence: row.heading, actionId: '' })}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}
