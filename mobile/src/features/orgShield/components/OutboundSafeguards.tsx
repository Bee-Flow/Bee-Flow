import React, { useRef, useState } from 'react';

import { useTranslation } from '@/core/i18n';
import { Button, Group, SettingRow, Sheet, TagInput, ToggleRow, type TagInputHandle } from '@/shared/ui';

import { CategoryToggles } from './CategoryToggles';
import type { Lock } from '../hooks/useShieldLicence';
import { toggleId } from '../model/fields';
import { namedChoices, validHostname } from '../model/safeguards';
import type { ShieldDoc, ShieldFields } from '../model/types';

interface ChoicesProps {
    values: string[];
    onChange: (ids: string[]) => void;
}

function TrustedHosts({ values, onChange }: ChoicesProps) {
    const t = useTranslation();
    const [open, setOpen] = useState(false);
    const input = useRef<TagInputHandle>(null);
    const title = t('privacy_compliance.trusted_title', 'Trusted model hosts');
    const close = () => setOpen(false);
    const done = () => {
        if (input.current?.commit() !== false) close();
    };
    const validate = (host: string) => {
        if (values.length >= 50) return t('privacy_compliance.trusted_many', 'You can add up to 50 hosts.');
        if (!validHostname(host)) return t('privacy_compliance.trusted_invalid', 'Use a full hostname with an optional port. URLs, wildcards and public suffixes are not allowed.');
        return null;
    };
    return (
        <>
            <SettingRow label={title} value={String(values.length)} onPress={() => setOpen(true)} testID="open-trusted" />
            <Sheet visible={open} onClose={close} title={title} subtitle={t('privacy_compliance.trusted_hint', 'External-only checks skip these hosts and their subdomains on the same port. Checking all models still includes them.')}
                footer={<Button label={t('common.close', 'Close')} onPress={done} fullWidth />}>
                <TagInput
                    ref={input}
                    values={values}
                    label={t('privacy_compliance.trusted_value', 'Model hostname')}
                    onChange={onChange}
                    normalize={(value) => value.trim().toLowerCase()}
                    validate={validate}
                    keyboardType="url"
                    testID="trusted-host"
                />
            </Sheet>
        </>
    );
}

function SearchCategories({ values, onChange, types }: ChoicesProps & { types: unknown }) {
    const t = useTranslation();
    const [open, setOpen] = useState(false);
    const close = () => setOpen(false);
    const title = t('privacy_compliance.search_title', 'Search categories');
    const ownTypes = namedChoices(types);
    const toggle = (id: string, on: boolean) => onChange(toggleId(values, id, on));
    const summary = values.length ? t('privacy_compliance.search_count', '{n} selected', { n: values.length }) : t('privacy_compliance.search_using', 'Same as detection');
    return (
        <>
            <SettingRow label={title} value={summary} onPress={() => setOpen(true)} testID="open-search-categories" />
            <Sheet visible={open} onClose={close} title={title} subtitle={t('privacy_compliance.search_help', 'Choose the data types to keep out of web searches and additional agent tool calls. An empty list follows the detection categories.')} tall
                footer={<Button label={t('common.close', 'Close')} onPress={close} fullWidth />}>
                <Button label={t('privacy_compliance.search_default', 'Use detection categories')} onPress={() => onChange([])} disabled={!values.length} variant="ghost" testID="search-reset" />
                {ownTypes.length ? (
                    <Group title={t('privacy_compliance.search_custom', 'Your own data types')}>
                        {ownTypes.map(({ id, name }) => (
                            <ToggleRow key={id} label={name} value={values.includes(id)}
                                onValueChange={(on) => toggle(id, on)} testID={`search-own-${id}`} />
                        ))}
                    </Group>
                ) : null}
                <CategoryToggles selected={values} onToggle={toggle} testPrefix="search" />
            </Sheet>
        </>
    );
}

interface Props {
    doc: ShieldDoc;
    fields: ShieldFields;
    set: (changes: Partial<ShieldFields>) => void;
    webGuard: Lock;
    customTypes: Lock;
}

export function OutboundSafeguards({ doc, fields, set, webGuard, customTypes }: Props) {
    const t = useTranslation();
    return (
        <Group>
            <TrustedHosts values={fields.dlpAllowlistedHosts} onChange={(dlpAllowlistedHosts) => set({ dlpAllowlistedHosts })} />
            {webGuard.open ? (
                <SearchCategories
                    values={fields.webSearchGuardPiiCategories}
                    onChange={(webSearchGuardPiiCategories) => set({ webSearchGuardPiiCategories })}
                    types={customTypes.open ? doc.raw.customDataTypes : undefined}
                />
            ) : (
                <SettingRow label={t('privacy_compliance.search_title', 'Search categories')} value={webGuard.hint ?? ''} disabled testID="search-restricted" />
            )}
        </Group>
    );
}
