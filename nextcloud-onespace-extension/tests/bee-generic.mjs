// SPDX-License-Identifier: AGPL-3.0-or-later
// Serve the original ES modules to an isolated browser. No build, external
// network, production account, writable app or test server is needed.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {chromium} from 'playwright'

const local=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||(existsSync(local)?local:undefined)})
try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1366,height:840}})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  const start='https://onespace.invalid/apps/unknown/'
  const requests=[]
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    requests.push(url.pathname)
    if(url.href===start)return route.fulfill({contentType:'text/html',body:`<!doctype html>
      <html lang="nl"><head><script type="importmap">{"imports":{"@nextcloud/initial-state":"/state.js"}}</script></head>
      <body><script type="module">import * as capture from '/bee-generic.js'; window.capture=capture</script></body></html>`})
    if(url.origin!==new URL(start).origin)return route.abort()
    if(url.pathname==='/state.js')return route.fulfill({contentType:'text/javascript',body:'export const loadState=(app,key,fallback)=>fallback'})
    if(!['/bee-generic.js','/bee-native.js','/i18n.js'].includes(url.pathname))return route.abort()
    return route.fulfill({contentType:'text/javascript',body:readFileSync(new URL((url.pathname.startsWith('/bee-')?'../src/assistant':'../src')+url.pathname,import.meta.url))})
  })
  await page.goto(start)
  await page.waitForFunction(()=>window.capture)
  const initial=requests.length
  const empty={sections:[]}
  const items=output=>output.sections.flatMap(section=>section.items)
  async function capture(html,path=start,app='unknown'){
    const result=await page.evaluate(({html,path,app})=>{
      history.replaceState(null,'',path)
      document.body.dataset.wpApp=app
      document.body.innerHTML=html
      return window.capture.genericPage(document)
    },{html,path,app})
    const encoded=JSON.stringify(result)
    assert.doesNotMatch(encoded,/unshared|hiddenword|do-not-send|@|https?:|example\.|[<>]/i)
    assert.ok(encoded.length<=6000)
    return result
  }
  const main=body=>'<main id="app-content-vue">'+body+'</main>'
  const frame=body=>'<div id="content"><nav><h1>Unshared</h1></nav>'+main(body)+'<aside><p>Unshared</p></aside></div>'
  const overview=frame('<h1>Roadmap</h1><h2>Next release</h2><ul><li>Calendar</li><li>Files</li></ul><p>Design review</p>')
  assert.deepEqual(await capture(overview),{
    title:'Roadmap',sections:[
      {label:'Koppen',items:['Next release']},
      {label:'Resultaten',items:['Calendar','Files']},
      {label:'Zichtbare tekst',items:['Design review']},
    ],
  })
  assert.deepEqual(await capture('<p>Unshared</p>'),empty)
  assert.deepEqual(items(await capture('<div id="content"><ul><li>Visible</li></ul></div>')),['Visible'])
  const table='<table><tr><th>Topic</th><th>Status</th></tr><tr><td>Report</td><td>Open</td><td><button>Unshared</button></td></tr></table>'
  assert.deepEqual(items(await capture(main(table))),['Topic · Status','Report · Open'])
  const teams=main('<h2>Teams</h2><p>Find your colleagues</p><div class="empty-content__name">None yet</div><p class="empty-content__description">Start a team</p><button>Unshared</button>')
  assert.deepEqual(items(await capture(teams,'/apps/circles/','circles')),['None yet','Find your colleagues','Start a team'])

  const hidden=[
    'hidden','aria-hidden="true"','inert','style="display:none"','style="visibility:hidden"',
    'style="opacity:0"','style="color:transparent"','style="clip-path:inset(100%)"',
    'style="position:absolute;left:2000px"','style="position:absolute;top:-60px"',
    'style="position:absolute;top:2000px"','contenteditable','role="textbox"','role="searchbox"',
    'role="navigation"','role="menu"','role="log"','role="link"','role="tab"','data-private','data-sensitive',
    'class="chat"','class="app-navigation"','class="draft-body"','class="composer"','class="ProseMirror"',
    'id="wp-bee-panel"','id="wp-launcher"','id="wp-rail"','id="app-navigation"','id="header"',
  ].map(attr=>'<div '+attr+'><p>Unshared</p></div>').join('')
  const fields='<form><p>Unshared</p><input value="Unshared"><textarea>Unshared</textarea></form><fieldset><p>Unshared</p></fieldset>'
  const links='<p><a href="/private">Unshared</a></p><a href="/private"><h2>Unshared</h2></a>'
  const nested='<li>Unshared <label>Unshared</label></li><p><span class="draft">Unshared</span></p>'
  const iframe='<iframe srcdoc="<main><h1>Unshared</h1></main>"></iframe>'
  assert.deepEqual(await capture(frame(hidden+fields+links+nested+iframe)),empty)
  const secrets=[
    'person@example.test','www.example.org','mailto:unshared','https://example.net/private',
    'Password: do-not-send','Token = do-not-send','api_key: do-not-send','pincode: 123456',
    'Bearer do-not-send','&lt;img src="unshared"&gt;','ghp_abcdefghijklmnopqrstuvwxyz',
    '123e4567-e89b-12d3-a456-426614174000','a2ckd01vhrxukzho034se5f',
  ].map(text=>'<p>'+text+'</p>').join('')
  assert.deepEqual(await capture(frame(secrets)),empty)
  for(const path of ['/settings/user/security','/apps/passwords/','/apps/app_api/embedded/bee_flow/main/','/apps/unknown/#/login','/apps/unknown/#/%73ecurity','/apps/unknown/?token=do-not-send']){
    assert.deepEqual(await capture(overview,path),empty)
  }
  for(const modal of ['<dialog open>Unshared</dialog>','<div aria-modal="true">Unshared</div>','<input type="password">','<input autocomplete="one-time-code">']){
    assert.deepEqual(await capture(overview+modal),empty)
  }
  assert.deepEqual(await capture(main('<h1>Security settings</h1><p>Unshared</p>')),empty)
  assert.deepEqual(await capture(main('<h1>Passwords</h1><p>Unshared</p>')),empty)
  assert.deepEqual(await capture(main('<h2>Password</h2><p>Unshared</p>')),empty)
  assert.deepEqual(await capture(main('<table><tr><th>API key</th><th>Status</th></tr><tr><td>Unshared</td><td>Open</td></tr></table>')),empty)
  assert.deepEqual(await capture(main('<table><tr><td>Password</td><td><p>Unshared</p></td></tr></table>')),empty)
  assert.deepEqual(await capture(main('<dt>Token</dt><dd><p>Unshared</p></dd>')),empty)
  assert.deepEqual(await capture(main('<p>API key</p><p>Unshared</p>')),empty)
  assert.deepEqual(await capture(main('<strong>Password</strong><p>Unshared</p>')),empty)
  assert.deepEqual(await capture(main('<div class="form-row"><span class="label">Unshared</span><input value="Unshared"></div>')),empty)
  const clipped=main('<p style="white-space:nowrap;overflow:hidden;width:8ch;font:20px monospace">Visible hiddenword</p>')
  assert.deepEqual(items(await capture(clipped)),['Visible'])
  const cover='<div style="background:white;position:fixed;inset:0;z-index:10"></div>'
  assert.deepEqual(await capture(overview+cover),empty)

  const scrolling='<main id="app-content" style="height:40px;overflow:auto"><div style="font:14px/40px monospace"><p style="margin:0">Above</p><p style="margin:0">Below</p></div></main>'
  assert.deepEqual(items(await capture(scrolling)),['Above'])
  const afterScroll=await page.evaluate(()=>{
    document.querySelector('main').scrollTop=40
    return window.capture.genericPage(document)
  })
  assert.deepEqual(items(afterScroll),['Below'])
  const buttons='<button id="allowed">Create team</button><form><button>Unshared</button></form><nav><button>Unshared</button></nav><a href="/">Unshared</a><button hidden>Unshared</button><div class="draft"><button>Unshared</button></div>'
  await capture(frame(buttons))
  const permitted=await page.evaluate(()=>{
    const surface=window.capture.genericSurface(document)
    return [...document.querySelectorAll('button,a,nav,form')].filter(surface.accepts).map(el=>el.id)
  })
  assert.deepEqual(permitted,['allowed'])
  await capture(frame(buttons)+cover)
  assert.equal(await page.evaluate(()=>window.capture.genericSurface(document)?.accepts(document.getElementById('allowed'))),false)
  const content='<ul style="font:8px/12px monospace">'+Array.from({length:50},(_,i)=>'<li>Task '+i+' '+('example '.repeat(24))+'</li>').join('')+'</ul>'
  const large=await capture(main(content))
  assert.equal(items(large).length,20)
  assert.ok(items(large).every(item=>item.length<=200))
  assert.deepEqual(errors,[])
  assert.equal(requests.length,initial)
  console.log('OK native fallback content, privacy, actions, clipping, limits and no network')
}finally{
  await browser.close()
}
