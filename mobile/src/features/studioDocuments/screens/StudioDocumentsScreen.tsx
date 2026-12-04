/**
 * Documents — the web's Documents overview, natively: Bee Flow documents
 * (pages, sheets, presentations, designed documents, notebooks) and real files
 * (Word, Excel, PowerPoint, PDF, pictures) in one list, narrowed by whose they
 * are and one type chip, with a server-side search. The library views
 * (documents, templates, reusable sections) stay. A row opens where it
 * belongs (model/openRoute); its overflow asks Bee, downloads, duplicates or
 * archives it; "+" starts a document, adds a file or a photo from the phone,
 * or an empty Office file in a chat. Files from chats and connected folders
 * are a tap away. Folders, bulk moves and categories stay on the web.
 */

import { useRouter } from 'expo-router';
import React, { createContext, useContext, useState } from 'react';
import { StyleSheet, View, type ListRenderItem } from 'react-native';

import { useCurrentUser } from '@/core/auth/AuthProvider';
import { useLocale, useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { QueryList } from '@/shared/patterns';
import { Button, Icon, IconButton, Screen, ScreenHeader } from '@/shared/ui';

import { AddMenu } from '../components/AddMenu';
import { DocumentRow } from '../components/DocumentRow';
import { LibraryFilters } from '../components/LibraryFilters';
import { NewDocumentSheet } from '../components/NewDocumentSheet';
import { RowActions } from '../components/RowActions';
import { useCreateStudioDocument } from '../hooks/mutations';
import { useStudioDocumentPages } from '../hooks/queries';
import { useDebounced } from '../hooks/useDebounced';
import { useLibraryAdd } from '../hooks/useLibraryAdd';
import { createRequestFor, type StarterChoice } from '../model/create';
import type { Family } from '../model/families';
import { documentRoute } from '../model/openRoute';
import type { DocKind, Place, StudioDocumentRow } from '../model/types';

const styles = StyleSheet.create({ links: { flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingBottom: 8 } });

interface RowHandlers {
    me: string | null;
    open: (row: StudioDocumentRow) => void;
    more: (row: StudioDocumentRow) => void;
}
const RowContext = createContext<RowHandlers>({ me: null, open: () => undefined, more: () => undefined });

function ContextRow({ row }: { row: StudioDocumentRow }) {
    const { me, open, more } = useContext(RowContext);
    return <DocumentRow row={row} me={me} onOpen={open} onMore={more} />;
}
const renderRow: ListRenderItem<StudioDocumentRow> = ({ item }) => <ContextRow row={item} />;
const keyOf = (row: StudioDocumentRow) => row.id;

function useLibraryFilters() {
    const [kind, setKind] = useState<DocKind>('document');
    const [place, setPlace] = useState<Place>('all');
    const [family, setFamily] = useState<Family | null>(null);
    const [search, setSearch] = useState('');
    const query = useDebounced(search);
    return { kind, setKind, place, setPlace, family, setFamily, search, setSearch, filters: { kind, place, family, query } };
}

/** Files from the person's chats and their connected folders: the other places the web overview lists. */
function OtherPlaces() {
    const t = useTranslation();
    const router = useRouter();
    return (
        <View style={styles.links}>
            <Button label={t('mobile.studio_documents.chat_files', 'From my chats')} iconName="MessagesSquare" size="sm" variant="secondary" onPress={() => router.push('/documents/chat-files')} />
            <Button label={t('mobile.studio_documents.folders', 'Connected folders')} iconName="FolderOpen" size="sm" variant="secondary" onPress={() => router.push('/documents/folders')} />
        </View>
    );
}

function useNewDocument(kind: DocKind, startOpen: boolean) {
    const t = useTranslation();
    const { locale } = useLocale();
    const router = useRouter();
    const [open, setOpen] = useState(startOpen);
    const create = useCreateStudioDocument({
        onSuccess: (doc) => {
            setOpen(false);
            if (doc) router.push(`/documents/${doc.id}`);
        },
    });
    const pick = (choice: StarterChoice) => {
        const names = {
            page: t('documents.untitled', 'Untitled document'),
            deck: t('mobile.studio_documents.untitled_presentation', 'Untitled presentation'),
        };
        create.mutate(createRequestFor(choice, { kind, locale }, names));
    };
    return { open, setOpen, pick, create, locale };
}

/** `startCreating` opens the starter gallery at once: the Studio New menu's `/documents?new=1`. */
export function StudioDocumentsScreen({ startCreating }: { startCreating?: boolean }) {
    const t = useTranslation();
    const theme = useTheme();
    const router = useRouter();
    const library = useLibraryFilters();
    const pages = useStudioDocumentPages(library.filters);
    const creator = useNewDocument(library.kind, startCreating === true);
    const add = useLibraryAdd();
    const [adding, setAdding] = useState(false);
    const [menuFor, setMenuFor] = useState<StudioDocumentRow | null>(null);
    const handlers: RowHandlers = { me: useCurrentUser().id, open: (row) => router.push(documentRoute(row)), more: setMenuFor };
    const plus = () => (library.kind === 'document' ? setAdding(true) : creator.setOpen(true));

    return (
        <Screen edges={['top', 'bottom']}>
            <ScreenHeader
                title={t('documents.title', 'Documents')}
                subtitle={t('mobile.studio_documents.subtitle', 'Documents and presentations. Design once. Adapt to every customer.')}
                actions={
                    <IconButton
                        icon={<Icon name="Plus" size={20} color={theme.colors.textPrimary} />}
                        accessibilityLabel={t('mobile.studio_documents.add_title', 'Add to Documents')}
                        onPress={plus}
                    />
                }
            />
            <LibraryFilters
                kind={library.kind}
                onKind={library.setKind}
                place={library.place}
                onPlace={library.setPlace}
                family={library.family}
                onFamily={library.setFamily}
            />
            {library.kind === 'document' ? <OtherPlaces /> : null}
            <RowContext.Provider value={handlers}>
                <QueryList
                    query={{ ...pages, data: pages.rows }}
                    keyExtractor={keyOf}
                    renderItem={renderRow}
                    search={{ placeholder: t('mobile.studio_documents.search', 'Search documents…'), value: library.search, onChange: library.setSearch }}
                    listProps={{ onEndReached: () => void (pages.hasNextPage && !pages.isFetchingNextPage && pages.fetchNextPage()), onEndReachedThreshold: 0.5 }}
                    empty={{
                        icon: 'FileText',
                        title: t('documents.empty_title', 'No documents yet'),
                        message: t('mobile.studio_documents.empty', 'No documents here yet. Start from a template or create your own.'),
                        actionLabel: t('documents.new', 'New document'),
                        onAction: () => creator.setOpen(true),
                    }}
                    noMatch={{ title: t('mobile.studio_documents.no_match', 'No document matches that'), clearLabel: t('automations.mapping.clear_search', 'Clear search') }}
                />
            </RowContext.Provider>
            <NewDocumentSheet
                visible={creator.open}
                locale={creator.locale}
                busy={creator.create.isPending}
                error={creator.create.error}
                onClose={() => creator.setOpen(false)}
                onPick={creator.pick}
            />
            <AddMenu visible={adding} onClose={() => setAdding(false)} onNewDocument={() => creator.setOpen(true)} add={add} />
            <RowActions row={menuFor} onClose={() => setMenuFor(null)} onOpen={handlers.open} />
        </Screen>
    );
}
