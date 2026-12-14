import useTranslation from '@/hooks/useTranslation';
import type { ModelField, ModelTable } from './tablesManagerModel';
import { fieldTypeWord } from './fieldTypeWords';
import { FieldIcon } from './FieldIcon';
import { isWholeNumberField } from './numberInput';

export default function FieldSummary({ field, tables }: { field: ModelField; tables: ModelTable[] }) {
    const { t } = useTranslation();
    const type = isWholeNumberField(field) ? 'integer' : field.type || 'text';
    const target = type === 'relation' ? tables.find((table) => table.id === field.relation?.table) : null;
    const label = target?.name || fieldTypeWord(t, type);
    return (
        <span className="studio-field-meta">
            <code title={field.key}>{field.key}</code>
            <span className="studio-field-type" title={label}><FieldIcon type={type} />{label}</span>
            <span className="studio-field-flags">
                {field.required && <span>{t('studio_apps_tables.designer.required', 'Required')}</span>}
                {field.unique && <span>{t('studio_apps_tables.designer.unique', 'Unique')}</span>}
                {field.indexed === true && <span>{t('studio_workspace.indexed', 'Indexed')}</span>}
            </span>
        </span>
    );
}
