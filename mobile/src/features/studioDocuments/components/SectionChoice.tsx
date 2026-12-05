/**
 * Whether one conditional section is in the document: by its rule (worked out
 * on the phone with the server's own rule, model/contract.ts), or always in
 * or out by the person's choice.
 */

import React from 'react';
import { View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { Badge, Segmented, Text } from '@/shared/ui';

import { evaluateCondition } from '../model/contract';
import { sectionStateLabel } from '../model/format';
import type { ContractSection } from '../model/types';

export type Choice = 'automatic' | 'include' | 'exclude';
const TONES = { included: 'success', excluded: 'neutral', unresolved: 'warning' } as const;

export interface SectionChoiceProps {
    section: ContractSection;
    choice: Choice;
    values: Record<string, unknown>;
    onChange: (c: Choice) => void;
}

export function SectionChoice({ section, choice, values, onChange }: SectionChoiceProps) {
    const t = useTranslation();
    const state = choice === 'include' ? 'included' : choice === 'exclude' ? 'excluded' : evaluateCondition(section.condition, values).state;
    return (
        <View>
            <Text variant="caption" tone="secondary">
                {section.title || section.id}
            </Text>
            <Segmented<Choice>
                options={[
                    { value: 'automatic', label: t('automations.line_color_panel.automatic', 'Automatic') },
                    { value: 'include', label: t('automations.document_fields.include', 'Include') },
                    { value: 'exclude', label: t('automations.document_fields.exclude', 'Exclude') },
                ]}
                value={choice}
                onChange={onChange}
                accessibilityLabel={section.title}
                fullWidth
            />
            <Badge label={sectionStateLabel(t, state)} tone={TONES[state]} />
        </View>
    );
}
