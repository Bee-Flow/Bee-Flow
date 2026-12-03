import { describe, it, expect } from 'vitest';
import { splitImagesUsedInFiles } from './imagesUsedInFiles';
import { galleryLayout } from './imageGallery';

const deck = { kind: 'presentation', name: 'History.pptx', url: '/api/storage/file/u/p/h.pptx' };
const sheet = { url: '/api/storage/file/u/img/sheet.png', ref: 'asset:sheet', filename: 'sheet.png' };
const crops = Array.from({ length: 9 }, (_, i) => ({ url: `/api/storage/file/u/img/c${i}.webp`, ref: `asset:c${i}`, filename: `c${i}.webp` }));

describe('the gallery layout', () => {
    it('one image is shown as it is', () => {
        expect(galleryLayout(1)).toEqual({ mode: 'single' });
    });

    it('three images are equal tiles side by side, four a grid of two by two', () => {
        expect(galleryLayout(3)).toEqual({ mode: 'grid', columns: 3 });
        expect(galleryLayout(4)).toEqual({ mode: 'grid', columns: 2 });
    });

    it('ten images are a row of five thumbnails and a "+5" tile', () => {
        expect(galleryLayout(10)).toEqual({ mode: 'strip', shown: 5, more: 5 });
        expect(galleryLayout(6)).toEqual({ mode: 'strip', shown: 6, more: 0 });
    });
});

describe('which images went into the file the answer built', () => {
    it('without a deck or a document every image is a result', () => {
        const split = splitImagesUsedInFiles({ images: [sheet, ...crops], files: [{ kind: 'spreadsheet', name: 'a.xlsx' }] });
        expect(split.shown).toHaveLength(10);
        expect(split.used).toHaveLength(0);
    });

    it('a deck whose call is not on the message: every image of the turn counts as used', () => {
        const split = splitImagesUsedInFiles({ images: [sheet, ...crops], files: [deck] });
        expect(split.used).toHaveLength(10);
        expect(split.shown).toHaveLength(0);
    });

    it('the deck names the crops it placed; the sheet they were cut from is used too, an unrelated image is not', () => {
        const other = { url: '/api/storage/file/u/img/cat.png', ref: 'asset:cat', filename: 'cat.png' };
        const toolHistory = [
            { name: 'generate_image', args: { prompt: 'a 3x3 sheet' }, filename: 'sheet.png' },
            ...crops.map((c) => ({ name: 'crop_image', args: { image: 'asset:sheet' }, filename: c.filename })),
            { name: 'generate_image', args: { prompt: 'a cat' }, filename: 'cat.png' },
            { name: 'create_presentation', args: { title: 'History', slides: crops.map((c, i) => ({ title: `s${i}`, image: `https://bee.example${c.url}` })) } },
        ];
        const split = splitImagesUsedInFiles({ images: [sheet, ...crops, other], files: [deck], toolHistory });
        expect(split.used.map((i) => i.filename)).toEqual(['sheet.png', ...crops.map((c) => c.filename)]);
        expect(split.shown.map((i) => i.filename)).toEqual(['cat.png']);
    });

    it('a crop that names no source was cut from the image made just before it, so that sheet is used too', () => {
        const toolHistory = [
            { name: 'generate_image', args: { prompt: 'a 2x2 sheet' }, filename: 'sheet.png' },
            ...crops.slice(0, 4).map((c) => ({ name: 'crop_image', args: { region: { left: 0, top: 0, width: 50, height: 50 } }, filename: c.filename })),
            { name: 'create_presentation', args: { title: 'History', slides: crops.slice(0, 4).map((c, i) => ({ title: `s${i}`, image: { url: c.url } })) } },
        ];
        const split = splitImagesUsedInFiles({ images: [sheet, ...crops.slice(0, 4)], files: [deck], toolHistory });
        expect(split.shown).toHaveLength(0);
        expect(split.used).toHaveLength(5);
    });

    it('a crop that names its source in a way no image goes by still counts the sheet made before it', () => {
        const toolHistory = [
            { name: 'generate_image', args: { prompt: 'a 3x3 sheet' }, filename: 'sheet.png' },
            ...crops.map((c) => ({ name: 'crop_image', args: { image: 'asset:img_unknown_handle' }, filename: c.filename })),
            { name: 'create_presentation', args: { title: 'History', slides: crops.map((c, i) => ({ title: `s${i}`, image: { url: c.url } })) } },
        ];
        const split = splitImagesUsedInFiles({ images: [sheet, ...crops], files: [deck], toolHistory });
        expect(split.shown).toHaveLength(0);
        expect(split.used).toHaveLength(10);
    });
});
