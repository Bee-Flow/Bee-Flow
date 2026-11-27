import { useState } from 'react';
import { useOrgImageGeneration, useSaveOrgImageModels } from '@/api/queries/orgImageGeneration';
import { ALERT_ERROR } from '@/components/shared/adminUi';
import { useTranslation } from '@/hooks/useTranslation';

/**
 * Which image models the organisation's members may use. The AI picks one of
 * these per request; members choose nothing. The models are listed by a plain
 * name (never an Azure deployment name). Unticking every model is refused: to
 * switch images off, the organisation turns the Image generation integration off.
 */
export default function OrgImageModelsCard({ orgId }: { orgId: string }) {
    const { t } = useTranslation();
    const read = useOrgImageGeneration(orgId);
    const save = useSaveOrgImageModels(orgId);
    const [draft, setDraft] = useState<Set<string> | null>(null);
    const models = read.data?.models ?? [];
    if (models.length === 0) return null;

    const stored = new Set(models.filter((m) => m.allowed).map((m) => m.key));
    const ticked = draft ?? stored;
    const dirty = draft !== null && (draft.size !== stored.size || [...draft].some((k) => !stored.has(k)));
    const toggle = (key: string) => {
        const next = new Set(ticked);
        if (next.has(key)) next.delete(key); else next.add(key);
        setDraft(next);
    };
    const submit = () => {
        if (ticked.size === 0) return;
        save.mutate(models.filter((m) => ticked.has(m.key)).map((m) => m.key), { onSuccess: () => setDraft(null) });
    };

    return (
        <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-[var(--text-primary)]">{t('image_gen.admin_models', 'Models members may use')}</legend>
            <p className="text-[12px] text-[var(--text-muted)]">{t('image_gen.admin_models_hint', 'Untick a model to stop members using it, for example the most expensive one.')}</p>
            <div className="space-y-1.5">
                {models.map((m) => (
                    <label key={m.key} className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
                        <input type="checkbox" checked={ticked.has(m.key)} onChange={() => toggle(m.key)} />
                        <span>{m.label}</span>
                    </label>
                ))}
            </div>
            {ticked.size === 0 && <p className="text-xs text-[var(--error)]">{t('image_gen.admin_one_needed', 'Allow at least one model.')}</p>}
            {save.isError && <p role="alert" className={ALERT_ERROR}>{t('image_gen.admin_save_failed', 'The models could not be saved.')}</p>}
            {dirty && (
                <button
                    type="button"
                    onClick={submit}
                    disabled={save.isPending || ticked.size === 0}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent-primary)] text-[var(--accent-primary-fg)] disabled:opacity-50"
                >
                    {save.isPending ? '...' : t('image_gen.admin_save_models', 'Save models')}
                </button>
            )}
            {!dirty && save.isSuccess && <p className="text-xs text-[var(--text-muted)]">{t('image_gen.admin_saved', 'Saved')}</p>}
        </fieldset>
    );
}
