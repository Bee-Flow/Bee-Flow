// The files of the person's own chats (GET /api/me/files): for each recent conversation the file fields of its
// messages, read in windows of the most recent conversations ("Also show files from older chats" asks for the next
// window). Each conversation's files become rows the way its chat lists them (chatFileList), so a row here has the
// same versions as the file panel beside that chat.
import { useInfiniteQuery } from '@tanstack/react-query';
import { fetchMyFiles } from '@/api/myFilesApi';
import { docKeys } from '../documentQueries';

export type { ChatFilesConversation } from '@/api/myFilesApi';

const chatFilesKey = [...docKeys.all, 'chat-files'] as const;

export function useChatFiles(enabled: boolean) {
    const query = useInfiniteQuery({
        queryKey: chatFilesKey,
        enabled,
        initialPageParam: null as string | null,
        queryFn: ({ pageParam }) => fetchMyFiles(pageParam),
        getNextPageParam: (last) => (last.more && last.before ? last.before : undefined),
        retry: false,
        staleTime: 30_000,
    });
    return {
        conversations: query.data?.pages.flatMap((p) => p.conversations) ?? [],
        loading: query.isPending && enabled,
        error: query.isError ? query.error : null,
        more: query.hasNextPage,
        loadingMore: query.isFetchingNextPage,
        loadOlder: () => { void query.fetchNextPage(); },
        retry: () => { void query.refetch(); },
    };
}
