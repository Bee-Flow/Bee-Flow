// SPDX-License-Identifier: AGPL-3.0-or-later
// Runs the shipped host and a local stand-in for the two AppAPI frames.
// No Nextcloud account or model is used. All requests must stay in the fixture.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {chromium,firefox,webkit} from 'playwright'
import {build} from 'vite'
const root=fileURLToPath(new URL('../',import.meta.url))
const [bundle]=await build({
  configFile:false,root,logLevel:'error',define:{'process.env.NODE_ENV':JSON.stringify('production')},
  build:{write:false,lib:{entry:'src/assistant/bee.js',name:'OneSpaceTest',formats:['iife']}},
})
const local=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const browser=await (process.env.BROWSER==='webkit'?webkit.launch({executablePath:process.env.WEBKIT_PATH})
  :process.env.BROWSER==='firefox'?firefox.launch()
  :chromium.launch({executablePath:process.env.CHROMIUM_PATH||(existsSync(local)?local:undefined)}))
const origin='https://onespace.invalid'
const id='app_api_bee_flow_main'
const app='/apps/app_api/embedded/bee_flow/main'
const compose='/apps/app_api/proxy/bee_flow/index.html'
const state={user:'demo',panel:{id,provider:'onespace_beeflow'},links:{[id]:app},apps:[{id,app:'app_api',href:app}]}
const css=readFileSync(root+'onespace_beeflow/css/integrations.css','utf8')
const style='body{--wp-paper:white;--wp-ink:#111;--wp-font:sans-serif;--wp-line:#888;--wp-base:#1859ba;--wp-rail-width:0px;--wp-shell-offset:48px;--wp-bottom:0px}#content{width:410px}.wp-assistant-logo{width:20px}button,a,input{min-height:28px}#wp-bee-panel iframe{min-height:110px}.list-item__anchor{display:block;width:120px}.rich-contenteditable__input{min-height:50px;border:1px solid}'
const home='<!doctype html><style>'+css+style+'</style><body class="wp-shell wp-modern" id="body-user"><header id="header"><div class="header-end"></div></header><main id="content"></main>'
const outer='<!doctype html><body class="wp-pane" data-wp-app="app_api"><script>window._nc_initial_state=new Map([["#initial-state-onespace-navigation",'+JSON.stringify(state)+']])</script><div id="content"><iframe src="'+compose+'"></iframe></div>'
const hub='<!doctype html><main>Test</main><script>window.reply=message=>window.postMessage.call(top,{version:1,...message},location.origin);window.events=[];addEventListener("message",e=>{if(e.origin!==location.origin||e.source!==top)return;const data=e.data;events.push(data);if(data.type==="onespace:hello")reply({type:"bee-flow:ready",capabilities:["draft-v1","page-context-v1","page-tools-v1"]});if(data.type==="onespace:context")reply({type:"bee-flow:context-result",id:data.id,status:data.context?"accepted":"cleared"})});history.replaceState({},"","/app/d/012abcde")</script>'
const overview='<div id="onespace-home"><div class="wp-resume"><div class="wp-caption"><div><strong>Alpha.md</strong><span>Project</span></div></div></div><div class="wp-row"><div class="wp-col-name"><strong>Beta.pdf</strong><strong hidden>Hidden</strong></div></div></div>'
const unknown='<h1>Forecast</h1><p>Weekly view</p><p data-private>Internal only</p><button id="week">Next week</button><button type="submit">Forbidden</button><button data-no-share>Hidden</button><button hidden>Not visible</button><button disabled>Disabled</button><button>Delete</button><button>Double</button><button>Double</button><input id="q" type="search" placeholder="Find forecast"><input type="text" name="otp" placeholder="Code"><input placeholder="Already filled" type="text" value="Do not read"><a href="https://elsewhere.invalid"><button>Leave</button></a><button style="margin-top:2000px">Offscreen</button>'
const talk='<div class="app-talk"><div class="conversation"><a href="/call/privateTestToken" class="list-item__anchor"><span class="list-item-content__name"><span class="text">Demo</span></span></a></div><div class="conversations-search"><input type="search"></div></div>'
const chat='<div class="app-talk"><div class="conversation-header__text"><span class="title">Demo</span></div><div class="messages-list__scroller"><div class="message-main__text">Visible brief</div></div><form class="new-message-form"><div contenteditable="true" role="textbox" class="rich-contenteditable__input"></div><button>Send</button></form></div>'
try{
  const p=await browser.newPage({serviceWorkers:'block',viewport:{width:1366,height:900}})
  p.setDefaultTimeout(5800)
  const unexpected=[]
  p.on('pageerror',err=>{unexpected.push(err.message);console.error(err.message)})
  const pages=new Map([['/apps/onespace/',home],[app,outer],[compose,hub]])
  await p.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin===origin&&route.request().method()==='GET'){
      if(pages.has(url.pathname))return route.fulfill({contentType:'text/html',body:pages.get(url.pathname)})
      if(url.pathname==='/apps/app_api/proxy/bee_flow/img/app.svg')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg"/>'})
    }
    unexpected.push(url.pathname)
    return route.abort()
  })
  await p.goto(origin+'/apps/onespace/')
  await p.addScriptTag({content:bundle.output[0].code})
  await p.evaluate(state=>{
    const root=document.querySelector('#content')
    let current=null
    window.count=0
    window.submitted=0
    window.nav=(app,html)=>{
      current=app&&{app,label:app.toUpperCase(),doc:document,key:app}
      root.innerHTML=html
      document.body.dataset.wpApp=app
      window.panel.change(app)
    }
    root.addEventListener('click',e=>{
      if(e.target.closest('#week,a.list-item__anchor')){e.preventDefault();window.count++}
    })
    root.addEventListener('submit',e=>{e.preventDefault();window.submitted++})
    window.panel=OneSpaceTest.connectBee(state,()=>current,()=>{})
    window.messages=()=>document.querySelector('#wp-bee-panel iframe').contentDocument.querySelector('#content iframe').contentWindow.events
  },state)
  const box=p.locator('#wp-bee-panel')
  const trigger=p.locator('.wp-bee-trigger')
  const action=box.locator('.wp-share-main')
  const join=box.locator('.wp-share-attach')
  const approve=box.locator('.wp-approval-accept')
  const deny=box.locator('.wp-approval-deny')
  const mode=box.locator('.wp-share-mode')
  const frame=p.frameLocator('#wp-bee-panel > iframe').frameLocator('#content > iframe').locator('main')
  const post=message=>frame.evaluate((el,message)=>el.ownerDocument.defaultView.reply(message),message)
  const latest=()=>p.evaluate(()=>messages().filter(d=>d.type==='onespace:context').at(-1)?.context)
  const count=()=>p.evaluate(()=>window.count)
  const context=async (app,after)=>{
    await p.waitForFunction(([app,after])=>{
      const c=messages().filter(d=>d.type==='onespace:context').at(-1)?.context
      return c?.app===app&&(!after||after!==c.pageId)
    },[app,after])
    await box.locator('.wp-sharing').waitFor()
    return latest()
  }
  const go=(app,html)=>p.evaluate(([app,html])=>window.nav(app,html),[app,html])
  const outcome=async (id,status)=>{
    await p.waitForFunction(([id,status])=>messages().some(d=>d.type==='onespace:page-action-result'&&d.id===id&&d.status===status),[id,status])
  }
  let seq=0
  async function ask(ctx,pattern,extra={}){
    const c=ctx.controls.find(c=>pattern.test(c.label))
    assert.ok(c,JSON.stringify(ctx.controls))
    const id='r'+(++seq)
    const m={type:'bee-flow:page-action',id,pageId:ctx.pageId,controlId:c.id,kind:c.kind,requiresApproval:false,...extra}
    await post(m)
    return m
  }
  const select=async key=>{
    await mode.evaluate((el,key)=>{el.focus();if(![...el.options].some(o=>o.value===key))throw Error(key)},key)
    // Keyboard selection produces a trusted change event, just like a user.
    const delta=await mode.evaluate((el,key)=>[...el.options].findIndex(o=>o.value===key)-el.selectedIndex,key)
    for(let n=0;n<Math.abs(delta);n++)await mode.press(delta>0?'ArrowDown':'ArrowUp')
    await mode.press('Tab')
    assert.equal(await mode.inputValue(),key)
  }
  await go('home',overview)
  await trigger.click()
  await frame.waitFor()
  await action.click()
  await join.waitFor()
  assert.equal(await latest(),undefined)
  await join.click()
  const first=await context('home')
  assert.equal(first.approval,'always')
  await p.evaluate(()=>window.panel.suspend())
  await p.waitForFunction(()=>messages().at(-1)?.suspended)
  assert.equal(await latest(),null)
  await go('weather',unknown)
  let c=await context('weather')
  assert.notEqual(c.pageId,first.pageId)
  assert.deepEqual(c.controls.map(c=>c.kind).sort(),['activate','fill'])
  assert.doesNotMatch(JSON.stringify(c),/Already filled|Internal only|Not visible|Hidden|Double|Code|Delete|Disabled|Do not read|Offscreen|className|selector|privateTestToken|href|https?:|@/)
  const a=await ask(c,/Next week/)
  await approve.waitFor()
  await approve.evaluate(el=>el.click())
  assert.equal(await count(),0)
  await deny.click()
  await outcome(a.id,'denied')
  await post(a)
  await outcome(a.id,'stale')
  const cancel=await ask(c,/Next week/)
  await approve.waitFor()
  await post({type:'bee-flow:page-cancel',id:cancel.id,pageId:c.pageId})
  await outcome(cancel.id,'stale')
  await approve.waitFor({state:'hidden'})
  const b=await ask(c,/Next week/)
  await approve.click()
  await outcome(b.id,'applied')
  assert.equal(await count(),1)
  await post(b)
  await outcome(b.id,'stale')
  assert.equal(await count(),1)
  const x=await ask(c,/Next week/,{selector:'body'})
  await outcome(x.id,'failed')
  const original=await ask(c,/Next week/)
  await approve.waitFor()
  await p.locator('#week').evaluate(el=>el.replaceWith(el.cloneNode(true)))
  await outcome(original.id,'stale')
  c=await context('weather',c.pageId)
  assert.equal(await count(),1)
  console.log('✓ Unfamiliar app, short-lived controls, review, refusal, replay, replacement and cancellation')
  await box.locator('.wp-share-toggle').click()
  await select('safe')
  await box.locator('.wp-share-toggle').click()
  c=await context('weather',c.pageId)
  assert.equal(c.approval,'safe')
  const q=await ask(c,/forecast/i,{value:'Tuesday'})
  await approve.waitFor()
  assert.equal(await p.locator('#q').inputValue(),'')
  await approve.press('Enter')
  await outcome(q.id,'applied')
  assert.equal(await p.locator('#q').inputValue(),'Tuesday')
  c=await context('weather',c.pageId)
  const old=await ask(c,/Next week/)
  await approve.waitFor()
  await p.locator('#content').evaluate(el=>el.insertAdjacentHTML('beforeend','<input type="password">'))
  await outcome(old.id,'stale')
  await box.locator('.wp-paused').waitFor()
  assert.equal(await latest(),null)
  await p.locator('input[type=password]').evaluate(el=>el.remove())
  c=await context('weather')
  await go('spreed',talk)
  const r=await context('spreed')
  await post({...old,id:'stale1',pageId:c.pageId})
  await outcome('stale1','stale')
  assert.equal(r.approval,'safe')
  assert.doesNotMatch(JSON.stringify(r),/privateTestToken|\/call\//)
  const bad=await ask(r,/Zoeken/,{value:'https://elsewhere.invalid'})
  await outcome(bad.id,'failed')
  const search=await ask(r,/Zoeken/,{value:'Demo'})
  await outcome(search.id,'applied')
  assert.equal(await p.locator('.conversations-search input').inputValue(),'Demo')
  const rooms=await context('spreed',r.pageId)
  const open=await ask(rooms,/Demo/)
  await approve.click()
  await outcome(open.id,'applied')
  assert.equal(await count(),2)
  await go('spreed',chat)
  const room=await context('spreed',rooms.pageId)
  const fill=await ask(room,/Concept/,{value:'Review this draft'})
  await approve.click()
  await outcome(fill.id,'applied')
  assert.equal(await p.locator('[contenteditable]').innerText(),'Review this draft')
  assert.equal(await p.evaluate(()=>window.submitted),0)
  const afterDraft=await context('spreed',room.pageId)
  assert.doesNotMatch(JSON.stringify(afterDraft),/Review this draft|Concept|Send/)
  console.log('✓ Password pause, automatic safe search, old app blocked, conversation opened and draft filled without sending')
  await box.locator('.wp-share-toggle').click()
  await select('read')
  await box.locator('.wp-share-toggle').click()
  await p.waitForFunction(()=>!messages().filter(d=>d.type==='onespace:context').at(-1)?.context?.pageId)
  await go('weather',unknown)
  assert.equal((await context('weather')).controls,undefined)
  await p.evaluate(()=>window.panel.suspend())
  await post({type:'bee-flow:context-remove'})
  await p.waitForFunction(()=>messages().at(-1)?.context===null&&!messages().at(-1).suspended)
  await go('home',overview)
  await action.click()
  await join.waitFor()
  assert.equal(await mode.inputValue(),'always')
  await box.locator('.wp-share-group input').last().uncheck()
  await join.click()
  const partial=await context('home')
  assert.equal(partial.controls,undefined)
  assert.equal(partial.sections.length,1)
  await go('weather',unknown)
  await context('weather')
  await go('home',overview)
  assert.deepEqual(await context('home'),partial)
  await box.locator('.wp-share-toggle').click()
  await box.locator('.wp-share-follow').uncheck()
  await go('weather',unknown)
  await box.locator('.wp-share-main[aria-pressed=false]').waitFor()
  await p.waitForFunction(()=>messages().filter(d=>d.type==="onespace:context").at(-1)?.context===null)
  assert.equal(await latest(),null)
  await action.click()
  await join.click()
  await context('weather')
  await trigger.click()
  await trigger.click()
  await box.locator('.wp-share-main[aria-pressed=false]').waitFor()
  await p.waitForFunction(()=>messages().filter(d=>d.type==="onespace:context").at(-1)?.context===null)
  assert.equal(await latest(),null)
  assert.deepEqual(unexpected,[])
  console.log('✓ Read-only mode, consent by app, explicit stop, chat switch during loading, no implicit sharing on panel reopen')
}finally{await browser.close()}
