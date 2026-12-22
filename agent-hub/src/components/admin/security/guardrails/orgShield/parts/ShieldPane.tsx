import ActivityTab from '../activity/ActivityTab';
import type { ShieldEvidence } from '../activity/useShieldEvidence';
import ComplianceLink from '../overview/ComplianceLink';
import type { TypeErrorEntry } from '../ownData/OwnDataList';
import OwnDataTab from '../ownData/OwnDataTab';
import { builtInOnly } from '../ownData/ownDataModel';
import { SHIELD_PANE } from '../shieldLayout';
import ChecksTab from '../tabs/ChecksTab';
import DetectionTab from '../tabs/DetectionTab';
import type useOrgShield from '../useOrgShield';
import type { TranslateFn } from '@/hooks/useTranslation';
import CoworkShieldToggle from './CoworkShieldToggle';

type Shield = ReturnType<typeof useOrgShield>;

interface ShieldPaneProps {
    tab: string;
    shield: Shield;
    readOnly: boolean;
    evidence: ShieldEvidence | null;
    licence: { canTokenizePii: boolean; canUseWebSearchGuard: boolean; canUseCustomData: boolean; upgradeUrl?: string };
    t: TranslateFn;
    onGoTo: (id: string) => void;
    typeErrors: TypeErrorEntry[];
    activityVisited: boolean;
    activityOrgId: string | null;
}

/** Advanced controls and a persistent activity pane keep their existing deep links. */
export default function ShieldPane({
    tab, shield, readOnly, evidence, licence, t, onGoTo, typeErrors, activityVisited, activityOrgId,
}: ShieldPaneProps) {
    const { selectedOrgId: orgId, fields: f, categories, meta, guardStatus, toggleToolPiiCat, setToolPiiCats } = shield;
    const env = {
        hasEuModelsConfigured: shield.hasEuModelsConfigured,
        hasWebSearchEnabled: shield.hasWebSearchEnabled,
    };
    return (
        <div className={SHIELD_PANE}>
            {tab === 'settings' && meta.updatedAt && <div className="mt-5"><ComplianceLink {...meta} t={t} /></div>}
            {tab === 'detection' && (
                <DetectionTab f={f} categories={categories} readOnly={readOnly} licence={licence} evidence={evidence}
                    toggleToolPiiCat={toggleToolPiiCat} orgId={orgId} onGoTo={onGoTo} t={t} />
            )}
            {tab === 'owndata' && (
                <OwnDataTab f={f} orgId={orgId} licence={licence} guard={guardStatus} readOnly={readOnly}
                    typeErrors={typeErrors} toggleToolPiiCat={toggleToolPiiCat} setToolPiiCats={setToolPiiCats} t={t} />
            )}
            {(tab === 'processing' || tab === 'outbound') && (
                <ChecksTab step={tab} f={f} readOnly={readOnly} licence={licence} env={env} evidence={evidence} onGoTo={onGoTo} t={t} />
            )}
            {tab === 'processing' && orgId && <CoworkShieldToggle orgId={orgId} readOnly={readOnly} t={t} />}
            {activityVisited && (
                <ShieldActivity tab={tab} shield={shield} licence={licence} t={t} onGoTo={onGoTo} activityOrgId={activityOrgId} />
            )}
        </div>
    );
}


function ShieldActivity({ tab, shield, licence, t, onGoTo, activityOrgId }: Pick<
    ShieldPaneProps, 'tab' | 'shield' | 'licence' | 't' | 'onGoTo' | 'activityOrgId'
>) {
    const { saved, categories, capabilities } = shield;
    const visible = tab === 'activity';
    const toolHoldBack = saved?.enabled && licence.canUseWebSearchGuard ? {
        held: builtInOnly(saved.toolPiiPolicy?.external?.blockCategories).length,
        total: categories.length,
    } : null;
    return (
        <div hidden={!visible}>
            <ActivityTab
                t={t} shieldEnabled={saved?.enabled === true} licensed={capabilities.advanced_usage_monitoring}
                visible={visible} upgradeUrl={licence.upgradeUrl} onGoTo={onGoTo} orgId={activityOrgId}
                toolHoldBack={toolHoldBack}
            />
        </div>
    );
}
