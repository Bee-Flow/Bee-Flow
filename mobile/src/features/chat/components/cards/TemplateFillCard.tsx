/**
 * The fill-in form under an answer in which the assistant filled in a
 * template with the person (the web's TemplateFillCard): one per document,
 * read off the turn's template-fill tool steps, each read from the server so
 * it shows what is stored now, edits in the form included.
 *
 * A conversation answers many times about the same document: only the newest
 * of those answers on screen carries the form (the web's FillSlot), the
 * earlier ones say it continues further down. One form per document, and one
 * read of it, however long the conversation gets.
 */

import { useRouter } from 'expo-router';
import React, { useEffect, useSyncExternalStore } from 'react';

import { useTranslation } from '@/core/i18n';
import type { ChatMessage } from '@/features/chat/model/types';
import { FillPanel, templateFillRefs } from '@/features/studioDocuments';
import { Text } from '@/shared/ui';

import { MediaCardFrame } from './MediaCardFrame';

/** Per document, the answers on screen that carry it, with their place in time. */
const slots = new Map<string, Map<string, number>>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
};

function register(documentId: string, messageId: string, at: number): () => void {
    const own = slots.get(documentId) ?? new Map<string, number>();
    slots.set(documentId, own.set(messageId, at));
    tell();
    return () => {
        own.delete(messageId);
        if (own.size === 0) slots.delete(documentId);
        tell();
    };
}

/** The newest answer on screen about this document; a turn still streaming has no time yet and is the newest. */
function newest(documentId: string): string | null {
    let best: [string, number] | null = null;
    for (const entry of slots.get(documentId) ?? []) if (!best || entry[1] > best[1] || (entry[1] === best[1] && entry[0] > best[0])) best = entry;
    return best?.[0] ?? null;
}

const timeOf = (message: ChatMessage): number => {
    const at = message.createdAt ? Date.parse(message.createdAt) : NaN;
    return Number.isFinite(at) ? at : Number.MAX_SAFE_INTEGER;
};

function FillSlot({ documentId, revision, message }: { documentId: string; revision: number; message: ChatMessage }) {
    const t = useTranslation();
    const router = useRouter();
    const at = timeOf(message);
    useEffect(() => register(documentId, message.id, at), [documentId, message.id, at]);
    const last = useSyncExternalStore(subscribe, () => newest(documentId));
    if (last === null) return null;
    if (last !== message.id) {
        return (
            <Text variant="caption" tone="tertiary">
                {t('chat_templates.form_continues', 'The form continues under a later answer')}
            </Text>
        );
    }
    return <FillPanel documentId={documentId} revision={revision} place="chat" onOpen={() => router.push(`/documents/${encodeURIComponent(documentId)}`)} />;
}

export function TemplateFillCard({ message }: { message: ChatMessage }) {
    const t = useTranslation();
    const fills = templateFillRefs(message.tools);
    if (fills.length === 0) return null;
    return (
        <>
            {fills.map((fill) => (
                <MediaCardFrame key={fill.documentId} icon="FileText" title={t('chat_templates.stage_fill', 'Fill in')}>
                    <FillSlot documentId={fill.documentId} revision={fill.revision} message={message} />
                </MediaCardFrame>
            ))}
        </>
    );
}
