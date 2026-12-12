import useTranslation from '@/hooks/useTranslation';
import { useMayDo } from '../collab/buildRights';

import type { ModelField } from './tablesManagerModel';

/**
 * A live app: the live version reads the data model as it is saved, so a type change there offers
 * the safe route first, by the field's name; `kept` says where values that do not fit go.
 */
export interface LiveTypeChange {
    kept: string;
    onChangeSafely: (fieldId: string, toType: string) => void;
}

/**
 * Under the type picker of a saved field of a live app whose type the draft changes (TableDesigner).
 * A builder of the app reads that a type change the live version would notice waits for the owner
 * (server: usecases/studioApps/saveModelParts.mts), and is not offered the safe route, which is the owner's.
 */
export default function LiveTypeNotice({ field, live }: { field: ModelField; live: LiveTypeChange }) {
    const { t } = useTranslation();
    const owner = useMayDo('data_manage');
    const name = `“${field.name || field.key}”`;
    if (!owner) {
        return (
            <span className="rounded-md border px-2 py-1.5 text-[11px] font-normal border-[var(--border-default)] text-[var(--text-secondary)]" data-testid="live-type-notice">
                {t('studio_builders.live_type_waits', 'This app is live. A type change the live version would notice waits for the owner of the app, who confirms it; until then the live version keeps {field} as it is.', { field: name })}
            </span>
        );
    }
    return (
        <span className="flex flex-col gap-1 rounded-md border px-2 py-1.5 text-[11px] font-normal border-[var(--border-default)] text-[var(--text-secondary)]" data-testid="live-type-notice">
            <span>{t('studio_tests.live_type_notice', 'This app is live: saving changes {field} in the live version at once. The safe route keeps the live version working while a new field is filled.', { field: name })}</span>
            <button type="button" onClick={() => live.onChangeSafely(field.id || '', field.type || 'text')}
                className="self-start rounded-md border px-2 py-1 text-xs border-[var(--border-default)] text-[var(--text-primary)]">
                {t('studio_tests.golive_save_change_safely', 'Change {field} safely', { field: name })}
            </button>
            <span>{t('studio_tests.live_type_in_place', 'Or save to change it in place: the values that do not fit the new type are cleared.')} {live.kept}</span>
        </span>
    );
}
