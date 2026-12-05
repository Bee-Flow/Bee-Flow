/**
 * One field of the fill-in form: its input (or, for a calculated total, what
 * it comes to), the line under its label, the template's suggestion, the
 * reason the server refused a value, and what belongs to it (FieldExtras):
 * the final check's remark, what Bee proposed from a source, who filled it in
 * or was asked, the notes on it.
 */

import React from 'react';
import { View } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles } from '@/core/theme/ThemeProvider';
import type { FillField } from '@/features/studioDocuments/api/fillReaders';
import { asParameter, calculatedValue, describeValue, isEmptyValue } from '@/features/studioDocuments/model/fill';
import { formatTotal } from '@/features/studioDocuments/model/values';
import { Button, Text } from '@/shared/ui';

import { FieldExtras, type FieldExtrasProps } from './FieldExtras';
import { makeEditorStyles } from '../editorStyles';
import { ValueInput } from '../ValueInput';

export interface FillFieldRowProps extends Omit<FieldExtrasProps, 'fieldKey'> {
    field: FillField;
    values: Record<string, unknown>;
    /** Counts the times a value was put in from outside: the input starts again from it. */
    epoch: number;
    issue?: string;
    readOnly: boolean;
    onChange: (key: string, value: unknown) => void;
    onSuggest: (key: string, value: unknown) => void;
}

function Calculated({ field, values }: { field: FillField; values: Record<string, unknown> }) {
    const t = useTranslation();
    const total = calculatedValue(field, values);
    return (
        <View>
            <Text variant="caption" tone="secondary">
                {field.label}
            </Text>
            <Text weight="semibold" testID={`fill-calculated-${field.key}`}>
                {total === null ? '—' : formatTotal(total)}
            </Text>
            <Text variant="caption" tone="tertiary">
                {t('doc_members.calculated_help', 'Worked out from the other fields: you do not fill this in.')}
            </Text>
        </View>
    );
}

export function FillFieldRow({ field, values, epoch, issue, readOnly, onChange, onSuggest, ...extras }: FillFieldRowProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeEditorStyles);
    if (field.calculate) return <Calculated field={field} values={values} />;
    const value = values[field.key];
    const required = field.required ? ` (${t('chat_templates.fields_required', 'required')})` : '';
    const suggestion = !readOnly && field.suggestion !== undefined && isEmptyValue(value) ? field.suggestion : undefined;
    const yes = t('chat_templates.fields_yes', 'Yes');
    const no = t('chat_templates.fields_no', 'No');
    return (
        <View style={styles.block} testID={`fill-field-${field.key}`}>
            <View pointerEvents={readOnly ? 'none' : 'auto'}>
                <ValueInput
                    key={`${field.key}:${epoch}`}
                    parameter={asParameter(field)}
                    label={`${field.label}${required}`}
                    value={value}
                    onChange={(next) => onChange(field.key, next)}
                />
            </View>
            {field.help ? (
                <Text variant="caption" tone="tertiary">
                    {field.help}
                </Text>
            ) : null}
            {suggestion !== undefined ? (
                <View style={styles.actions}>
                    <Text variant="caption" tone="secondary">
                        {`${t('chat_templates.fields_default', 'Used if left empty')}: ${describeValue(suggestion, yes, no)}`}
                    </Text>
                    <Button label={t('chat_templates.fields_accept', 'Accept')} size="sm" variant="secondary" onPress={() => onSuggest(field.key, suggestion)} />
                </View>
            ) : null}
            {issue ? (
                <Text variant="caption" tone="error">
                    {issue}
                </Text>
            ) : null}
            <FieldExtras fieldKey={field.key} readOnly={readOnly} {...extras} />
        </View>
    );
}
