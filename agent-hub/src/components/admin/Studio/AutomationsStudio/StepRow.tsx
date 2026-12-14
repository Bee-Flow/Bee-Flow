import { History, Package, Trash2 } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { StepIcon as StepIconJs } from '@/components/automation/Builder/flow/stepIcons';

const StepIcon = StepIconJs;

/** One reusable Step (an automation of kind 'block') as the list reads it. */
export interface StepRowData {
    id: string;
    title?: string;
    description?: string | null;
    icon?: string | null;
    category?: string | null;
    /** null until the first Publish. */
    publishedVersion?: number | null;
    /** Shared beyond its owner (the whole organisation, or groups). */
    isPublished?: boolean;
    sharedGroups?: unknown[] | null;
    /** Callable as a tool in chat. */
    exposeAsTool?: boolean;
    [key: string]: unknown;
}

/** "Published · Organisation · In chat": what a building block is, in one quiet line. */
function stepMeta(step: StepRowData, t: TranslateFn): string {
    const parts: string[] = [
        step.publishedVersion != null
            ? t('automations.library.blockPublished', 'Published')
            : t('automations.library.blockDraft', 'Draft'),
    ];
    const groups = Array.isArray(step.sharedGroups) && step.sharedGroups.length > 0;
    if (step.isPublished && groups) parts.push(t('automations.library.blockGroups', 'Groups'));
    else if (step.isPublished) parts.push(t('automations.library.blockOrg', 'Organisation'));
    else parts.push(t('automations.library.blockPersonal', 'Personal'));
    if (step.exposeAsTool) parts.push(t('automations.library.blockInChat', 'In chat'));
    if (step.category) parts.push(step.category);
    return parts.join(' · ');
}

/**
 * One building block in the automations list: its symbol, its name and one
 * quiet line saying whether it is published, who may use it and whether chat
 * can call it. Runs and delete appear on hover, like the automation rows
 * around it. The sidebar and the in-editor list flyout both draw this row.
 */
export default function StepRow({ step, selected = false, onOpen, onOpenRuns, onDelete }: {
    step: StepRowData;
    selected?: boolean;
    onOpen?: (id: string) => void;
    onOpenRuns?: ((id: string) => void) | null;
    onDelete?: ((step: StepRowData) => void) | null;
}) {
    const { t } = useTranslation();
    const title = step.title || t('automations.library.blockUntitled', 'Untitled building block');
    // The name first (the sidebar may cut it short), then the description.
    const description = (step.description || '').trim();
    const meta = stepMeta(step, t);
    return (
        <div
            title={description && description !== title ? `${title}\n${description}` : title}
            data-testid="step-row"
            className={`group relative flex items-center gap-2 pl-2 rounded-lg text-sm transition ${
                selected
                    ? 'bg-[var(--bg-tertiary)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]'
            }`}
        >
            <button
                type="button"
                onClick={() => onOpen?.(step.id)}
                aria-current={selected || undefined}
                className="flex flex-1 min-w-0 gap-2 items-center text-left py-2 rounded-lg"
            >
                <span className="shrink-0 text-[var(--text-secondary)]">
                    <StepIcon name={step.icon} size={16} fallback={<Package size={16} aria-hidden="true" />} />
                </span>
                <span className="flex-1 min-w-0">
                    <span className="block truncate text-[var(--text-primary)] font-medium">{title}</span>
                    <span className="block text-xs text-[var(--text-secondary)] truncate" title={meta}>{meta}</span>
                </span>
            </button>
            <div className="flex items-center shrink-0">
                {onOpenRuns && (
                    <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onOpenRuns(step.id); }}
                        title={t('automations.library.blockRuns', 'View runs')}
                        aria-label={t('automations.library.blockRuns', 'View runs')}
                        className="flex size-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] transition"
                    >
                        <History size={15} aria-hidden="true" />
                    </button>
                )}
                {onDelete && (
                    <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onDelete(step); }}
                        title={t('automations.library.blockDelete', 'Delete building block')}
                        aria-label={t('automations.library.blockDelete', 'Delete building block')}
                        className="flex size-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--error-ink)] transition"
                    >
                        <Trash2 size={15} aria-hidden="true" />
                    </button>
                )}
            </div>
        </div>
    );
}
