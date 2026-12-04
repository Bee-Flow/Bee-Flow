/**
 * Adoption per person (the web's PeopleTable). Rows are pseudonymous until the
 * admin reveals the names (one tap, recorded in the access audit log by the
 * server before it answers); a reveal the log could not record shows nothing
 * at all.
 */

import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTranslation, type TranslateFn } from '@/core/i18n';
import { useThemedStyles, type Theme } from '@/core/theme/ThemeProvider';
import { Button, FilterPills, Group, ListRow, NoteRow, SearchField, Text } from '@/shared/ui';

import { RevealBanner } from './RevealBanner';
import { adoptionRevealCopy } from './revealCopy';
import type { AdoptionPeopleView, AdoptionPerson } from '../model/adoptionTypes';
import { areaLabel } from '../model/areas';
import { fAgo, fInt, fMoney } from '../model/format';
import { PEOPLE_PAGE_SIZE, builtLine, roleLabel, statusLabel, visibleRows, type SortKey } from '../model/people';

export interface AdoptionPeopleProps {
    view: AdoptionPeopleView | null;
    loading: boolean;
    revealed: boolean;
    /** The reveal was refused because the access audit log could not record it. */
    auditFailed: boolean;
    revealedAt: number | null;
    scope: string;
    currency: string;
    showCalls: boolean;
    hasMore: boolean;
    onLoadMore: () => void;
    onReveal: () => void;
    onHide: () => void;
}

function PersonRow({ p, currency, showCalls, t }: { p: AdoptionPerson; currency: string; showCalls: boolean; t: TranslateFn }) {
    const seen = `${fAgo(p.lastSeenAt, t)} · ${statusLabel(p.status, t)}`;
    const facts = [
        roleLabel(p.role, t),
        p.groups.join(', ') || null,
        showCalls && p.calls != null ? t('adoption.areas_calls', '{n} calls', { n: fInt(p.calls) }) : null,
        p.areas.length ? p.areas.map((a) => areaLabel(a, t)).join(', ') : null,
        builtLine(p, t) === '—' ? null : builtLine(p, t),
    ].filter(Boolean);
    return (
        <ListRow
            testID={`person-${p.id}`}
            title={p.name}
            subtitle={`${seen}\n${facts.join(' · ')}`}
            meta={fMoney(p.cost, currency)}
            wrapTitle
        />
    );
}

function Controls({ query, onQuery, sort, onSort, inactiveOnly, onInactive, inactiveCount }: {
    query: string;
    onQuery: (v: string) => void;
    sort: SortKey;
    onSort: (v: SortKey) => void;
    inactiveOnly: boolean;
    onInactive: (v: boolean) => void;
    inactiveCount: number;
}) {
    const t = useTranslation();
    const styles = useThemedStyles(makeStyles);
    return (
        <View style={styles.controls}>
            <SearchField value={query} onChangeText={onQuery} placeholder={t('adoption.people_search', 'Search people')} />
            <FilterPills
                value={sort}
                onChange={onSort}
                scroll
                testID="people-sort"
                accessibilityLabel={t('adoption.people_sort', 'Sort')}
                options={[
                    { value: 'cost', label: t('adoption.people_sort_cost', 'AI cost, high to low') },
                    { value: 'seen', label: t('adoption.people_sort_seen', 'Last seen, oldest first') },
                    { value: 'built', label: t('adoption.people_sort_built', 'Things built') },
                    { value: 'name', label: t('adoption.people_sort_name', 'Name') },
                ]}
            />
            <Button
                label={t('adoption.people_inactive', 'Not yet active · {n}', { n: fInt(inactiveCount) })}
                variant={inactiveOnly ? 'primary' : 'secondary'}
                size="sm"
                onPress={() => onInactive(!inactiveOnly)}
                testID="people-inactive"
            />
        </View>
    );
}

/** The list's own state: search, sort, the inactive filter and how many rows are shown. */
function usePeopleList(props: AdoptionPeopleProps) {
    const [query, setQuery] = useState('');
    const [sort, setSort] = useState<SortKey>('cost');
    const [inactiveOnly, setInactiveOnly] = useState(false);
    const [shown, setShown] = useState(PEOPLE_PAGE_SIZE);
    // A hidden read never shows a revealed answer.
    const view = !props.revealed && props.view?.reveal ? null : props.view;
    const all = props.auditFailed ? [] : (view?.people ?? []);
    const inactive = all.filter((p) => p.status !== 'ai_active');
    const rows = visibleRows(inactiveOnly ? inactive : all, query, sort);
    const more = () => {
        setShown((n) => n + PEOPLE_PAGE_SIZE);
        if (shown + PEOPLE_PAGE_SIZE >= rows.length && props.hasMore) props.onLoadMore();
    };
    return { view, all, inactive, rows, shown, hidden: Math.max(0, rows.length - shown), more, query, setQuery, sort, setSort, inactiveOnly, setInactiveOnly };
}

function PeopleGroup({ props, list }: { props: AdoptionPeopleProps; list: ReturnType<typeof usePeopleList> }) {
    const t = useTranslation();
    const empty = props.auditFailed
        ? t('adoption.people_nothing_shown', 'Nothing is shown.')
        : list.rows.length === 0
          ? props.loading ? t('adoption.loading', 'Loading…') : t('adoption.people_empty', 'No members match.')
          : null;
    return (
        <Group title={`${t('adoption.people_title', 'People')} · ${fInt(list.view?.total ?? list.all.length)}`}>
            {empty ? (
                <NoteRow>
                    <Text variant="caption" tone="tertiary">{empty}</Text>
                </NoteRow>
            ) : null}
            {list.rows.slice(0, list.shown).map((p) => (
                <PersonRow key={p.id} p={p} currency={props.currency} showCalls={props.showCalls} t={t} />
            ))}
            {list.hidden > 0 || (props.hasMore && list.rows.length > 0) ? (
                <Button
                    label={t('adoption.show_more', 'Show more ({n} remaining)', { n: list.hidden })}
                    variant="ghost"
                    onPress={list.more}
                    testID="people-more"
                />
            ) : null}
        </Group>
    );
}

export function AdoptionPeople(props: AdoptionPeopleProps) {
    const t = useTranslation();
    const list = usePeopleList(props);
    return (
        <>
            <RevealBanner
                revealed={props.revealed}
                shown={Boolean(list.view?.reveal)}
                auditFailed={props.auditFailed}
                loading={props.loading}
                copy={adoptionRevealCopy(t, props.revealedAt, props.scope)}
                onReveal={props.onReveal}
                onHide={props.onHide}
            />
            {props.auditFailed ? null : (
                <Controls
                    query={list.query}
                    onQuery={list.setQuery}
                    sort={list.sort}
                    onSort={list.setSort}
                    inactiveOnly={list.inactiveOnly}
                    onInactive={list.setInactiveOnly}
                    inactiveCount={list.inactive.length}
                />
            )}
            <PeopleGroup props={props} list={list} />
        </>
    );
}

const makeStyles = (theme: Theme) =>
    StyleSheet.create({
        controls: { gap: theme.spacing.sm, paddingHorizontal: theme.spacing.lg },
    });
