// Run against the actual sign-in bundle and official GUI. No external API or inference.
import { once } from 'node:events'
import { createServer } from 'node:http'
import { chromium } from 'playwright'
import { join, resolve } from 'node:path'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { testRenewal } from './renewal.mjs'
import { fixture } from './fixture.mjs'
import { prefix } from '../workspace.mjs'
import { issuers } from './addresses.mjs'

const link = process.env.LINK || resolve(import.meta.dirname, '../../nextcloud-beeflow-link')
const bridgeRoot =
  process.env.BRIDGE_ROOT || resolve(import.meta.dirname, '../build/bridge')
const { origin, proof, requests, close } = await fixture(bridgeRoot)
let account
const host = createServer(async (req, res) => {
  const path = req.url.split('?', 1)[0]
  if (path === '/panel') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    return res.end(`<!doctype html><script>
      window.receipts = []
      addEventListener('message', e => {
        if(e.origin === location.origin && e.source === document.querySelector('iframe').contentWindow)
          window.receipts.push(e.data.type)
      })
    </script><iframe data-onespace-bee-flow="true" data-onespace-bee-ui="compact-v1"
        src="/apps/beeflow_link/"></iframe>`)
  }
  if (path === '/session.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' })
    return res.end(readFileSync(join(link, 'js/session.js')))
  }
  if (path === '/apps/beeflow_link/session') {
    assert.equal(req.method, 'POST')
    assert.equal(req.headers.requesttoken, 'test-only')
    const body = []
    for await (const chunk of req) body.push(chunk)
    const data = JSON.parse(Buffer.concat(body))
    assert.deepEqual(Object.keys(data), ['challenge'])
    res.writeHead(account.error ? 422 : 200, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify(account.error ? { error: account.error } : proof(data.challenge, account)))
  }
  if (path === '/apps/beeflow_link/') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    return res.end(html.replace('<head ', '<head data-user="' + account.uid + '" '))
  }
  res.writeHead(404).end()
})
host.listen(0, '127.0.0.1')
await once(host, 'listening')
const browser = await chromium.launch({
  args: [
    '--disable-background-networking',
    '--host-resolver-rules=MAP localhost:8081 127.0.0.1:' + host.address().port,
  ],
})
const issuer = issuers[0]
const entry = issuer + '/apps/beeflow_link/'
const errors = []
const html = `<!doctype html><html lang="en"><head data-requesttoken="test-only">
<style>html,body{height:100%;margin:0} ${readFileSync(join(link, 'css/workspace.css'), 'utf8')}</style>
<script defer src="/session.js"></script></head><body>
<section id="beeflow-workspace" data-workspace="${origin}/" data-session="/apps/beeflow_link/session"></section>
</body></html>`
async function open(profile) {
  account = profile
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', serviceWorkers: profile.block ? 'block' : 'allow' })
  if (process.env.DEBUG_WORKSPACE) {
    page.on('requestfailed', (r) => console.log(r.url().slice(0, 125), r.failure().errorText))
    page.on('console', (c) => console.log(c.type(), c.text().slice(0, 158)))
  }
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 170)))
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().endsWith('/setup/diagnostics'))
      errors.push(r.status() + ' ' + new URL(r.url()).pathname)
  })
  if (profile.gate) {
    await page.route(origin + '/_workspace/exchange', async route => {
      profile.gate.started.resolve()
      await profile.gate.resume.promise
      await route.continue()
    }, { times: 1 })
  }
  let unavailable = profile.offline
  await page.context().route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (unavailable && url.origin === origin && req.isNavigationRequest()) {
      unavailable = false
      return route.abort('connectionrefused')
    }
    if (url.origin === origin || url.origin === issuer) return route.continue()
    return route.abort()
  })
  await page.goto(profile.panel ? issuer + '/panel'
    : entry + (account.path ? '?path=' + encodeURIComponent(account.path) : profile.hash || ''))
  if (profile.offline) {
    await page.getByRole('button', { name: 'Try again' }).click({ timeout: 11500 })
    await page.locator('.workspace-connection').waitFor({ state: 'detached', timeout: 5000 })
  }
  if (!page.frames().some((f) => f.url().startsWith(origin)))
    await page.waitForEvent('framenavigated', { predicate: (f) => f.url().startsWith(origin), timeout: 2500 })
  if (process.env.DEBUG_WORKSPACE)
    console.log(
      page.frames().map((f) => f.url()),
      errors,
      (await page.locator('body').innerHTML()).slice(0, 320),
    )
  const frame = page.frames().find((f) => f.url().startsWith(origin))
  assert.ok(frame, 'Workspace did not mount')
  return { page, frame }
}
async function capture(page, name) {
  if (process.env.CAPTURE) await page.screenshot({ path: join(process.env.CAPTURE, name + '.png') })
}

