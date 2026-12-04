import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PortalRoot } from '@/components/shared/portalRoot';
import AppFontFaces from './AppFontFaces';

// jsdom has no font loading API: each document gets a font set that records what is added to it.
class FakeFace {
    constructor(public family: string, public source: unknown) {}
    load() { return Promise.resolve(this); }
}

interface FakeDoc { fonts?: { add: (face: FakeFace) => void } }
const withFontSet = (doc: Document) => {
    const add = vi.fn();
    (doc as unknown as FakeDoc).fonts = { add };
    (doc.defaultView as unknown as { FontFace: typeof FakeFace }).FontFace = FakeFace;
    return add;
};

const design = (id: string) => ({ design: { fonts: { body: `asset:${id}` } } });
const transport = { appId: 'app_1', publicToken: null };

describe('AppFontFaces', () => {
    let frame: HTMLIFrameElement;
    beforeEach(() => {
        frame = document.createElement('iframe');
        document.body.appendChild(frame);
    });
    afterEach(() => {
        frame.remove();
        delete (document as unknown as FakeDoc).fonts;
    });

    it('registers an uploaded font on the document the app renders into, the device frame included', () => {
        const hostAdd = withFontSet(document);
        const frameAdd = withFontSet(frame.contentDocument as Document);
        render(
            <PortalRoot.Provider value={(frame.contentDocument as Document).body}>
                <AppFontFaces definition={design('inframe')} transport={transport} />
            </PortalRoot.Provider>,
        );
        expect(frameAdd).toHaveBeenCalledTimes(1);
        expect(frameAdd.mock.calls[0][0].family).toBe('app-font-inframe');
        expect(hostAdd).not.toHaveBeenCalled();
    });

    it('registers the same font again for the editor itself, which is another document', () => {
        const frameAdd = withFontSet(frame.contentDocument as Document);
        const hostAdd = withFontSet(document);
        render(
            <PortalRoot.Provider value={(frame.contentDocument as Document).body}>
                <AppFontFaces definition={design('twice')} transport={transport} />
            </PortalRoot.Provider>,
        );
        render(<AppFontFaces definition={design('twice')} transport={transport} />);
        expect(frameAdd).toHaveBeenCalledTimes(1);
        expect(hostAdd).toHaveBeenCalledTimes(1);
    });
});
