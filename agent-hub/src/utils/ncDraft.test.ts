import { describe, expect, it } from 'vitest';
import { resolveNcDraftSurface } from './ncDraft';

const origin = 'https://cloud.example';
const route = '/apps/app_api/embedded/bee_flow/main';

function embedded(src = '/exapps/bee_flow/#ncLang=nl') {
    const top = { location: { origin } };
    const frame = document.createElement('iframe');
    frame.src = src;
    const marked = document.createElement('iframe');
    marked.dataset.onespaceBeeFlow = 'true';
    const host = document.createElement('div');
    const root = document.createElement('div');
    root.append(host);
    host.id = 'content';
    host.append(frame);
    const page = {
        parent: top, frameElement: marked, document: root,
        location: { origin, pathname: route, search: '' },
    };
    const client = { parent: page, top, frameElement: frame, location: { origin } } as unknown as Window;
    return { client, page, frame, marked, top };
}

describe('Nextcloud draft source', () => {
    it('opts into the small panel only on the verified outer frame and an exact version match', () => {
        const { client, marked, frame } = embedded();
        frame.dataset.onespaceBeeUi = 'compact-v1';
        expect(resolveNcDraftSurface(client)).toMatchObject({ kind: 'onespace', compact: false });
        marked.dataset.onespaceBeeUi = 'compact-v2';
        expect(resolveNcDraftSurface(client)).toMatchObject({ kind: 'onespace', compact: false });
        marked.dataset.onespaceBeeUi = 'compact-v1';
        expect(resolveNcDraftSurface(client)).toMatchObject({ kind: 'onespace', compact: true });
        marked.removeAttribute('data-onespace-bee-flow');
        expect(resolveNcDraftSurface(client)).toBeNull();
    });

    it.each(['/exapps/bee_flow/', '/index.php/exapps/bee_flow/#ncLang=fr', '/cloud/apps/app_api/proxy/bee_flow/index.html'])(
        'allows the marked, same-origin panel for %s', src => {
            const { client, page, top, frame } = embedded(src);
            page.location.pathname = '/cloud/index.php' + route + '/';
            const surface = resolveNcDraftSurface(client);
            expect(surface?.kind).toBe('onespace');
            expect(surface?.frame).toBe(frame);
            expect(surface?.kind === 'onespace' && surface.top).toBe(top);
        });

    it.each(['/exapps/another_app/', '/exapps/bee_flow/other', '/exapps/bee_flow/?ncPath=/app/projects', 'https://elsewhere.example/exapps/bee_flow/'])(
        'ignores another target or a deep link %s', src => {
            expect(resolveNcDraftSurface(embedded(src).client)).toBeNull();
        });

    it('requires the real connector route, its own embedded frame and the immediate outer panel', () => {
        const { page, marked, client, frame, top } = embedded();
        for (const path of ['/apps/onespace/', route + '/other', route + '2']) {
            page.location.pathname = path;
            expect(resolveNcDraftSurface(client)).toBeNull();
        }
        page.location.pathname = route;
        page.location.search = '?path=/app/agents';
        expect(resolveNcDraftSurface(client)).toBeNull();
        page.location.search = '';
        marked.removeAttribute('data-onespace-bee-flow');
        expect(resolveNcDraftSurface(client)).toBeNull();
        marked.dataset.onespaceBeeFlow = 'true';
        page.parent = { location: { origin } };
        expect(resolveNcDraftSurface(client)).toBeNull();
        page.parent = top;
        frame.remove();
        expect(resolveNcDraftSurface(client)).toBeNull();
    });

    it('refuses inaccessible or different ancestors', () => {
        const { client, top, page } = embedded();
        top.location.origin = 'https://external.example';
        expect(resolveNcDraftSurface(client)).toBeNull();
        top.location.origin = origin;
        page.location.origin = 'https://external.example';
        expect(resolveNcDraftSurface(client)).toBeNull();
        Object.defineProperty(page, 'location', { get: () => { throw new DOMException('Denied'); } });
        expect(resolveNcDraftSurface(client)).toBeNull();
    });

    it('builds unique local file references for the native Files action, preserving the Nextcloud installation path', () => {
        const { client, page, frame, marked } = embedded();
        marked.removeAttribute('data-onespace-bee-flow');
        page.location.pathname = '/cloud/index.php' + route;
        frame.dataset.ncFileIds = '1,12,1,345';
        const surface = resolveNcDraftSurface(client);
        expect(surface?.kind === 'files' && surface.links).toBe([1, 12, 345].map(id => origin + '/cloud/index.php/f/' + id).join('\n'));
        for (const value of ['0', '00', '2,-1', '1,', 'file.txt', '32?url=', Array(21).fill('1').join(',')]) {
            frame.dataset.ncFileIds = value;
            expect(resolveNcDraftSurface(client)).toBeNull();
        }
    });
});

describe('Paired native workspace', () => {
    const host = { parent: {}, top: {}, document, location: { origin: 'https://bee.example', pathname: '/app' } };
    const paired = { issuer: origin, active: () => true, kind: 'onespace' };
    const resolve = (context: object, top = host.top) =>
        resolveNcDraftSurface({ ...host, top, __beeFlowWorkspace: context } as unknown as Window);

    it('binds panel messages to the paired parent and revokes them on logout', () => {
        expect(resolve(paired)).toMatchObject({ kind: 'onespace', issuer: origin, top: host.parent });
        expect(resolve({ ...paired, active: () => false })).toBeNull();
        expect(resolve(paired, host.parent)).toBeNull();
        expect(resolve({ ...paired, issuer: 'http://third.example' })).toBeNull();
        expect(resolve({ ...paired, issuer: origin + '/not-an-origin' })).toBeNull();
    });

    it('keeps the panel on real chat addresses and rejects other pages', () => {
        for (const [pathname, valid] of [
            ['/app/', true],
            ['/app/d/short', true],
            ['/app/d/short/', true],
            ['/app/d/short//', false],
            ['/app/d/', false],
            ['/app/d/00232dc1-ce29-4317-a158-12037a5d6aec', true],
            ['/app/d/00232dc1-ce29-4317-a158-12037a5d6aex', false],
            ['/app/d/short/settings', false],
            ['/app/admin', false],
        ] as const) {
            const client = { ...host, location: { ...host.location, pathname }, __beeFlowWorkspace: paired };
            expect(!!resolveNcDraftSurface(client as unknown as Window)).toBe(valid);
        }
    });

    it('offers only internal reviewable links from a standalone Files launch', () => {
        const files = { ...paired, kind: 'files', root: '/nc', ids: '12,12,25' };
        expect(resolve(files, host.parent)).toMatchObject({ kind: 'files', links: origin + '/nc/f/12\n' + origin + '/nc/f/25' });
        expect(resolve(files)).toBeNull();
        expect(resolve({ ...files, ids: '12,../' }, host.parent)).toBeNull();
        expect(resolve({ ...files, root: '//third.example' }, host.parent)).toBeNull();
    });
});
