import { type ActionContext, getFileActions, Permission, registerFileAction } from '@nextcloud/files'
import { generateUrl } from '@nextcloud/router'

const id = 'beeflow-workspace-draft'
function enabled({ nodes, view }: ActionContext): boolean {
    return !!view && view.id !== 'trashbin' && nodes.length > 0 && nodes.length <= 20
        && nodes.every(file => file.isDavResource && file.type === 'file'
            && !!(file.permissions & Permission.READ) && /^[1-9]\d{0,18}$/.test(String(file.fileid)))
}

function openDraft(context: ActionContext) {
    if (!enabled(context)) return false
    const target = new URL(generateUrl('/apps/beeflow_link/'), location.origin)
    if (target.origin !== location.origin) return false
    target.hash = 'files=' + [...new Set(context.nodes.map(file => file.fileid))].join(',')
    window.open(target.href, '_blank', 'noopener,noreferrer')
    return null
}

if (!getFileActions().some(action => action.id === id)) {
    registerFileAction({
        id,
        displayName: () => 'Open in Bee Flow Workspace',
        iconSvgInline: () => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" xmlns="http://www.w3.org/2000/svg"><path d="M5 18H3V4h18v14h-9l-7 4zM7 9h10M7 13h6"/></svg>',
        enabled,
        order: 26,
        async exec(context) { return openDraft(context) },
        async execBatch(context) {
            const result = openDraft(context)
            return context.nodes.map(() => result)
        },
    })
}
