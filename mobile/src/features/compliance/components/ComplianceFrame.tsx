import React, { type ReactNode } from 'react';

import { useTranslation } from '@/core/i18n';
import { EmptyState, LoadingState, Screen, ScreenHeader } from '@/shared/ui';

import type { ComplianceGate } from '../hooks/useComplianceAccess';

export interface ComplianceFrameProps {
    title: string;
    subtitle?: string;
    gate: ComplianceGate;
    actions?: ReactNode;
    children: ReactNode;
}

export function ComplianceFrame({ title, subtitle, gate, actions, children }: ComplianceFrameProps) {
    const t = useTranslation();
    if (!gate.open) {
        return (
            <Screen edges={['top', 'bottom']} inset>
                <ScreenHeader title={t('settings.title', 'Settings')} />
                {gate.access.state === 'pending' ? <LoadingState /> : (
                    <EmptyState icon="Lock" title={t('privacy_compliance.unavailable', 'This page is unavailable')} />
                )}
            </Screen>
        );
    }
    return (
        <Screen edges={['top', 'bottom']} inset>
            <ScreenHeader title={title} subtitle={subtitle} actions={actions} />
            {children}
        </Screen>
    );
}
