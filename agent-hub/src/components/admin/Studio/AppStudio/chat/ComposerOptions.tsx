import { Check, ChevronDown } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import type { ModelTierMap } from '@/api/queries/modelTiers';
import { configuredTierKeys, customTierMeta, inLanguage, tierDisplayName, TIER_META } from '@/components/licensing/tierMeta';
import { WORK_MODE_SHORTCUT_LABEL } from '@/components/automation/Builder/chat/workModeShortcut';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { APP_MODE_KEY_PREFIX, APP_WORK_MODES } from './appWorkModes';
import type { BuilderComposerProps } from './BuilderComposer';

interface Choice {
    id: string;
    label: string;
    description: string;
    Icon: ComponentType<{ className?: string }>;
    checked: boolean;
    disabled?: boolean;
    select: () => void;
}

type OptionsProps = Pick<BuilderComposerProps,
    'busy' | 'modelTiers' | 'tier' | 'onTierChange' | 'forcedTier' | 'workMode' | 'onWorkModeChange'
    | 'alwaysPlanLarge' | 'onAlwaysPlanLargeChange' | 'teamOption'>;

function tierChoices(t: TranslateFn, tiers: ModelTierMap, options: OptionsProps) {
    const { teamOption, onTierChange, tier } = options;
    const choices: Choice[] = configuredTierKeys(tiers).map(id => {
        const meta = inLanguage(t, id, TIER_META[id] || customTierMeta(id, tiers[id]));
        return { id, label: meta.label, description: meta.desc, Icon: meta.Icon, checked: !teamOption?.selected && id === tier, select: () => onTierChange(id) };
    });
    if (teamOption && !options.forcedTier) {
        choices.push({ ...teamOption, checked: teamOption.selected, select: teamOption.onSelect });
    }
    return choices;
}

function ChoiceRow({ choice, close, tier }: { choice: Choice; close: () => void; tier: boolean }) {
    const { id, label, description, Icon, checked, select, disabled } = choice;
    return (
        <>
            {id === 'team' && <div role="separator" className="mx-1 my-1 border-t border-[var(--border-default)]" />}
            <button type="button" role="menuitemradio" aria-checked={checked} disabled={disabled}
                data-testid={tier ? 'model-tier-' + id : undefined}
                onClick={() => { close(); select(); }}
                className="flex w-full items-start gap-2 rounded-lg p-2 text-left text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--type-ai)] disabled:opacity-50">
                <Icon className="mt-0.5 size-4 shrink-0 text-[var(--text-secondary)]" />
                <span className="min-w-0 flex-1 wrap-anywhere">
                    <span className="block text-[13px] font-medium">{label}</span>
                    <span className="mt-0.5 block text-xs leading-[1.4] text-[var(--text-secondary)]">{description}</span>
                </span>
                {checked && <Check size={16} aria-hidden className="mt-0.5 shrink-0 text-[var(--type-ai)]" />}
            </button>
        </>
    );
}

interface PickerProps {
    label: string;
    title: string;
    choices: Choice[];
    disabled: boolean;
    tier?: boolean;
    children?: ReactNode;
}

/** One compact trigger per choice. Both menus use the same keyboard handling
 * and flip above the composer when there is little room below. */
function Picker({ label, title, choices, disabled, tier = false, children }: PickerProps) {
    const [open, setOpen] = useState(false);
    const anchor = useRef<HTMLButtonElement>(null);
    const close = useCallback(() => setOpen(false), []);
    const selected = choices.find(c => c.checked);
    return (
        <>
            <button ref={anchor} type="button" disabled={disabled} aria-haspopup="menu" aria-expanded={open && !disabled}
                data-testid={tier ? 'model-tier-trigger' : undefined} aria-keyshortcuts={tier ? undefined : 'Alt+M'}
                title={title} onClick={() => setOpen(v => !v)}
                onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); } }}
                className="inline-flex min-h-8 max-w-full items-center gap-1 rounded-lg px-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] aria-expanded:bg-[var(--bg-tertiary)] disabled:opacity-60">
                {!tier && selected && <selected.Icon className="size-3.5 shrink-0 text-[var(--type-ai)]" />}
                <span className="min-w-0 truncate">{label}</span>
                {!disabled && <ChevronDown size={12} aria-hidden className="shrink-0" />}
            </button>
            <AnchoredMenu open={open && !disabled} anchorRef={anchor} onClose={close} role="menu" align="left"
                aria-label={title} width={288} className="max-w-[calc(100vw-16px)] p-1.5" data-surface="opaque">
                <div className="flex items-center justify-between gap-2 p-2 text-xs text-[var(--text-secondary)]">
                    {title}{!tier && <kbd className="font-sans">{WORK_MODE_SHORTCUT_LABEL}</kbd>}
                </div>
                {choices.map(c => <ChoiceRow key={c.id} choice={c} close={close} tier={tier} />)}
                {children}
            </AnchoredMenu>
        </>
    );
}

export default function ComposerOptions(options: OptionsProps) {
    const { t } = useTranslation();
    const { workMode, onWorkModeChange, busy, forcedTier, alwaysPlanLarge } = options;
    const modes = APP_WORK_MODES.map(m => ({
        ...m, label: t(`${APP_MODE_KEY_PREFIX}.${m.key}`, m.label),
        description: t(`${APP_MODE_KEY_PREFIX}.${m.key}_hint`, m.description),
        checked: m.id === workMode, select: () => onWorkModeChange?.(m.id),
    }));
    const tiers = options.modelTiers ?? {};
    const choices = tierChoices(t, tiers, options);
    const label = options.teamOption?.selected ? options.teamOption.label : tierDisplayName(t, options.tier, tiers);
    return (
        <div className="flex min-w-0 flex-wrap items-center" data-testid="builder-mode-and-tier">
            {onWorkModeChange && (
                <Picker title={t('automations.assistant.how_to_work', 'How should I work?')}
                    label={(modes.find(m => m.checked) ?? modes[0]).label} choices={modes} disabled={busy}>
                    <button type="button" role="menuitemcheckbox" aria-checked={alwaysPlanLarge}
                        onClick={() => options.onAlwaysPlanLargeChange(!alwaysPlanLarge)}
                        className="mt-1 flex min-h-9 w-full items-center justify-between gap-2 border-t border-[var(--border-default)] p-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--type-ai)]">
                        {t('automations.assistant.check_big_changes', 'Check with me for big changes')}
                        <span className="flex size-4 shrink-0 items-center justify-center rounded border border-[var(--text-secondary)]">
                            {alwaysPlanLarge && <Check aria-hidden size={14} />}
                        </span>
                    </button>
                </Picker>
            )}
            {(choices.length > 1 || forcedTier) && (
                <Picker title={forcedTier ? t('app_studio.builder.chat.tier_pinned', 'The tier is set by the playbook') : t('studio_conversation.assistant', 'Choose an assistant')}
                    label={label} choices={choices} disabled={busy || !!forcedTier} tier />
            )}
        </div>
    );
}
