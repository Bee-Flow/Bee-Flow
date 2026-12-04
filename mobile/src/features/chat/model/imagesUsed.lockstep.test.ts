/** DIFFERENTIAL lockstep: which images went into a file, against the web's imagesUsedInFiles.ts, on the same turns. */

import { loadWebModule } from '@/shared/testing/webModule';

import { splitImagesUsedInFiles } from './imagesUsed';
import type { ChatImage, ChatMessage, ToolActivity } from './types';

const web = loadWebModule<{ splitImagesUsedInFiles: (msg: unknown) => { shown: unknown[]; used: unknown[] } }>(
    'components/chat/MessageItem/imagesUsedInFiles.ts',
);

const img = (name: string, extra: Partial<ChatImage> = {}): ChatImage => ({ mimeType: 'image/png', url: `/api/storage/images/${name}`, filename: name, ...extra });
const tool = (name: string, args: Record<string, unknown>, extra: Partial<ToolActivity> = {}): ToolActivity => ({ id: `${name}-${Math.random()}`, name, status: 'done', args, ...extra });
const deck = { kind: 'presentation', name: 'Deck.pptx' };

const TURNS: [string, Pick<ChatMessage, 'images' | 'files' | 'tools'>][] = [
    ['no file: every image is a result', { images: [img('a.png'), img('b.png')], files: [], tools: [] }],
    ['a file but no call on the message: every image is used', { images: [img('a.png')], files: [deck], tools: [] }],
    [
        'the file names one image by its address, the other stays a result',
        { images: [img('a.png'), img('b.png')], files: [deck], tools: [tool('create_presentation', { slides: [{ image: '/api/storage/images/a.png?x=1' }] })] },
    ],
    [
        'a used crop pulls its source in, by the name it gave',
        {
            images: [img('src.png'), img('crop-1.png'), img('other.png')],
            files: [{ name: 'Brief.docx' }],
            tools: [
                tool('generate_image', {}, { filename: 'src.png' }),
                tool('crop_image', { image: 'src.png' }, { filename: 'crop-1.png' }),
                tool('create_word_document', { images: ['crop-1.png'] }),
            ],
        },
    ],
    [
        'a crop that names no source was cut from the image made last before it, and a crop of a crop is used too',
        {
            images: [img('made.png'), img('c1.png'), img('c2.png')],
            files: [deck],
            tools: [
                tool('generate_image', {}, { filename: 'made.png' }),
                tool('crop_image', {}, { filename: 'c1.png' }),
                tool('crop_image', { image: 'c1.png' }, { filename: 'c2.png' }),
                tool('create_presentation', { cover: 'c2.png' }),
            ],
        },
    ],
    ['an image with a reference only', { images: [img('r.png', { url: undefined, ref: 'asset:r1' })], files: [deck], tools: [tool('create_document', { image: 'asset:r1' })] }],
    ['nothing to split', { images: [], files: [deck], tools: [] }],
];

describe('the images used in files match the web', () => {
    it.each(TURNS)('%s', (_label, turn) => {
        const theirs = web.splitImagesUsedInFiles({ images: turn.images, files: turn.files, toolHistory: turn.tools });
        expect(splitImagesUsedInFiles(turn)).toEqual(theirs);
    });

    it('splits the way the cases say', () => {
        const [, turn] = TURNS[2] as (typeof TURNS)[number];
        const split = splitImagesUsedInFiles(turn);
        expect(split.used.map((i) => i.filename)).toEqual(['a.png']);
        expect(split.shown.map((i) => i.filename)).toEqual(['b.png']);
    });
});
