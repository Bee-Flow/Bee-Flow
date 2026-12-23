import { createApp, defineComponent, h, onBeforeMount, onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { listenForSession } from './signIn'

// Keep the address and locale contract used by Bee Flow's Nextcloud entry point.
// Only a route inside the app is a valid deep link.
function workspaceUrl(workspace: URL, paired: boolean): URL {
    if (!paired) return workspace
    const target = new URL('/app', workspace)
    target.searchParams.set('workspace', location.origin)
    const path = new URL(location.href).searchParams.get('path')
    if (path && path.length <= 2048 && /^\/app\/[A-Za-z0-9/_?=&.%-]*$/.test(path)
        && !/\/\/|\.\.|%(?:25|2e|2f|5c)/i.test(path)) {
        target.searchParams.set('ncPath', path)
    }
    const lang = document.documentElement.lang.split(/[-_]/)[0].toLowerCase()
    if (/^[a-z]{2,3}$/.test(lang)) target.hash = 'ncLang=' + lang
    return target
}

function mount() {
    const host = document.getElementById('beeflow-workspace')
    if (!host?.dataset.workspace) return
    const workspace = new URL(host.dataset.workspace)
    const endpoint = host.dataset.session ? new URL(host.dataset.session, location.href) : null
    if (workspace.origin === location.origin || (endpoint && endpoint.origin !== location.origin)) return
    const src = workspaceUrl(workspace, !!endpoint).href

    const Workspace = defineComponent({
        setup() {
            const frame = shallowRef<HTMLIFrameElement>()
            const state = shallowRef<'opening' | 'ready' | 'offline' | 'signed-out'>(endpoint ? 'opening' : 'ready')
            const attempt = shallowRef(0)
            let detach: (() => void) | undefined
            let timer: number | undefined

            // Cross-origin frames can fire "load" when their server is offline.
            // A valid request from this frame confirms the service is running.
            function connected() {
                window.clearTimeout(timer)
                state.value = 'ready'
            }
            function signedOut() {
                // Remove the product frame before its sign-in screen can restart SSO.
                window.clearTimeout(timer)
                state.value = 'signed-out'
            }
            function watchConnection() {
                window.clearTimeout(timer)
                if (state.value === 'opening') {
                    timer = window.setTimeout(() => { state.value = 'offline' }, 8500)
                }
            }
            function retry() {
                state.value = 'opening'
                attempt.value++
                watchConnection()
            }

            onBeforeMount(() => {
                if (endpoint) detach = listenForSession(workspace.origin, endpoint, () => frame.value, connected, signedOut)
            })
            onMounted(watchConnection)
            onBeforeUnmount(() => {
                window.clearTimeout(timer)
                detach?.()
            })
            return () => [
                state.value === 'signed-out' ? null : h('iframe', {
                    ref: frame,
                    key: attempt.value,
                    title: 'Bee Flow',
                    src,
                    inert: state.value !== 'ready',
                    referrerpolicy: 'no-referrer',
                    sandbox: 'allow-forms allow-scripts allow-same-origin allow-popups allow-downloads allow-modals',
                    allow: 'clipboard-write; microphone; fullscreen',
                }),
                state.value === 'ready' ? null : h('div', {
                    class: 'workspace-launch workspace-connection',
                    role: 'status',
                }, state.value === 'opening' ? [
                    h('p', 'Opening Bee Flow…'),
                ] : state.value === 'signed-out' ? [
                    h('h1', 'You signed out of Bee Flow.'),
                    h('p', 'You are still signed in to Nextcloud.'),
                    h('button', { type: 'button', class: 'primary', onClick: retry }, 'Reopen workspace'),
                ] : [
                    h('h1', 'Bee Flow could not open'),
                    h('p', 'Check that the workspace service is running, then try again.'),
                    h('button', { type: 'button', class: 'primary', onClick: retry }, 'Try again'),
                ]),
            ]
        },
    })
    createApp(Workspace).mount(host)
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true })
else mount()