try {
  const { page, frame } = await open({ uid: 'ada', admin: true, offline: true })
  const body = frame.locator('body')
  await frame.getByText('New chat', { exact: true }).first().waitFor({ state: 'visible', timeout: 9000 })
  console.log('Initial screen:', (await body.innerText()).slice(0, 450))
  console.log('Signed requests:', requests.length, 'failures', errors.slice(0, 5))
  await capture(page, 'chat')
  assert.match(await body.innerText(), /New chat/)
  assert.match(await body.innerText(), /Studio/)
  assert.match(await body.innerText(), /Admin/)
  assert.ok(requests.length > 1)
  assert.ok(requests.every((r) => r.claims.sub === 'ada'))
  const resources = await frame.evaluate(async (prefix) => {
    const image = new Image()
    const size = new Promise((resolve) => {
      image.onload = () => resolve(image.naturalWidth)
      image.onerror = () => resolve(-1)
    })
    image.src = prefix + '/delivery/image'
    const stream = new EventSource(prefix + '/delivery/stream')
    const first = new Promise((resolve) => {
      stream.onmessage = (event) => {
        stream.close()
        resolve(event.data)
      }
      stream.onerror = () => {
        stream.close()
        resolve('failed')
      }
    })
    const upload = new XMLHttpRequest()
    const status = new Promise((resolve) => {
      upload.onloadend = () => resolve(upload.status)
    })
    upload.open('POST', prefix + '/delivery/upload')
    upload.send('content')
    return Promise.all([size, first, status])
  }, prefix)
  console.log('Image, events and upload:', resources)
  assert.deepEqual(resources, [17, 'first', 200])

  // The host switched Nextcloud accounts while an old workspace was open.
  // Restoring that tab must revoke the previous handle before further API calls.
  const pendingExchange = Promise.withResolvers()
  const resumeExchange = Promise.withResolvers()
  await page.route(origin + '/_workspace/exchange', async route => {
    pendingExchange.resolve()
    await resumeExchange.promise
    await route.continue()
  }, { times: 1 })
  const restore = () => frame.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await restore()
  await pendingExchange.promise
  account = { uid: 'max', admin: false }
  await restore()
  assert.ok(await frame.evaluate(() => document.documentElement.hidden))
  resumeExchange.resolve()
  await frame
    .getByText('Reopen Bee Flow from Nextcloud to sign in again.', { exact: true })
    .waitFor({ timeout: 4000 })
  assert.equal(await frame.locator('#root').count(), 0)
  assert.ok(requests.every((r) => r.claims.sub === 'ada'))
  await page.close()
  const member = await open({ uid: 'max', admin: false, path: '/app/projects' })
  await member.frame.getByText('New project', { exact: true }).first().waitFor({ timeout: 8000 })
  console.log('Member:', (await member.frame.locator('body').innerText()).slice(0, 250))
  await capture(member.page, 'member')
  assert.ok(requests.some((r) => r.claims.sub === 'max'))
  assert.doesNotMatch(await member.frame.locator('body').innerText(), /\bAdmin\b/)
  await member.frame.getByRole('button', { name: 'Open profile menu' }).first().click()
  await member.frame.getByText('Settings', { exact: true }).first().click()
  await member.frame.getByText('Sign out', { exact: true }).first().click()
  const reopen = member.page.getByRole('button', { name: 'Reopen workspace' })
  await reopen.waitFor({ timeout: 4500 })
  assert.equal(await member.page.locator('#beeflow-workspace iframe').count(), 0)
  await reopen.click()
  await member.page
    .frameLocator('#beeflow-workspace iframe')
    .getByText('New project', { exact: true })
    .first()
    .waitFor({ timeout: 6500 })
  assert.ok(requests.every((r) => r.path !== '/auth/logout'))
  await member.page.close()
  const files = await open({ uid: 'max', admin: false, hash: '#files=12,34' })
  await files.frame.waitForFunction(() => document.body.innerText.includes('/f/34')
    || [...document.querySelectorAll('textarea')].some(t => t.value.includes('/f/34')), null, {timeout: 7500})
  await files.page.close()
  const panel = await open({ uid: 'max', admin: false, panel: true })
  await panel.page.waitForFunction(() => window.receipts.includes('bee-flow:ready'), null, {timeout: 7500})
  await testRenewal(panel, issuer)
  await panel.page.evaluate(() => {
    document.querySelector('iframe').contentWindow.postMessage({
      type:'onespace:draft', version:1, id:'native-draft', text:'Check this draft'
    }, location.origin)
  })
  await panel.page.waitForFunction(() => window.receipts.includes('bee-flow:draft-result'), null, {timeout: 5000})
  await panel.frame.waitForFunction(() => document.body.innerText.includes('Check this draft')
    || [...document.querySelectorAll('textarea')].some(t => t.value.includes('Check this draft')),null,{timeout:5000})
  await panel.page.close()
  console.log('Passed native Files links and confirmed OneSpace panel draft')
  const missing = await open({ error: 'missing_email' })
  await missing.frame.getByText('Add an email address', { exact: false }).waitFor({ timeout: 4000 })
  assert.equal(await missing.frame.locator('#root').count(), 0)
  await missing.page.close()
  const count = requests.length
  const gate = { started: Promise.withResolvers(), resume: Promise.withResolvers() }
  const startup = await open({ uid: 'first', gate })
  await gate.started.promise
  account = { uid: 'second' }
  await startup.frame.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  gate.resume.resolve()
  await startup.frame.getByText('Reopen Bee Flow from Nextcloud to sign in again.', { exact: true })
    .waitFor({ timeout: 5000 })
  assert.equal(requests.length, count, 'Do not provision either account while initial sign-in is superseded')
  await startup.page.close()
  const restricted = await open({ uid: 'restricted', block: true })
  await restricted.frame.getByText('This browser blocks', { exact: false }).waitFor({ timeout: 6000 })
  assert.equal(requests.length, count, 'Do not provision an account when resources cannot be authenticated')
  await restricted.page.close()
  assert.deepEqual(errors, ['403 /_workspace/exchange', '422 /apps/beeflow_link/session'])
  console.log(
    'Passed retry, sign-in, sign-out, account switch, permissions, attachments, deep link and missing email checks.',
  )
} finally {
  await browser.close()
  host.close()
  close()
}
