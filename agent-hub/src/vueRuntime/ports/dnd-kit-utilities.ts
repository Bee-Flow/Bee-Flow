export interface Coordinates {
    x: number
    y: number
}
export interface Transform extends Coordinates {
    scaleX: number
    scaleY: number
}

const translate = (transform: Coordinates | null | undefined) =>
    transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined

export const CSS = {
    Translate: { toString: translate },
    Transform: {
        toString(transform: Transform | null | undefined) {
            return transform ? `${translate(transform)} scale(${transform.scaleX}, ${transform.scaleY})` : undefined
        },
    },
}
