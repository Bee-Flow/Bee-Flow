import { defineComponent, inject, onBeforeUnmount, onMounted, provide, ref, shallowRef, type VNodeChild } from 'vue'
import { component, h } from '../index.ts'
import { cartesian } from './chartPlots.ts'
import { radial } from './chartRadial.ts'
import {
    chartNodes,
    chartPart,
    config,
    nested,
    number,
    color,
    text,
    read,
    type ChartContainer,
    type ChartFrame,
    type ChartProps,
} from './chartParts.ts'
export { Rectangle, type ChartProps, type BarShapeProps, type MouseHandlerDataParam } from './chartParts.ts'
function marker(name: string) {
    return defineComponent({ name, setup: () => () => null })
}
export const Area = marker('Area')
export const Bar = marker('Bar')
export const Cell = marker('Cell')
export const CartesianGrid = marker('CartesianGrid')
export const Funnel = marker('Funnel')
export const LabelList = marker('LabelList')
export const Legend = marker('Legend')
export const Line = marker('Line')
export const Pie = marker('Pie')
export const PolarAngleAxis = marker('PolarAngleAxis')
export const PolarGrid = marker('PolarGrid')
export const PolarRadiusAxis = marker('PolarRadiusAxis')
export const Radar = marker('Radar')
export const ReferenceArea = marker('ReferenceArea')
export const ReferenceLine = marker('ReferenceLine')
export const Scatter = marker('Scatter')
export const Tooltip = marker('Tooltip')
export const XAxis = marker('XAxis')
export const YAxis = marker('YAxis')

const Size = Symbol('chart size')
export const ResponsiveContainer = defineComponent({
    name: 'ResponsiveContainer',
    inheritAttrs: false,
    setup(_, { attrs, slots }) {
        const element = ref<HTMLElement>()
        const size = shallowRef({ width: 560, height: 260 })
        provide(Size, size)
        let observer: ResizeObserver | undefined
        onMounted(() => {
            if (!element.value || typeof ResizeObserver === 'undefined') return
            observer = new ResizeObserver(([entry]) => {
                if (!entry || !entry.contentRect.width || !entry.contentRect.height) return
                const { width, height } = entry.contentRect
                size.value = { width, height }
            })
            observer.observe(element.value)
        })
        onBeforeUnmount(() => observer?.disconnect())
        return () =>
            h(
                'div',
                {
                    ref: (node: HTMLElement | null) => {
                        element.value = node ?? undefined
                    },
                    style: { width: attrs.width ?? '100%', height: attrs.height ?? '100%', minWidth: 0 },
                },
                slots.default?.(),
            )
    },
})
const seriesKinds = ['Area', 'Bar', 'Funnel', 'Line', 'Pie', 'Radar', 'Scatter']

function markPosition(event: Event) {
    if (!(event.currentTarget instanceof SVGElement)) return
    const mark = event.currentTarget.getBoundingClientRect()
    const canvas = event.currentTarget.ownerSVGElement?.getBoundingClientRect()
    if (!canvas) return
    return { x: mark.left + mark.width / 2 - canvas.left, y: mark.top + mark.height / 2 - canvas.top }
}

