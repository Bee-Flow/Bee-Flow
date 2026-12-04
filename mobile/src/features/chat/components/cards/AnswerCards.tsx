/**
 * What an answer prepared or made, in the web's places around the text:
 * drafts and maps (it renders them above the words), then images — unless
 * they are album art for audio — audio, video and files, after the files the
 * images that went into them, and the fill-in form of a document the answer
 * filled in from a template.
 */

import React from 'react';

import { GeneratedImages } from '@/features/chat/components/message/GeneratedImages';
import { ImagesUsedRow } from '@/features/chat/components/message/ImagesUsedRow';
import { splitImagesUsedInFiles } from '@/features/chat/model/imagesUsed';
import type { ChatMessage } from '@/features/chat/model/types';

import { AudioCard } from './AudioCard';
import { DraftCards } from './DraftCards';
import { FileCard } from './FileCard';
import { MapEmbedCard } from './MapEmbedCard';
import { TemplateFillCard } from './TemplateFillCard';
import { VideoCard } from './VideoCard';

export function AnswerCards({ message }: { message: ChatMessage }) {
    const audio = message.audio ?? [];
    // Images that went into a file the answer built are material: folded after the file's card.
    const { shown, used } = splitImagesUsedInFiles(message);
    return (
        <>
            {message.drafts ? <DraftCards messageId={message.id} drafts={message.drafts} /> : null}
            {(message.maps ?? []).map((map, i) => (
                <MapEmbedCard key={`map-${i}`} map={map} />
            ))}
            {shown.length > 0 && audio.length === 0 ? <GeneratedImages images={shown} /> : null}
            {audio.map((file, i) => (
                <AudioCard key={`audio-${i}`} audio={file} />
            ))}
            {(message.video ?? []).map((file, i) => (
                <VideoCard key={`video-${i}`} video={file} />
            ))}
            {(message.files ?? []).map((file, i) => (
                <FileCard key={`file-${i}`} file={file} />
            ))}
            <ImagesUsedRow images={used} />
            <TemplateFillCard message={message} />
        </>
    );
}
