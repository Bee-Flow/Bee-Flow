/**
 * An app-event trigger: which app, which of its events, and that event's
 * filter — the web's AppEventFields and its per-event filter forms
 * (triggerEditors.jsx, triggerFilters.jsx). The app picker names what each
 * app can trigger on before you commit to it, as the web's provider picker
 * does. Loading a catalog never chooses a source or changes a saved filter.
 */

import React from 'react';
import { View, type ViewStyle } from 'react-native';

import { useTranslation } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { SelectField, type SelectOption } from '@/features/flow-editor/components/fields';
import type { EventProvider, TriggerEvent } from '@/features/flow-editor/model/triggerCatalog';
import { Text } from '@/shared/ui';

import { say } from '../declarative/runtime';
import { Note } from '../shared/Note';
import { SpecFields } from '../shared/SpecFields';
import { Warn } from '../shared/Warn';
import type { StepEditorProps } from '../types';
import { eventSelection, pickEvent, pickProvider, providerLabel } from './appEvent';
import { filterFormFor } from './filters';

type Translate = ReturnType<typeof useTranslation>;

function providerOptions(sources: EventProvider[], provider: string, previous: EventProvider | null, t: Translate): SelectOption[] {
    const rows: SelectOption[] = sources.map((p) => ({
        value: p.id,
        label: p.label,
        description: p.events.map((e) => e.label).join(', '),
    }));
    if (provider && !sources.some((p) => p.id === provider)) {
        const name = providerLabel(provider, previous);
        rows.unshift({ value: provider, label: `${name} ${t('automations.trigger_editors.unavailable', '(not available)')}`, disabled: true });
    }
    return rows;
}

function eventOptions(events: TriggerEvent[], event: string, previous: TriggerEvent | undefined, t: Translate): SelectOption[] {
    const rows: SelectOption[] = events.map((e) => ({ value: e.id, label: e.label }));
    if (event && !rows.some((r) => r.value === event)) {
        rows.unshift({ value: event, label: `${previous?.label || event} ${t('automations.trigger_editors.unavailable', '(not available)')}`, disabled: true });
    }
    return rows;
}

export function AppEventFields(editor: StepEditorProps) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    const { draft, setMany, ctx } = editor;
    const { provider, event, sources, current, events, selected, previous } = eventSelection(ctx.catalog, draft);
    const form = selected ? filterFormFor(provider, event) : null;

    if (!provider && !sources.length) {
        return <Note>{t('automations.trigger_editors.no_sources', 'No event sources are available to you yet. Check your connections and app access.')}</Note>;
    }
    return (
        <>
            <SelectField
                label={t('automations.versions.setting.provider', 'App')}
                value={provider}
                options={providerOptions(sources, provider, current, t)}
                onChange={(next) => setMany(pickProvider(sources, next))}
                prompt={t('automations.form_builder_fields.choose_an_app', 'Choose an app…')}
                disabled={ctx.disabled}
                testID="trigger-app"
            />
            {provider && !current ? (
                <Warn>{t('automations.trigger_editors.unavailable_app', 'This app is unavailable. We kept your settings. Restore access or choose another app before going live.')}</Warn>
            ) : null}
            {provider ? (
                <SelectField
                    label={t('automation_editor.trigger.event', 'Event')}
                    value={event}
                    prompt={t('automations.trigger_editors.choose_event', 'Choose an event…')}
                    options={eventOptions(events, event, previous, t)}
                    onChange={(next) => setMany(pickEvent(next))}
                    disabled={ctx.disabled || !events.length}
                    testID="trigger-event"
                />
            ) : null}
            {current && event && !selected ? (
                <Warn>
                    {previous?.deliverability === 'connector'
                        ? t('automations.trigger_editors.connector_required', 'This event needs a connector that is unavailable. Choose another event to start runs.')
                        : t('automations.trigger_editors.unavailable_event', 'You cannot use this event right now. Check access or choose another event.')}
                </Warn>
            ) : null}
            {form ? (
                <View style={styles.filter} testID="trigger-filter">
                    <Text variant="caption" weight="semibold" tone="secondary">
                        {say(t, form.title)}
                    </Text>
                    <SpecFields editor={editor} fields={form.fields} />
                </View>
            ) : null}
        </>
    );
}

const makeStyles = (theme: Theme) => ({
    filter: {
        gap: theme.spacing.md,
        padding: theme.spacing.md,
        borderRadius: theme.radii.md,
        borderWidth: 1,
        borderColor: theme.colors.borderSubtle,
    } satisfies ViewStyle,
});
