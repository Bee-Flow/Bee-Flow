import { ChevronDown, Code2, PanelsTopLeft, WandSparkles } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import DesignPreview from '../creation/DesignPreview';
import { directions, type PreparedBrief } from '../creation/designBrief';
import { APP_DESIGN_PRESETS } from '../runtime/appDesignPresets';
import { planModeFor } from './appWorkModes';

interface ReviewProps {
    brief: PreparedBrief;
    mode: string;
    planLarge: boolean;
    include: boolean;
    toggle: (include: boolean) => void;
}

function nextStep(t: TranslateFn, mode: string, planLarge: boolean) {
    if (mode === 'discuss') return t('studio_workspace.next_advice', 'You’ll get advice. Your draft will stay as it is.');
    const plan = planModeFor(mode, planLarge);
    if (plan === 'always') return t('studio_workspace.next_plan', 'The assistant asks questions and makes a plan. Building starts after your approval.');
    if (plan === 'auto') return t('studio_workspace.next_auto', 'The assistant can start building straight away. For larger tasks it can propose a plan first.');
    return t('studio_workspace.next_build', 'When you send your request, the assistant starts building in this draft. You can preview the result before publishing.');
}

/** No extra example prompts or automatic send when the author already wrote a request. */
export default function BuildRequestReview({ brief, mode, planLarge, include, toggle }: ReviewProps) {
    const { t } = useTranslation();
    const preset = APP_DESIGN_PRESETS.find(p => p.id === brief.direction);
    const look = directions(t, false).find(item => item.id === brief.direction)?.title ?? preset?.name;
    const methods = {
        auto: [WandSparkles, t('studio_workspace.method_ai_auto', 'AI chooses')],
        visual: [PanelsTopLeft, t('studio_workspace.method_visual', 'Visual editor')],
        code: [Code2, t('studio_workspace.method_ai_custom', 'Custom with AI')],
    } as const;
    const [Icon, label] = methods[brief.method];
    return (
        <section className="space-y-4 py-1 text-[var(--text-primary)]">
            <div>
                <h3 className="text-[15px] font-semibold">{t('studio_workspace.brief_review', 'Review your request')}</h3>
                <p className="mt-1 text-[13px] leading-5 text-[var(--text-secondary)]">{nextStep(t, mode, planLarge)}</p>
            </div>
            <div className="overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)]">
                <div className="flex items-center gap-3 p-3">
                    <div className="w-[36%] max-w-32 shrink-0"><DesignPreview preset={preset} /></div>
                    <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[13px] font-semibold">
                            <Icon size={15} aria-hidden className="shrink-0 text-[var(--type-ai)]" />{label}
                        </div>
                        {look && <div className="mt-1 text-xs text-[var(--text-secondary)]">{t('studio_workspace.brief_style', 'Style · {style}', { style: look })}</div>}
                    </div>
                </div>
                <label className="flex cursor-pointer items-start gap-2 border-t border-[var(--border-default)] px-3 py-2.5 text-xs leading-5">
                    <input type="checkbox" className="mt-1 accent-[var(--type-ai)]" checked={include} onChange={event => toggle(event.target.checked)} />
                    {t('studio_workspace.brief_include', 'Include these instructions with my request')}
                </label>
                <details className="group border-t border-[var(--border-default)] px-3 text-xs">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-2.5 font-medium">
                        {t('studio_workspace.brief_details', 'View instructions')}
                        <ChevronDown size={14} aria-hidden className="group-open:rotate-180" />
                    </summary>
                    <p className="leading-5">{brief.intro}</p>
                    <ul className="mt-1 list-disc space-y-1.5 pl-4 pb-3 leading-5 text-[var(--text-secondary)]">
                        {brief.instructions.map(line => <li key={line}>{line}</li>)}
                    </ul>
                </details>
            </div>
            <p className="text-xs leading-5 text-[var(--text-secondary)]">{t('studio_workspace.brief_edit', 'You can edit your request below or add a screenshot for the design.')}</p>
        </section>
    );
}
