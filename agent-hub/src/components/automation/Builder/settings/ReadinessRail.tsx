import { useTranslation } from '@/hooks/useTranslation';
import { readinessStamp, useReadiness } from '@/api/queries/automation/readiness';
import { useAiActCheck } from '@/api/queries/automation/aiActCheck';
import AiActAutoCard from './AiActAutoCard';
import { aiActVisible, canRecordAiAct } from './AiActSection';
import type { SettingsAutomation } from './settingsUi';
import { ReadinessChecklist, readinessItems, type ReadinessActions } from './ReadinessChecklist';

export { agoText } from './ReadinessChecklist';

function RailStatus({ saved, loading, failed }: { saved: boolean; loading: boolean; failed: boolean }) {
    const { t } = useTranslation();
    let text: string | null = null;
    if (!saved) text = t('automations.ready.unsaved', 'Save the automation first.');
    else if (loading) text = t('automations.ready.loading', 'Checking…');
    else if (failed) text = t('automations.ready.error', 'Could not check right now.');
    return text ? <p className="text-[var(--text-secondary)]">{text}</p> : null;
}

/**
 * The right column of Settings (artboard 5b): the AI Act card while Bee is
 * checking or has a question, the "Ready to activate?" checklist from GET
 * /:id/readiness.
 */
export default function ReadinessRail({ automation, onOpenSection, onReview, extrasClassName = 'contents' }: ReadinessActions & {
    automation: SettingsAutomation | null;
    /**
     * Classes for the parts beyond the checklist (the AI Act card). The
     * Settings page hides them while the rail shares a column with the table
     * of contents.
     */
    extrasClassName?: string;
}) {
    const { t } = useTranslation();
    const id = automation?.id || null;
    // The automation's version, updatedAt and description are part of the key: a
    // save refetches the checklist (readinessStamp).
    const stamp = readinessStamp(automation);
    const readiness = useReadiness(id, stamp);
    const r = readiness.isError ? undefined : readiness.data;
    const showAiAct = !!id && aiActVisible(r);
    const check = useAiActCheck(showAiAct ? id : null, stamp);

    return (
        <div className="flex flex-col gap-3 text-[13px] text-[var(--text-primary)]" data-testid="readiness-rail">
            {showAiAct && (
                <div className={extrasClassName}>
                    <AiActAutoCard variant="rail" automationId={id as string} stamp={stamp} canEdit={canRecordAiAct(automation)} />
                </div>
            )}

            <div className="p-4 rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)] flex flex-col gap-2">
                <h2 className="text-sm font-semibold">
                    {automation?.version
                        ? t('automation_canvas.checklist_version', 'Checks for v{version}', { version: automation.version })
                        : t('automation_canvas.checklist', 'Publication checks')}
                </h2>
                <RailStatus saved={!!id} loading={readiness.isLoading} failed={readiness.isError} />
                {readiness.isError && (
                    <button type="button" className="self-start underline underline-offset-2 font-medium" disabled={readiness.isFetching}
                        onClick={() => { void readiness.refetch(); }}>{t('automation_canvas.check_again', 'Check again')}</button>
                )}
                {r && <ReadinessChecklist items={readinessItems(r, t, check.data, automation?.version)} onOpenSection={onOpenSection} onReview={onReview} />}
            </div>
        </div>
    );
}
