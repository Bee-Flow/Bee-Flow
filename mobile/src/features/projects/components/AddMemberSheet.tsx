/**
 * Invite a person or a group into the project by typing a name — the web's
 * MemberInviteForm as a sheet. Offered to whoever may invite: the owner, and
 * editors while the project lets them (the server says so too).
 *
 * The search reads the project's own organisation (GET /principals, two
 * characters or more) and shows names only, never an e-mail address. A 403
 * from it means the caller may not invite here, and the sheet says to ask
 * the owner. Someone already on the project is not offered again.
 */

import React, { useState } from 'react';
import { View, type ViewStyle } from 'react-native';

import { ApiError } from '@/core/api/client';
import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { FormSheet } from '@/shared/patterns';
import { Button, OptionRow, Segmented, Text, TextField } from '@/shared/ui';

import { PRINCIPAL_MIN_CHARS } from '../api/endpoints';
import { useShareProject } from '../hooks/mutations';
import { useProjectPrincipals } from '../hooks/queries';
import type { Principal } from '../model/types';

type Role = 'viewer' | 'editor';

/** `type:id`, the key a member list and a search row share. */
export const principalKey = (p: { type: string; id: string }) => `${p.type}:${p.id}`;

/** The line under a group: how many people it holds, in the web's words. */
function principalDetail(p: Principal, t: TranslateFn): string | undefined {
    if (p.type !== 'group') return undefined;
    return p.memberCount != null
        ? t('automations.people.group_members', 'group · {n} people', { n: p.memberCount })
        : t('automations.people.group', 'group');
}

/** What the search says instead of rows: too short, still asking, nothing, or failed. */
function SearchState({ query, search }: { query: string; search: ReturnType<typeof useProjectPrincipals> }) {
    const t = useTranslation();
    if (query.trim().length < PRINCIPAL_MIN_CHARS) {
        return <Text tone="secondary">{t('project_home.members.type_more', 'Type at least {n} characters', { n: PRINCIPAL_MIN_CHARS })}</Text>;
    }
    if (search.isError) {
        return (
            <View>
                <Text tone="error">{t('project_members.search_failed', 'Could not search for people and groups.')}</Text>
                <Button label={t('project_home.retry', 'Try again')} variant="ghost" size="sm" onPress={() => void search.refetch()} />
            </View>
        );
    }
    if (!search.data) return <Text tone="secondary">{t('automations.people.loading', 'Loading people…')}</Text>;
    return null;
}

function useInvitePicker(projectId: string, taken: ReadonlySet<string>) {
    const [query, setQuery] = useState('');
    const [chosen, setChosen] = useState<Principal | null>(null);
    const search = useProjectPrincipals(projectId, query);
    const searching = query.trim().length >= PRINCIPAL_MIN_CHARS;
    const found = searching ? (search.data ?? []).filter((p) => !taken.has(principalKey(p))) : [];
    // The chosen one stays on screen while the search moves on.
    const rows = chosen && !found.some((p) => principalKey(p) === principalKey(chosen)) ? [chosen, ...found] : found;
    const refused = search.error instanceof ApiError && search.error.isForbidden;
    return { query, setQuery, chosen, setChosen, search, rows, refused, nothing: searching && search.data !== undefined && found.length === 0 };
}

export function AddMemberSheet({
    projectId,
    visible,
    taken,
    onClose,
}: {
    projectId: string;
    visible: boolean;
    /** `type:id` of everyone already on the project, the owner included. */
    taken: ReadonlySet<string>;
    onClose: () => void;
}) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    // A project is for working together: an invite lets the colleague take part unless Viewer is chosen.
    const [role, setRole] = useState<Role>('editor');
    const picker = useInvitePicker(projectId, taken);
    const share = useShareProject(projectId, { onSuccess: onClose });
    const { chosen } = picker;

    return (
        <FormSheet
            visible={visible}
            onClose={onClose}
            title={t('project_home.members.invite_title', 'Invite people')}
            submitLabel={t('project_home.members.invite', 'Invite')}
            canSubmit={Boolean(chosen) && !picker.refused}
            submitting={share.isPending}
            error={share.error}
            onSubmit={() => chosen && share.mutate({ sharedWithType: chosen.type, sharedWithId: chosen.id, permission: role })}
        >
            {picker.refused ? (
                <Text tone="secondary">{t('project_home.members.ask_owner', 'Ask the owner to invite people.')}</Text>
            ) : (
                <View style={styles.stack}>
                    <TextField
                        label={t('project_home.members.search_label', 'Search people and groups')}
                        value={picker.query}
                        onChangeText={picker.setQuery}
                        placeholder={t('project_home.members.search_placeholder', 'Type a name…')}
                        autoCorrect={false}
                        autoCapitalize="none"
                    />
                    <SearchState query={picker.query} search={picker.search} />
                    {picker.nothing && !chosen ? <Text tone="secondary">{t('automations.people.no_match', 'Nobody found')}</Text> : null}
                    {picker.rows.map((p) => (
                        <OptionRow
                            key={principalKey(p)}
                            label={p.name}
                            description={principalDetail(p, t)}
                            selected={chosen !== null && principalKey(chosen) === principalKey(p)}
                            onPress={() => picker.setChosen(p)}
                        />
                    ))}
                    <Text variant="label" tone="secondary">
                        {t('project_home.members.invite_role', 'Role for the invite')}
                    </Text>
                    <Segmented<Role>
                        value={role}
                        onChange={setRole}
                        fullWidth
                        options={[
                            { value: 'editor', label: t('project_members.invite_take_part', 'Editor') },
                            { value: 'viewer', label: t('project_members.invite_only_read', 'Viewer') },
                        ]}
                    />
                </View>
            )}
        </FormSheet>
    );
}

const makeStyles = (theme: Theme) => ({
    stack: { gap: theme.spacing.md } satisfies ViewStyle,
});
