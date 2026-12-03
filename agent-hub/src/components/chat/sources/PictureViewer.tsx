import { useMemo } from 'react';
import ImageGalleryViewer from '../MessageItem/ImageGalleryViewer';
import type { ChatImageItem } from './chatFileList';

/** The chat's pictures one at a time, large, from the one at `at` (null: closed); it steps through all of them. */
export default function PictureViewer({ images, at, onAt }: { images: readonly ChatImageItem[]; at: number | null; onAt: (at: number | null) => void }) {
    const items = useMemo(() => images.map((image, index) => ({ img: { ...image.img, filename: image.img.filename || image.name || undefined }, src: image.src, index })), [images]);
    return <ImageGalleryViewer items={items} at={at} onAt={onAt} />;
}
