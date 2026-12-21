import { describe, expect, it } from 'vitest';
import { MAX_IMAGE_BYTES, MAX_IMAGES_PER_TURN, restoredMessageFilter, transcriptImage } from './images';

describe('builder transcript images', () => {
    const png = 'data:image/png;base64,';
    const upload = { kind: 'image', dataUrl: png + 'AAAA', fromUser: true };
    it.each(['png', 'jpeg', 'webp', 'gif'])('keeps local %s images, including older unpadded screenshots', type => {
        const head = 'data:image/' + type + ';base64,';
        expect(transcriptImage(head + 'QQ==')).toBe(true);
        expect(transcriptImage(head + 'QQ')).toBe(true);
    });

    it('bounds individual images and the total size of each set of uploads', () => {
        const full = { ...upload, dataUrl: png + 'A'.repeat(Math.ceil(MAX_IMAGE_BYTES / 3) * 4 - 1) + '=' };
        expect(transcriptImage(full.dataUrl)).toBe(true);
        expect(transcriptImage(full.dataUrl.slice(0, -1) + 'A')).toBe(false);
        expect([full, full, full].filter(restoredMessageFilter())).toHaveLength(2);
    });

    it('applies the upload count per request and keeps assistant screenshots independent', () => {
        const items = Array.from({ length: MAX_IMAGES_PER_TURN + 1 }, () => upload);
        const shot = { ...upload, fromUser: false };
        const reply = { kind: 'reply' };
        expect([...items, shot, reply, upload].filter(restoredMessageFilter()))
            .toEqual([...items.slice(1), shot, reply, upload]);
    });
});
