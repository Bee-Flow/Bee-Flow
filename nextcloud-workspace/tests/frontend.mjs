// Exercise the deployed renderer rather than a Testing Library host. All
// requests stay in Playwright. No sign-in service, network or model is used.
import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { chromium } from 'playwright'
import { answer } from './fixture.mjs'

const dist = resolve(import.meta.dirname, '../../agent-hub/dist')
const origin = 'https://workspace.invalid'
const browser = await chromium.launch()
const errors = []

// Stand in for a separately installed SDK module. Exercise both the
// externalized import map and an API unavailable in the Vue component layer.
const moduleCode = `
  import { PureComponent, version, useState } from 'react'
  import { jsx } from 'react/jsx-runtime'
  function Counter() {
    const [count, set] = useState(0)
    return jsx('button', { children: 'Count ' + count, onClick: () => set(count + 1) })
  }
  export default class CounterModule extends PureComponent {
    render() { return version && jsx(Counter, {}) }
  }
`

async function open(id, width) {
  const page = await browser.newPage({ viewport: { width, height: 840 }, locale: 'en-US', serviceWorkers: 'block' })
  page.setDefaultTimeout(9000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 180))
  })
  const name = id === 'ada' ? 'Ada Example' : 'Max Example'
  await page.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin) return route.abort()
    const file = resolve(dist, request.isNavigationRequest() ? 'index.html' : '.' + url.pathname)
    if (file.startsWith(dist + sep) && statSync(file, { throwIfNoEntry: false })?.isFile()) {
      return route.fulfill({ path: file })
    }
    if (url.pathname === '/ai/user-settings') return route.fulfill({ json: { hasSeenIntroTour: true } })
    if (url.pathname === '/api/modules/frontend') {
      return route.fulfill({ json: { modules: id === 'ada' ? [{
        id: 'counter', entryUrl: '/installed/counter.js', studioApp: { labels: { en: 'Counter' } },
      }] : [] } })
    }
    if (url.pathname === '/installed/counter.js') {
      return route.fulfill({ contentType: 'application/javascript', body: moduleCode })
    }
    return answer({ sub: id, name, email: id + '@example.invalid' }, url.pathname, {
      writeHead() {},
      end: body => route.fulfill({ contentType: 'application/json', body }),
    })
  })
  return page
}

async function chat(id, width) {
  const page = await open(id, width)
  await page.goto(origin + '/app')
  const byId = name => page.getByTestId(name)
  await byId('chat-home').waitFor()
  assert.equal(await page.locator('main#main').count(), 1)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const input = byId('chat-message-input')
  await input.fill('Unsaved draft')
  await byId('skip-to-content').focus()
  await page.keyboard.press('Enter')
  assert.ok(await input.evaluate(node => document.activeElement === node))
  if (width > 600) {
    assert.equal(await byId('workspace-switch-admin').count(), id === 'ada' ? 1 : 0)
    await byId('toggle-sidebar').click()
    await byId('sidebar-search').hover()
    assert.ok(await byId('sidebar-search').locator('svg use').evaluate(node => node.getBBox().width > 0))
    await byId('sidebar-search').click()
    await byId('search-input').waitFor()
    await page.keyboard.press('Escape')
    await byId('search-overlay').waitFor({ state: 'hidden' })
    await byId('expand-sidebar-control').click()
  }
  assert.equal(await input.inputValue(), 'Unsaved draft')
  assert.equal(await page.evaluate(() => Boolean(window.__BEEFLOW_SHARED__)), false)
  await page.close()
}

try {
  await chat('ada', 1440)
  await chat('max', 1120)
  await chat('max', 390)
  const page = await open('ada', 1440)
  for (const [route, text] of [
    ['projects', 'New project'], ['projects/p1', 'Pinned for everyone'], ['cowork', 'Meet Bee'], ['settings', 'Appearance'],
    ['tasks', 'My work'], ['studio', 'Everything you build, in one place'],
    ['studio/agents', 'New agent'], ['studio/apps', 'New app'],
    ['admin', 'Organisation'], ['admin/modules', 'Forbidden'],
  ]) {
    await page.goto(origin + '/app/' + route)
    await page.getByText(text, { exact: true }).first().waitFor()
    assert.equal(await page.evaluate(() => Boolean(window.__BEEFLOW_SHARED__)), false)
    console.log('Passed', route)
  }
  await page.goto(origin + '/app/studio/counter')
  await page.getByRole('button', { name: 'Count 0', exact: true }).click()
  await page.getByRole('button', { name: 'Count 1', exact: true }).waitFor()
  await page.close()
  assert.deepEqual(errors, [])
  console.log('Passed the web workspace, mobile layout, roles and installed module')
} finally {
  await browser.close()
}
