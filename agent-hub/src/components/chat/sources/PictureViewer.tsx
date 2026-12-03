import { useMemo } from 'react';
import ImageGalleryViewer from '../MessageItem/ImageGalleryViewer';
import type { ChatImageItem } from './chatFileList';
import { openFileBeside } from '../sideFile/sideFileEvents';

/** A picture beside the chat, in the file panel, as a file opens there. False where no file panel took it. */
export function showPictureBeside(image: ChatImageItem, name: string): boolean {
    return openFileBeside({ name, picture: image.src });
}

/** The chat's pictures one at a time, large, from the one at `at` (null: closed), where no file panel takes them; it steps through all of them. */
export default function PictureViewer({ images, at, onAt }: { images: readonly ChatImageItem[]; at: number | null; onAt: (at: number | null) => void }) {
    const items = useMemo(() => images.map((image, index) => ({ img: { ...image.img, filename: image.img.filename || image.name || undefined }, src: image.src, index })), [images]);
    return <ImageGalleryViewer items={items} at={at} onAt={onAt} />;
}
