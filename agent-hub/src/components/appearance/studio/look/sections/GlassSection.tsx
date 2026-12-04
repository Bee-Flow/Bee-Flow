import FormField from '@/components/shared/FormField';
import { SECTION_IDS } from '../useLookForm';
import LookSectionHeader from './LookSectionHeader';
import { SegmentedControl } from '@/ui/SegmentedControl';
import type { LookForm, LookSectionProps } from '../useLookForm';
import { useTranslation } from '@/hooks/useTranslation';

/**
 * GlassSection — the everyday glass knobs (intensity + tint + lensing).
 * Animation, grain, border-style, and per-tier overrides live in the
 * `AdvancedGlassDisclosure` drawer below to keep this page calm.
 */
export default function GlassSection({ form, setForm, saving }: LookSectionProps) {
    const { t } = useTranslation();
    return (
        <section
            id={SECTION_IDS.glass}
            aria-labelledby={`${SECTION_IDS.glass}-heading`}
            className="space-y-5"
        >
            <LookSectionHeader
                id={`${SECTION_IDS.glass}-heading`}
                title={t('appearance.glass_glass', 'Glass')}
                description={t('appearance.glass_tune_how_the_translucent_surfaces_feel', 'Tune how the translucent surfaces feel — strength, warmth, and the iOS lens refraction.')}
            />

            <FormField
                label="Intensity"
                hint="Scales blur + saturation + brightness across every glass surface."
            >
                <SegmentedControl
                    value={String(form.glassIntensity)}
                    onChange={(v: string) => setForm((f: LookForm | null) => ({ ...(f as LookForm), glassIntensity: Number(v) }))}
                    options={[
                        { id: '0', label: 'Subtle' },
                        { id: '1', label: 'Medium' },
                        { id: '2', label: 'Strong' },
                    ]}
                    disabled={saving}
                    label="Glass intensity"
                />
            </FormField>

            <FormField
                label="Tint"
                hint="A faint amber (warm) or cyan (cool) wash to ground glass against your accent."
            >
                <SegmentedControl
                    value={form.glassTint}
                    onChange={(v: string) => setForm((f: LookForm | null) => ({ ...(f as LookForm), glassTint: v }))}
                    options={[
                        { id: 'warm',    label: 'Warm' },
                        { id: 'neutral', label: 'Neutral' },
                        { id: 'cool',    label: 'Cool' },
                    ]}
                    disabled={saving}
                    label="Glass tint"
                />
            </FormField>

            <FormField
                label="Lensing"
                hint="iOS Liquid-Glass refraction at glass edges. Costs a few ms per paint."
            >
                <SegmentedControl
                    value={form.glassLens}
                    onChange={(v: string) => setForm((f: LookForm | null) => ({ ...(f as LookForm), glassLens: v }))}
                    options={[
                        { id: 'on',  label: 'On' },
                        { id: 'off', label: 'Off' },
                    ]}
                    disabled={saving}
                    label="Glass lensing"
                />
            </FormField>
        </section>
    );
}
