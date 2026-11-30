import { useId } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { SegmentedControl } from '@/ui/SegmentedControl';
import type { PreferencesAgent } from '../PreferencesSection.types';

type StartMode = 'last-used' | 'direct-chat' | 'specific';

interface StartPageChoiceProps {
    mode: string;
    onModeChange: (mode: string) => void;
    agentId: string;
    onAgentChange: (id: string) => void;
    agents: PreferencesAgent[];
}

/**
 * Settings → Appearance: "Open Bee Flow on". The stored values are the ones
 * the hub already reads (defaultAgentMode in the member's own storage), so a
 * choice made before keeps working; it saves at once.
 */
export default function StartPageChoice({ mode, onModeChange, agentId, onAgentChange, agents }: StartPageChoiceProps) {
    const { t } = useTranslation();
    const agentFieldId = useId();
    const options = [
        { id: 'last-used' as const, label: t('member_settings.open_on_left_off', 'Where I left off') },
        { id: 'direct-chat' as const, label: t('member_settings.open_on_new_chat', 'New chat') },
        { id: 'specific' as const, label: t('member_settings.open_on_agent', 'A specific agent') },
    ];
    const value: StartMode = mode === 'direct-chat' || mode === 'specific' ? mode : 'last-used';
    return (
        <section className="space-y-3" data-testid="start-page-choice">
            <h3 className="text-sm font-semibold text-[var(--text-primary)] m-0">{t('member_settings.open_on', 'Open Bee Flow on')}</h3>
            <SegmentedControl
                label={t('member_settings.open_on', 'Open Bee Flow on')}
                options={options}
                value={value}
                onChange={onModeChange}
            />
            {value === 'specific' && (
                <div className="space-y-1.5">
                    <label htmlFor={agentFieldId} className="block text-sm text-[var(--text-primary)]">
                        {t('member_settings.open_on_agent_pick', 'Agent to open')}
                    </label>
                    <select
                        id={agentFieldId}
                        value={agentId}
                        onChange={e => onAgentChange(e.target.value)}
                        className="w-full sm:w-64 h-9 px-3 rounded-lg border border-[var(--border-default)] bg-[var(--bg-primary)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                    >
                        <option value="">{t('member_settings.open_on_agent_none', 'Choose an agent')}</option>
                        {agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
                    </select>
                </div>
            )}
        </section>
    );
}
