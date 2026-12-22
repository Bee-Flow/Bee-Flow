import FormField from '@/components/shared/FormField';
import { useEditorChrome } from '../../editor/EditorChromeContext';
import ExpressionInput from '../../inspector/logic/ExpressionInput';
import { TableBinding } from '../../inspector/panels/BindingField/TableBinding';
import type { BindingDraft } from '../../inspector/panels/BindingField.types';
import type { StepFieldProps } from '../StepSettings.types';

function cursorExpression(value: unknown): string {
    if (typeof value === 'string') return value ? JSON.stringify(value) : '';
    if (!value || typeof value !== 'object') return '';
    const binding = value as { kind?: string; expr?: string; value?: unknown; name?: string };
    if (binding.kind === 'formula') return binding.expr ?? '';
    if (binding.kind === 'static' && typeof binding.value === 'string') return JSON.stringify(binding.value);
    if (binding.kind === 'field' && binding.name) return `form[${JSON.stringify(binding.name)}]`;
    return '';
}


type Props = Pick<StepFieldProps, 'fieldKey' | 'value' | 'onChange' | 'definition' | 'node' | 'disabled'> & {
    label: string;
    hint?: string;
};

export function RecordPageBinding({ fieldKey, value, onChange, definition, node, disabled, label, hint }: Props) {
    const appId = useEditorChrome()?.appId ?? null;
    if (fieldKey === 'cursor') {
        return (
            <FormField label={label} hint={hint}>
                <ExpressionInput
                    value={cursorExpression(value)}
                    onChange={expr => onChange(expr.trim() ? { kind: 'formula', expr } : undefined)}
                    definition={definition}
                    node={node}
                    ariaLabel={label}
                    placeholder="vars.page.nextCursor"
                    disabled={disabled}
                />
            </FormField>
        );
    }
    return (
        <FormField label={label} hint={hint}>
            <TableBinding
                paged binding={{ ...(value as BindingDraft), kind: 'records' }}
                appId={appId} onChange={onChange} definition={definition} node={node ?? null} disabled={!!disabled}
                offerTable={table => !table.layer && !(table.source && typeof table.source === 'object'
                    && 'kind' in table.source && table.source.kind === 'datatable')}
            />
        </FormField>
    );
}
