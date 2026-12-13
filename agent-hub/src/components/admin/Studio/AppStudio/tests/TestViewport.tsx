import useTranslation from '@/hooks/useTranslation';
import FormField from '@/components/shared/FormField';
import SegmentedControl from '@/components/shared/SegmentedControl';
import { VIEWPORTS } from './screenSpec';

const VIEWPORT_WORDS: Record<string, [string, string]> = {
    desktop: ['studio_tests.viewport_desktop', 'Desktop'],
    tablet: ['studio_tests.viewport_tablet', 'Tablet'],
    mobile: ['studio_tests.viewport_mobile', 'Phone'],
};

export default function TestViewport({ value, disabled, onChange }: { value: string; disabled?: boolean; onChange: (v: string) => void }) {
    const { t } = useTranslation();
    const label = t('studio_tests.field_viewport', 'Window size');
    return (
        <FormField label={label}>
            <SegmentedControl
                value={value}
                onChange={onChange}
                options={VIEWPORTS.map((v) => ({ value: v, label: t(VIEWPORT_WORDS[v][0], VIEWPORT_WORDS[v][1]) }))}
                size="sm" disabled={disabled} ariaLabel={label}
            />
        </FormField>
    );
}
