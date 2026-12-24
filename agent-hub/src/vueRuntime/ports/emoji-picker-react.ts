// Standalone emoji search. The bundled Unicode dataset is the only data source.
import data from '@emoji-mart/data/sets/15/native.json'
import type { EmojiMartData } from '@emoji-mart/data'
import { component, h, useState } from '../index.ts'
export type EmojiClickData = { emoji: string; unified: string; names: string[] }
const emojiData: EmojiMartData = data
const entries = Object.values(emojiData.emojis)
export default component(function EmojiPicker({
    onEmojiClick,
    width,
}: {
    onEmojiClick: (item: EmojiClickData) => void
    width?: string | number
}) {
    const [query, setQuery] = useState('')
    const key = query.toLocaleLowerCase().trim()
    const choices = entries.filter(
        (item) => !key || [item.name, ...item.keywords, item.id].join(' ').toLocaleLowerCase().includes(key),
    )
    return h(
        'div',
        { style: { width } },
        h('input', {
            type: 'search',
            placeholder: 'Search emoji',
            'aria-label': 'Search emoji',
            value: query,
            onInput: (e: Event) => setQuery((e.currentTarget as HTMLInputElement).value),
            className: 'mb-2 w-full rounded-lg border p-2',
        }),
        h(
            'div',
            {
                style: {
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(38px, 1fr))',
                    maxHeight: '300px',
                    overflowY: 'auto',
                },
            },
            choices.length
                ? choices.map((item) => {
                      const first = item.skins[0]
                      return (
                          first &&
                          h(
                              'button',
                              {
                                  type: 'button',
                                  key: item.id,
                                  title: item.name,
                                  'aria-label': item.name,
                                  style: { fontSize: 24, padding: 4 },
                                  onClick: () =>
                                      onEmojiClick({
                                          emoji: first.native,
                                          unified: first.unified,
                                          names: [item.name],
                                      }),
                              },
                              first.native,
                          )
                      )
                  })
                : h('p', { style: { gridColumn: '1 / -1' } }, 'No emoji found.'),
        ),
    )
})
