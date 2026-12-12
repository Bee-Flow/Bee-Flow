/**
 * Access and privacy, a tab of the Roles area and the owner's alone (server: routes/studioWarehousePrivacy.mts):
 *
 *   Who reads what     the app's tables against its roles (AccessGrid), with View as (ViewAsPicker)
 *   Personal data      the register of personal columns, the scan and a decision per column (PersonalRegister)
 *   Erasure requests   one person found and erased from the loaded data, with a receipt (ErasureRequest)
 *
 * It lives here, beside Roles, Screen access and Row rules, so access is set in one place; the Tables
 * toolbar of the Data area and a model table's Access tab open it. The api objects are injectable (tests).
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import useTranslation from '@/hooks/useTranslation';
import { privacyApi as defaultPrivacyApi } from '@/api/studioWarehousePrivacy';
import type { PrivacyApi, ViewAsAnswer } from '@/api/studioWarehousePrivacy';
import { modelTablesApi } from '@/api/studioWarehouseModels';
import type { ModelTablesApi } from '@/api/studioWarehouseModels';
import AccessGrid from './AccessGrid';
import ErasureRequest from './ErasureRequest';
import PersonalRegister from './PersonalRegister';
import ViewAsPicker from './ViewAsPicker';

const MUTED = 'text-xs text-[var(--text-tertiary)]';
const H3 = 'text-sm font-semibold text-[var(--text-primary)]';

const privacyKey = (appId: string) => ['studio-privacy', appId];

export interface AccessPrivacyViewProps {
    appId: string;
    appName: string;
    /** Opens the Row rules tab on an app table and role. */
    onOpenAppRule: (tableId: string, roleKey: string) => void;
    disabled?: boolean;
    api?: PrivacyApi;
    modelsApi?: ModelTablesApi;
}

export default function AccessPrivacyView({ appId, appName, onOpenAppRule, disabled = false, api = defaultPrivacyApi, modelsApi = modelTablesApi }: AccessPrivacyViewProps) {
    const { t } = useTranslation();
    const q = useQuery({ queryKey: privacyKey(appId), queryFn: () => api.overview(appId), retry: false });
    const [viewAs, setViewAs] = useState<{ who: string; data: ViewAsAnswer } | null>(null);
    const reload = () => { void q.refetch(); setViewAs(null); };
    if (!q.data) return <p className={MUTED}>{q.isError ? t('studio_privacy.failed_read', 'Access and privacy could not be read.') : t('studio_privacy.loading', 'Reading…')}</p>;
    return (
        <div className="flex flex-col gap-6" data-testid="access-privacy">
            <section className="flex flex-col gap-2" aria-labelledby="privacy-access">
                <h3 id="privacy-access" className={H3}>{t('studio_privacy.access.title', 'Who reads what')}</h3>
                <p className={MUTED}>{t('studio_privacy.access.intro', 'Every table of the app against its roles. Click a cell to change it; you always read everything.')}</p>
                <ViewAsPicker appId={appId} api={api} grid={q.data.grid} t={t} answer={viewAs} onAnswer={setViewAs} />
                <AccessGrid appId={appId} grid={q.data.grid} modelsApi={modelsApi} t={t} disabled={disabled} viewAs={viewAs?.data ?? null} onOpenAppRule={onOpenAppRule} onChanged={reload} />
            </section>
            <section className="flex flex-col gap-2" aria-labelledby="privacy-register">
                <h3 id="privacy-register" className={H3}>{t('studio_privacy.register.title', 'Personal data in this app')}</h3>
                <p className={MUTED}>{t('studio_privacy.register.intro', 'A mark follows the column through every step and into the model tables made from it.')}</p>
                <PersonalRegister appId={appId} api={api} overview={q.data} t={t} disabled={disabled} onChanged={reload} />
            </section>
            <section className="flex flex-col gap-2" aria-labelledby="privacy-erasure">
                <h3 id="privacy-erasure" className={H3}>{t('studio_privacy.erasure.title', 'Erasure requests')}</h3>
                <ErasureRequest appId={appId} appName={appName} api={api} t={t} disabled={disabled} onErased={reload} />
            </section>
        </div>
    );
}
