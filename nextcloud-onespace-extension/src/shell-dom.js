// SPDX-License-Identifier: AGPL-3.0-or-later
export const moduleId = 'onespace'
export const node = (tag, cls, text) => {
  const el=document.createElement(tag)
  if (cls) el.className=cls
  if (text) el.textContent=text
  return el
}
export function local(value) {
  try {
    const url = new URL(value,location.href)
    return url.origin === location.origin && !url.username && !url.password ? url : null
  } catch { return null }
}
export function icon(name) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('aria-hidden','true')
  const use=document.createElementNS(svg.namespaceURI,'use')
  use.setAttribute('href','#wp-icon-'+name)
  svg.append(use)
  return svg
}
export function button(text, symbol, cls, title) {
  const btn = node('button',cls)
  btn.type='button'
  if (symbol) btn.append(icon(symbol))
  if (text) btn.append(text)
  if (title) {btn.title=title;btn.setAttribute('aria-label',title)}
  return btn
}
