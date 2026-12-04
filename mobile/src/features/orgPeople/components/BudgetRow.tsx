/**
 * An AI budget in euro, the web's BudgetEditor: the amount or "No limit", and a
 * sheet with one number field to change it. Empty means no limit; zero,
 * negative or not a number is refused with the web's sentence. Self-hosted
 * only (the caller decides): a cloud plan is budgeted by its subscription.
 */

import React, { useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { currency } from '@/features/usage';
import { FormSheet, useForm } from '@/shared/patterns';
import { SettingRow, TextField } from '@/shared/ui';

import { budgetAmount, costLimitToInput, parseCostLimitInput } from '../model/budget';

export interface BudgetRowProps {
    label: string;
    /** The stored amount in euro; null or absent is no limit. */
    value: number | null | undefined;
    /** Text after the amount, e.g. "/mo". */
    suffix?: string;
    hint?: string;
    onSave: (value: number | null) => Promise<void>;
    testID: string;
}

function BudgetSheet({ label, value, hint, onSave, visible, onClose, testID }: BudgetRowProps & { visible: boolean; onClose: () => void }) {
    const t = useTranslation();
    const initial = { amount: costLimitToInput(value) };
    const form = useForm({
        initial,
        validate: {
            amount: [
                (text: unknown) =>
                    parseCostLimitInput(String(text ?? '')) === undefined
                        ? t('admin_org.cost_limit_invalid', 'Enter a budget above zero, or leave the field empty.')
                        : null,
            ],
        },
        onSubmit: async ({ amount }) => {
            const saved = parseCostLimitInput(amount) ?? null;
            await onSave(saved);
            // The saved amount is the new baseline, so reopening starts clean.
            form.reset({ amount: costLimitToInput(saved) });
            onClose();
        },
    });
    const close = () => {
        form.reset(initial);
        onClose();
    };
    return (
        <FormSheet
            visible={visible}
            onClose={close}
            title={label}
            submitLabel={t('admin_org.budget_save', 'Save budget')}
            onSubmit={() => void form.submit()}
            submitting={form.submitting}
            canSubmit={form.canSubmit && form.dirty}
            error={form.submitError}
        >
            <TextField
                testID={`${testID}-input`}
                keyboardType="decimal-pad"
                placeholder={t('admin_org.cost_limit_placeholder', 'No limit')}
                hint={hint}
                {...form.field('amount')}
            />
        </FormSheet>
    );
}

export function BudgetRow(props: BudgetRowProps) {
    const t = useTranslation();
    const [editing, setEditing] = useState(false);
    const amount = budgetAmount(props.value);
    return (
        <>
            <SettingRow
                testID={props.testID}
                label={props.label}
                value={amount === null ? t('admin_org.cost_limit_placeholder', 'No limit') : `${currency(amount)}${props.suffix ?? ''}`}
                onPress={() => setEditing(true)}
            />
            <BudgetSheet {...props} visible={editing} onClose={() => setEditing(false)} />
        </>
    );
}
