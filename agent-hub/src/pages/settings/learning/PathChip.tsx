import { Check, ChevronDown, Compass } from 'lucide-react';
import { useRef, useState } from 'react';
import { LEARNING_PATHS } from '@/components/onboarding/learningPaths';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import type { TranslateParams } from '@/hooks/useTranslation';

/**
 * "Path: Build agents & automations ▾" — the path chip. A menu, not a
 * separate picker screen: the learner's answer reorders the curriculum map
 * and steers the hero, and can be changed here at any time. With no path
 * chosen yet the chip asks the question and wears the accent border.
 */
interface PathChipProps {
    t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string;
    path: string | null;
    onPick: (pathId: string) => Promise<void>;
}

export function PathChip({ t, path, onPick }: PathChipProps) {
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLButtonElement>(null);
    const current = LEARNING_PATHS.find((p) => p.id === path) || null;
    return (
        <>
            <button ref={ref} type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}
                title={t('learn.path.change_title', 'Change your learning path')}
                className="inline-flex items-center gap-[5px] text-[11px] font-medium whitespace-nowrap flex-shrink-0 transition hover:bg-[var(--bg-tertiary)]"
                style={{ padding: '3px 8px', borderRadius: 999, border: `1px solid ${current ? 'var(--border-default)' : 'var(--accent-primary)'}`, color: 'var(--text-secondary)', background: 'var(--bg-card)' }}>
                <Compass className="w-[11px] h-[11px]" aria-hidden="true" />
                {current
                    ? t('learn.path.chip', 'Path: {path}').replace('{path}', t(current.titleKey, current.titleFallback))
                    : t('learn.path.q', 'What do you want to get good at?')}
                <ChevronDown className="w-[11px] h-[11px] [color:var(--text-tertiary)]" aria-hidden="true" />
            </button>
            <AnchoredMenu open={open} onClose={() => setOpen(false)} anchorRef={ref} align="left" width={320} role="menu" aria-label={t('learn.path.q', 'What do you want to get good at?')} className="py-1">
                <div className="px-3 pt-1.5 pb-1 text-[11px] text-[var(--text-tertiary)]">{t('learn.path.q_sub', 'Your pick reorders the courses below — everything stays available.')}</div>
                {LEARNING_PATHS.map((p) => {
                    const on = p.id === path;
                    return (
                        <button key={p.id} type="button" role="menuitemradio" aria-checked={on}
                            onClick={() => { onPick(p.id); setOpen(false); }}
                            className={`w-full text-left px-3 py-2 flex items-start gap-2.5 transition ${on ? 'bg-[var(--bg-secondary)]' : 'hover:bg-[var(--bg-secondary)]'}`}>
                            <span className="text-[16px] leading-5" aria-hidden="true">{p.icon}</span>
                            <span className="min-w-0 flex-1">
                                <span className="block text-[13px] font-semibold text-[var(--text-primary)]">{t(p.titleKey, p.titleFallback)}</span>
                                <span className="block text-[11.5px] leading-[15px] text-[var(--text-tertiary)]">{t(p.descKey, p.descFallback)}</span>
                            </span>
                            <Check size={13} aria-hidden="true" className={`mt-1 ${on ? 'opacity-100' : 'opacity-0'}`} />
                        </button>
                    );
                })}
                {!current && (
                    <button type="button" role="menuitem" onClick={() => { onPick('skipped'); setOpen(false); }}
                        className="w-full text-left px-3 py-1.5 text-[12px] hover:bg-[var(--bg-secondary)] text-[var(--text-tertiary)]">
                        {t('learn.path.skip', 'Skip for now')}
                    </button>
                )}
            </AnchoredMenu>
        </>
    );
}