function interactions(props: ChartContainer, tooltip: ChartProps, hasTooltip: boolean) {
    const tag: ChartFrame['tag'] = (row, label, value, settings) => {
        if (!hasTooltip) return null
        const name = settings.name ?? settings.dataKey
        const formatted = tooltip.formatter?.(value, name, { payload: row, dataKey: settings.dataKey }) ?? value
        const [amount, caption] = Array.isArray(formatted) ? formatted : [formatted, name]
        const heading = tooltip.labelFormatter?.(label) ?? label
        return h(
            'title',
            null,
            [
                text(heading),
                [caption, amount].filter((item) => item != null && item !== '').join(tooltip.separator ?? ': '),
            ]
                .filter(Boolean)
                .join('\n'),
        )
    }
    const mark: ChartFrame['mark'] = (row, index, label, _value, settings) => {
        if (!settings.onClick && !props.onClick) return {}
        const click = (event: Event) => {
            settings.onClick?.({ ...row, payload: row }, index, event)
            props.onClick?.(
                {
                    activeTooltipIndex: index,
                    activeLabel: label,
                    activePayload: [{ payload: row, dataKey: settings.dataKey }],
                    activeCoordinate: markPosition(event),
                },
                event,
            )
        }
        return {
            role: 'button',
            tabindex: 0,
            'aria-label': text(label),
            style: { cursor: 'pointer' },
            onClick: click,
            onKeyDown(event: KeyboardEvent) {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                click(event)
            },
        }
    }

    return { tag, mark }
}
function legendFor({ kind, series, data, pick }: ChartFrame) {
    const pie = kind === 'Pie' ? series[0] : undefined
    const legendEntries = pie
        ? (config(pie).data ?? data).map((row: ChartProps, i: number) => ({
              label: read(row, config(pie).nameKey ?? 'name'),
              fill: config(nested(pie).filter((child) => chartPart(child) === 'Cell')[i]).fill ?? color(i),
          }))
        : series.map((node, i) => ({
              label: config(node).name ?? config(node).dataKey,
              fill: config(node).stroke ?? config(node).fill ?? color(i),
          }))
    return h(
        'ul',
        {
            class: 'recharts-default-legend',
            style: {
                display: 'flex',
                justifyContent: 'center',
                flexWrap: 'wrap',
                gap: '8px',
                margin: 0,
                padding: 0,
                listStyle: 'none',
                fontSize: '11px',
                ...pick('Legend').wrapperStyle,
            },
        },
        legendEntries.map(({ label, fill }: { label: unknown; fill: string }, index: number) =>
            h(
                'li',
                { key: index },
                h('span', { 'aria-hidden': 'true', style: { color: fill } }, '● '),
                h('span', { class: 'recharts-legend-item-text' }, text(label)),
            ),
        ),
    )
}
function chart(kind: string) {
    return component(function Chart(props: ChartContainer) {
        const size = inject<{ value: { width: number; height: number } } | undefined>(Size, undefined)?.value
        const width = Math.max(1, number(props.width) ?? size?.width ?? 560)
        const height = Math.max(1, number(props.height) ?? size?.height ?? 260)
        const nodes = chartNodes(props.children)
        const pick = (name: string) => config(nodes.find((node) => chartPart(node) === name))
        const series = nodes.filter((node) => seriesKinds.includes(chartPart(node)))
        const data: ChartProps[] = Array.isArray(props.data) ? props.data : []
        const tooltip = pick('Tooltip')
        const hasTooltip = nodes.some((node) => chartPart(node) === 'Tooltip')
        const legend = nodes.some((node) => chartPart(node) === 'Legend')
        const { tag, mark } = interactions(props, tooltip, hasTooltip)
        const frame = {
            kind,
            props,
            width,
            height: Math.max(1, height - (legend ? 24 : 0)),
            nodes,
            series,
            data,
            pick,
            mark,
            tag,
        }
        const isRadial = ['Pie', 'Radar', 'Funnel'].includes(kind)
        const contents: VNodeChild = isRadial ? radial(frame) : cartesian(frame)
        return h(
            'div',
            { class: 'recharts-wrapper', style: { width, height, ...props.style } },
            h(
                'svg',
                {
                    class: 'recharts-surface',
                    viewBox: `0 0 ${width} ${frame.height}`,
                    width,
                    height: frame.height,
                    'aria-label': props['aria-label'] ?? `${kind} chart`,
                    xmlns: 'http://www.w3.org/2000/svg',
                    style: { display: 'block' },
                },
                contents,
            ),
            legend && legendFor(frame),
        )
    })
}

export const AreaChart = chart('Area')
export const BarChart = chart('Bar')
export const ComposedChart = chart('Combination')
export const FunnelChart = chart('Funnel')
export const LineChart = chart('Line')
export const PieChart = chart('Pie')
export const RadarChart = chart('Radar')
export const ScatterChart = chart('Scatter')
