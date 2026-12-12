import { useMemo, useState } from 'react';
import { untouchedDefaultScreen } from '@shared/appDefinition/definitionOps.mjs';
import useTranslation from '@/hooks/useTranslation';
import { Select } from '@/ui/fields';
import { useMayDo } from '../collab/buildRights';
import type { AppDefinition } from '../inspector/appDefinition';
import { APP_DESIGN_PRESETS } from '../runtime/appDesignPresets';
import { applyAppPreset } from '../state/definitionOps';
import DesignPreview, { type Preset } from './DesignPreview';

function AppStyle({ preset, choose }: { preset?: Preset; choose: (id: string) => void }) {
    const { t } = useTranslation();
    return (
        <fieldset className="studio-report-theme">
            <legend>{t('studio_workspace.app_style', 'App theme')}</legend>
            <div className="flex items-center gap-2">
                {preset && <div className="w-[64px] shrink-0"><DesignPreview preset={preset} /></div>}
                <Select aria-label={t('studio_workspace.app_style', 'App theme')} wrapperClassName="min-w-0 flex-1"
                    value={preset?.id ?? ''} onChange={(e) => choose(e.target.value)}>
                    <option value="">{t('studio_workspace.theme_keep', 'Keep current theme')}</option>
                    {APP_DESIGN_PRESETS.map((style) => <option value={style.id} key={style.id}>{style.name}</option>)}
                </Select>
            </div>
            <p className="mt-1.5 text-xs leading-5 text-[var(--ui-text-muted)]">
                {t('studio_workspace.theme_scope', 'Sets the colours, font and navigation for the whole app when you add this screen.')}
            </p>
        </fieldset>
    );
}

/** Only an empty app offers a whole-app change here. A new dashboard in an existing app stays local. */
export function useFirstScreenDesign(definition: AppDefinition) {
    const [choice, choose] = useState('');
    const available = useMayDo('settings') && !!untouchedDefaultScreen(definition);
    const preset = available ? APP_DESIGN_PRESETS.find((p) => p.id === choice) : undefined;
    const preview = useMemo(() => preset ? applyAppPreset(definition, preset) : definition, [definition, preset]);
    return { preview, picker: available ? <AppStyle preset={preset} choose={choose} /> : null };
}
