import { useId } from 'react';
import { SettingRow, SettingsGroup, SettingsList } from '@/components/shared/SettingsList';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/fields';
import { cx, TEXT_SM } from '@/ui/cx';
import { useTranslation } from '@/hooks/useTranslation';
import type useServerImageModels from './useServerImageModels';

const PROVIDER_LABELS = { azure: 'Azure', google: 'Google', openai: 'OpenAI' };

export default function ImageModelsSection({ state, saving }: { state: ReturnType<typeof useServerImageModels>; saving: boolean }) {
    const { t } = useTranslation();
    const prefix = useId();
    return (
        <SettingsGroup title={t('image_gen.admin_title', 'Image generation')}
            description={t('image_gen.platform_models_hint', 'Choose which image models are available to organisations on this server. Organisations can narrow this selection.')}>
            {state.loading && <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t('image_gen.platform_loading', 'Loading image models…')}</p>}
            {state.loadFailed && <div className="flex items-center gap-3">
                <p role="alert" className={cx('text-[var(--ui-danger)]', TEXT_SM)}>{t('image_gen.platform_load_failed', 'The image models could not be loaded.')}</p>
                <Button variant="secondary" size="sm" onClick={() => { void state.load(); }}>{t('image_gen.platform_retry', 'Try again')}</Button>
            </div>}
            {!state.loading && !state.loadFailed && state.models.length === 0 && <p className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('image_gen.platform_models_empty', 'Add an OpenAI or Google API key, or an Azure image deployment, under Providers to enable image generation.')}
            </p>}
            {state.models.length > 0 && <SettingsList>
                {state.models.map((model, index) => {
                    const id = `${prefix}-${index}`;
                    const checked = state.allowed.includes(model.id);
                    return <SettingRow inline key={model.id} label={model.label} hint={PROVIDER_LABELS[model.provider]} htmlFor={id}>
                        <Checkbox id={id} checked={checked} disabled={saving || (checked && state.allowed.length === 1)}
                            onChange={() => state.toggle(model.id)} />
                    </SettingRow>;
                })}
            </SettingsList>}
        </SettingsGroup>
    );
}
