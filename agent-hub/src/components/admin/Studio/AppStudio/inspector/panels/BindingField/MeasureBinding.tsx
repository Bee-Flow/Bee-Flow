import MeasurePicker from '@/components/admin/Studio/AppStudio/measures/MeasurePicker';
import type { MeasuresBindingDraft } from '@/components/admin/Studio/AppStudio/measures/measuresModel';
import type { BindingDraft } from '../BindingField.types';

/**
 * The `measures` card of the binding field: the measure picker on a component's binding.
 * { kind:'measures', measures, by?, filters?, params?, sort?, limit? } (server
 * appStudio/componentSpecs/bindings.js). The picker sets the measures and the date split; the
 * other parts stay as they are.
 */
export function MeasureBinding({ binding, onChange, appId, disabled }: {
    binding: BindingDraft;
    onChange: (next: BindingDraft) => void;
    appId: string | null;
    disabled: boolean;
}) {
    const draft = { ...binding, kind: 'measures', measures: Array.isArray(binding.measures) ? binding.measures : [] } as MeasuresBindingDraft;
    return <MeasurePicker appId={appId} binding={draft} onChange={(next) => onChange(next as BindingDraft)} disabled={disabled} />;
}
