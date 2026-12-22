import React from 'react';

import { useTranslation } from '@/core/i18n';
import { EmptyState, ErrorState, LoadingState } from '@/shared/ui';

import { ComplianceFrame } from './ComplianceFrame';
import { useControls } from '../hooks/queries';
import type { ComplianceGate } from '../hooks/useComplianceAccess';
import { canOpenSection, pausedSection, requiredFramework } from '../model/sectionAccess';

interface Props {
    id: string;
    gate: ComplianceGate;
    children: React.ReactNode;
}

/** Check direct links before mounting a register, its queries or its actions. */
export function SectionAvailability({ id, gate, children }: Props) {
    const t = useTranslation();
    const required = requiredFramework(id);
    const controls = useControls(required && gate.open ? gate.organizationId : null);
    if (!gate.open || !required || !gate.organizationId) return children;
    const data = controls.data ?? null;
    let message: React.ReactNode;
    if (controls.isError) message = <ErrorState error={controls.error} onRetry={() => void controls.refetch()} />;
    else if (!data) message = <LoadingState />;
    else if (!canOpenSection(id, data)) message = (
        <EmptyState icon="Lock" title={t('privacy_compliance.not_in_plan', 'Not included in this plan')} />
    );
    else if (pausedSection(id, data)) message = (
        <EmptyState icon="Scale" title={data.enabled
            ? t('privacy_compliance.framework_paused_label', 'Framework paused')
            : t('compliance.controls_off', 'Checks paused')} />
    );
    else return children;
    return (
        <ComplianceFrame title={t('settings.compliance', 'Compliance')} gate={gate}>
            {message}
        </ComplianceFrame>
    );
}
