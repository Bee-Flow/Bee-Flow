import { ArrowRight, Clock3, LayoutTemplate, Mail, Plus, ScanSearch, Sparkles } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import type { AutomationsOverviewProps } from '../AutomationsOverview.types';

type FirstAutomationProps = Pick<AutomationsOverviewProps, 'onCreate' | 'onExplore' | 'canCreate'>;

function ExampleFlow() {
    const tile = 'size-12 flex items-center justify-center rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-xs';
    const line = <span className="w-9 border-t border-dashed border-[var(--text-tertiary)]" />;
    return (
        <div className="flex items-center justify-center mb-5" aria-hidden="true">
            <span className={tile}><Clock3 size={22} className="text-[var(--type-trigger)]" /></span>
            {line}
            <span className={tile}><Sparkles size={22} className="text-[var(--type-ai)]" /></span>
            {line}
            <span className={tile}><Mail size={22} className="text-[var(--type-data)]" /></span>
        </div>
    );
}

/** All three starting points reach the same editor. Browsing and finding
 * work only open their tab. They never start a scan or create a draft. */
export default function FirstAutomation({ onCreate, onExplore, canCreate }: FirstAutomationProps) {
    const { t } = useTranslation();
    const available = !!onCreate && canCreate;
    const action = 'min-h-10 inline-flex justify-center items-center gap-2 rounded-lg text-sm font-medium px-4 py-2 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]';
    return (
        <div className="min-h-full flex flex-col items-center justify-center px-5 py-10 text-center text-[var(--text-primary)]">
            <ExampleFlow />
            <h2 className="m-0 text-2xl font-semibold tracking-tight">
                {available && onExplore ? t('automation_library.first', 'Create your first automation') : t('studio_misc.overview.empty_title', 'No automations yet')}
            </h2>
            <p className="mt-2 mb-6 max-w-md text-sm leading-relaxed text-[var(--text-secondary)]">
                {available
                    ? t('automation_library.first_hint', 'Describe your task to the assistant or build it step by step. Test it before you turn it on.')
                    : t('automation_library.empty_shared', 'Automations shared with you will appear here.')}
            </p>
            {available && (
                <div className="flex flex-wrap justify-center gap-2.5">
                    <button type="button" className={`${action} bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] hover:opacity-90`} onClick={onCreate}>
                        <Plus size={16} aria-hidden="true" />
                        {onExplore ? t('automation_library.scratch', 'Start from scratch') : t('studio_misc.overview.new_automation', 'New automation')}
                    </button>
                    {onExplore && (
                        <button type="button" className={`${action} bg-[var(--bg-primary)] border border-[var(--border-default)] hover:bg-[var(--bg-tertiary)]`} onClick={() => onExplore('templates')}>
                            <LayoutTemplate size={16} aria-hidden="true" />
                            {t('automation_library.browse', 'Browse templates')}
                        </button>
                    )}
                </div>
            )}
            {available && onExplore && (
                <button type="button" className={`${action} mt-3 text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]`} onClick={() => onExplore('repeating')}>
                    <ScanSearch size={16} aria-hidden="true" />
                    {t('automation_library.discover', 'Find repeating work in your apps')}
                    <ArrowRight size={14} aria-hidden="true" />
                </button>
            )}
        </div>
    );
}
