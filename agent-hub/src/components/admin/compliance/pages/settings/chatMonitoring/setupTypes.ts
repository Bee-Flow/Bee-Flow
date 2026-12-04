import type { ChatMonitoringConfig } from '@/components/admin/compliance/data/useChatMonitoring';
import type { ChangeKind, ChatMonitoringForm } from './chatMonitoringForm';

/** What every section of the set-up form receives from ChatMonitoringSetup. */
export interface SetupSectionProps {
    form: ChatMonitoringForm;
    patch: (next: Partial<ChatMonitoringForm>) => void;
    config: ChatMonitoringConfig;
    change: ChangeKind;
    now: Date;
}

export const SECTION_CLASS = 'flex flex-col gap-3 border-t border-[var(--ui-border)] pt-4';
export const SECTION_TITLE_CLASS = 'm-0 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-semibold text-[var(--ui-text)]';
export const HINT_CLASS = 'm-0 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]';
