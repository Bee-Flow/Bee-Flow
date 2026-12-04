import FormField from '@/components/shared/FormField';
import { FONT_OPTIONS } from '@/components/appearance/ThemeContext';
import type { ThemeOption } from '@/components/appearance/ThemeContext.types';

import { SECTION_IDS } from '../useLookForm';
import LookSectionHeader from './LookSectionHeader';
import { cx, FOCUS_RING, TEXT_MD, TEXT_XS } from '@/ui/cx';
import type { LookForm, LookSectionProps } from '../useLookForm';
import { useTranslation } from '@/hooks/useTranslation';

// Sample text shown next to each font so admins can preview at a glance.
const FONT_SAMPLE = 'The quick brown fox jumps over the lazy dog.';

const FONT_STACKS_PREVIEW: Record<string, string> = {
    system: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Inter', sans-serif",
    inter: "'Inter', sans-serif",
    plex: "'IBM Plex Sans', sans-serif",
    geist: "'Geist', sans-serif",
};

export default function TypographySection({ form, setForm, saving }: LookSectionProps) {
    const { t } = useTranslation();
    return (
        <section
            id={SECTION_IDS.typography}
            aria-labelledby={`${SECTION_IDS.typography}-heading`}
        >
            <LookSectionHeader
                id={`${SECTION_IDS.typography}-heading`}
                title={t('appearance.typography_typography', 'Typography')}
                description={t('appearance.typography_applied_app_wide_the_first_option_uses', 'Applied app-wide. The first option uses the operating system\'s native UI font.')}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {FONT_OPTIONS.map((font: ThemeOption) => {
                    const active = form.font === font.id;
                    return (
                        <button
                            key={font.id}
                            type="button"
                            disabled={saving}
                            onClick={() => setForm((f: LookForm | null) => ({ ...(f as LookForm), font: font.id }))}
                            aria-pressed={active}
                            className={cx(
                                'rounded-[var(--ui-radius-lg)] border p-3 text-left transition-colors disabled:cursor-not-allowed',
                                active ? 'border-[var(--ui-text)] bg-[var(--ui-bg-subtle)]' : 'border-[var(--ui-border)] bg-[var(--ui-bg-surface)] hover:border-[var(--ui-border-strong)]',
                                FOCUS_RING,
                            )}
                        >
                            {/* The font is the sample's data: each card is set in the font it offers. */}
                            <div style={{ fontFamily: FONT_STACKS_PREVIEW[font.id] }}>
                                <div className={cx('font-semibold text-[var(--ui-text)]', TEXT_MD)}>{font.label}</div>
                                <div className={cx('mt-1 truncate text-[var(--ui-text-muted)]', TEXT_XS)}>{FONT_SAMPLE}</div>
                            </div>
                        </button>
                    );
                })}
            </div>
            <FormField
                hint="Switching the font triggers a download the first time. Subsequent loads are cached."
                className="mt-3"
            >
                <span />
            </FormField>
        </section>
    );
}
