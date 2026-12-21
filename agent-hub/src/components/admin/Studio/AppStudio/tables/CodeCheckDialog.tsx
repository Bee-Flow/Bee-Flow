import Modal from '@/components/shared/Modal';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import type { CodeDiagnostic } from '../code/appCodeApi';
import { affectedComponent, useVisualDefinition } from '../editor/componentUpdates';
import type { AppDefinition } from '../inspector/appDefinition';

export interface CodeCheckDialogProps {
    errors: CodeDiagnostic[] | null;
    saving: boolean;
    onCancel: () => void;
    onSaveAnyway: () => void;
}

function ComponentProblems({ errors, definition }: { errors: CodeDiagnostic[]; definition: AppDefinition | null }) {
    const { t } = useTranslation();
    const diagnostics = (
        <ul className="rounded-lg border border-[var(--border-default)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]" data-testid="code-check-errors">
            {errors.map((d) => <li key={`${d.file}:${d.line}:${d.col}:${d.code}`}>{`${d.file}:${d.line}:${d.col} ${d.code} ${d.message}`}</li>)}
        </ul>
    );
    if (!definition) return diagnostics;
    const affected = new Set(errors.map(d => affectedComponent(definition, d.file, t)).filter(Boolean));
    return (
        <>
            {affected.size > 0 && <p>{t('studio_component_ui.affected', 'Affected components include {names}.', { names: [...affected].join(', ') })}</p>}
            <details>
                <summary className="cursor-pointer">{t('studio_component_ui.details', 'Technical details')}</summary>
                {diagnostics}
            </details>
        </>
    );
}

/**
 * A save would change the types the app's code was built with, and the code no longer type-checks
 * against them (a used field renamed or removed). Nothing was sent; this says which errors, and
 * saves only when the owner says so. The builder then fixes the code.
 */
export function CodeCheckDialog({ errors, saving, onCancel, onSaveAnyway }: CodeCheckDialogProps) {
    const { t } = useTranslation();
    const visual = useVisualDefinition();
    const open = !!errors && errors.length > 0;
    const close = () => { if (!saving) onCancel(); };
    const footer = (
        <div className="flex justify-end gap-2">
            <Button size="sm" onClick={close} disabled={saving}>
                {t('studio_apps_tables.migration.cancel', 'Back to editing')}
            </Button>
            <Button size="sm" variant="primary" onClick={onSaveAnyway} busy={saving}>
                {t('studio_code.save_anyway', 'Save anyway')}
            </Button>
        </div>
    );
    return (
        <Modal open={open} onClose={close} size="md" footer={footer}
            title={visual ? t('studio_component_ui.field_breaks', 'This change affects components in your app')
                : t('studio_code.migration_errors', 'This change breaks the code of the app')}
            disableBackdropClose={saving} disableEscapeClose={saving}>
            <div className="flex flex-col gap-3 text-sm text-[var(--text-secondary)]">
                <p>{visual
                    ? t('studio_component_ui.field_hint', 'Some components no longer work with these fields. Go back to keep the current fields, or save and repair the affected components before publishing.')
                    : t('studio_code.migration_errors_hint', 'The code is checked against the new data model. Save anyway and let the builder fix the code, or keep the field.')}</p>
                <ComponentProblems errors={errors ?? []} definition={visual} />
            </div>
        </Modal>
    );
}
