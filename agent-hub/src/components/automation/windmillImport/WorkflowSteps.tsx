import useTranslation from '@/hooks/useTranslation';
import type { WindmillFlowPreview } from '@/api/windmillImport';

type Modules = WindmillFlowPreview['modules'];

function stepState(status: string) {
    if (status === 'mapped') return 'converted';
    return status === 'unsupported' ? 'rebuild' : 'review';
}

/** Count each source step once, in the same category as its row. */
export function WorkflowCounts({ modules }: { modules: Modules }) {
    const { t } = useTranslation();
    const counts = { converted: 0, review: 0, rebuild: 0 };
    for (const step of modules) counts[stepState(step.status)]++;
    return <span>{t('automation_actions.workflow.counts', '{converted} converted · {review} to review · {rebuild} to rebuild', counts)}</span>;
}

/** Source ordinals remain stable across re-keying of the saved graph. No
 * source names, expressions or credential labels are needed by the preview. */
export default function WorkflowSteps({ modules }: { modules?: Modules }) {
    const { t } = useTranslation();
    if (!modules?.some(m => m.after)) return null;
    const inventory = modules.every(m => !m.stepIds.length);
    const labels = {
        converted: t('automation_actions.workflow.converted', 'Converted'),
        rebuild: t('automation_actions.workflow.rebuild', 'Rebuild'),
        review: t('automation_actions.workflow.review', 'Review'),
    };
    return (
        <div className="mt-2 text-[12px]">
            {inventory && <p className="text-[var(--warning-ink)]">{t('automation_actions.workflow.only_inventory', 'Inventory only. Rebuild the graph in Studio. The draft stops immediately.')}</p>}
            <details open={modules.length <= 8}>
                <summary className="cursor-pointer font-medium">{t('automation_actions.workflow.steps', 'Steps and dependencies')}</summary>
                <ol className="max-h-[34vh] overflow-y-auto divide-y divide-[var(--border-default)]">
                    {modules.map(m => {
                        const refs = (m.after ?? []).map(({ id, branch }) => {
                            if (!branch) return id;
                            return id + ' (' + (branch === 'then' ? t('automation_actions.workflow.then', 'true') : t('automation_actions.workflow.else', 'false')) + ')';
                        });
                        return (
                            <li key={m.wmId} className="space-y-0.5 py-2">
                                <div className="flex justify-between gap-2">
                                    <span className="font-medium">{m.summary}</span>
                                    <span className={m.status === 'mapped' ? 'text-[var(--success-ink)]' : 'text-[var(--warning-ink)]'}>{labels[stepState(m.status)]}</span>
                                </div>
                                {!!refs.length && <div className="text-[var(--text-tertiary)]">{t('automation_actions.workflow.after', 'After {items}', { items: refs.join(', ') })}</div>}
                                {m.status !== 'mapped' && <p className="text-[var(--text-secondary)]">{m.reason}</p>}
                            </li>
                        );
                    })}
                </ol>
            </details>
        </div>
    );
}
