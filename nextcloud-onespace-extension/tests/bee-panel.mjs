// SPDX-License-Identifier: AGPL-3.0-or-later
// Real OneSpace host, native DOM hit testing, synthetic AppAPI frames.
// All requests are fulfilled locally. No account, external server or model.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {chromium,firefox,webkit} from 'playwright'
import {build} from 'vite'

const root=fileURLToPath(new URL('../',import.meta.url))
const [bundle]=await build({
  configFile:false,root,logLevel:'error',define:{'process.env.NODE_ENV':JSON.stringify('production')},
  build:{write:false,lib:{entry:'src/assistant/bee.js',name:'PanelFixture',formats:['iife']}},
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
const integrated=readFileSync(root+'onespace_beeflow/css/integrations.css','utf8')
const style='body{--wp-paper:white;--wp-ink:#111;--wp-font:sans-serif;--wp-line:#888;--wp-base:#1859ba;--wp-rail-width:0px;--wp-shell-offset:48px;--wp-bottom:0px}#content{width:330px}.wp-assistant-logo{width:20px}#wp-bee-panel iframe{min-height:110px}'
const home='<!doctype html><style>'+integrated+style+'</style><body class="wp-shell wp-modern" id="body-user"><header id="header"><div class="header-end"></div></header><main id="content"><section id="onespace-home"><div class="wp-resume"><div class="wp-caption"><div><strong>Alpha.md</strong><span>Project</span></div></div></div><div class="wp-row"><div class="wp-col-name"><strong>Beta.pdf</strong><strong hidden>Hidden</strong></div></div></section></main>'
const outer='<!doctype html><body class="wp-pane" data-wp-app="app_api"><script>window._nc_initial_state=new Map([["#initial-state-onespace-navigation",'+JSON.stringify(state)+']])</script><div id="content"><iframe src="'+compose+'"></iframe></div>'
const hub=`<!doctype html><body><main>Offline test</main><script>
  window.pages=[]
  window.reply=message=>window.postMessage.call(top,{version:1,...message},location.origin)
  window.ready=enabled=>reply({type:'bee-flow:ready',capabilities:enabled?['draft-v1','page-context-v1']:['draft-v1']})
  addEventListener('message',e=>{
    if(e.origin!==location.origin||e.source!==top)return
    if(e.data.type==='onespace:hello')ready(true)
    if(e.data.type==='onespace:context'){
       pages.push(e.data.context)
       reply({type:'bee-flow:context-result',status:e.data.context?'accepted':'cleared',id:e.data.id})
    }
  })
  history.replaceState({home:'direct'},'','/app')
  ready(true)
</script>`
try{
  const p=await browser.newPage({serviceWorkers:'block',viewport:{width:1366,height:840}})
  p.setDefaultTimeout(5800)
  const unexpected=[]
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
    const surface=()=>({app:'home',label:'Home',key:'home',doc:document})
    const mount=state=>PanelFixture.connectBee(state,surface,()=>{})
    if(mount({...state,panel:null})!==null)throw Error('disabled connector')
    window.panel=mount(state)
  },state)
  const box=p.locator('#wp-bee-panel')
  const trigger=p.locator('.wp-bee-trigger')
  const action=box.locator('.wp-share-main')
  const join=box.locator('.wp-share-attach')
  const frame=p.frameLocator('#wp-bee-panel > iframe').frameLocator('#content > iframe').locator('main')
  const latest=()=>frame.evaluate(el=>el.ownerDocument.defaultView.pages.at(-1))
  const assertEvent=async expected=>{
    await p.waitForFunction(count=>{
      const outer=document.querySelector('#wp-bee-panel > iframe').contentDocument
      return outer.querySelector('#content > iframe').contentWindow.pages.length>=count
    },expected)
  }
  assert.equal(await box.locator('iframe').count(),0)
  await trigger.click()
  await frame.waitFor()
  await action.click()
  await join.waitFor()
  assert.equal(await latest(),undefined)
  await box.locator('.wp-share-group input').last().uncheck()
  // Scripted clicks and messages from an unrelated browsing context cannot consent.
  await join.evaluate(el=>el.click())
  await p.evaluate(()=>window.postMessage({type:'bee-flow:ready',version:1,capabilities:[]},location.origin))
  assert.equal(await latest(),undefined)
  await join.click()
  await assertEvent(1)
  assert.deepEqual((await latest()).sections,[{label:'Verder werken',items:['Alpha.md · Project']}])
  await box.locator('.wp-share-suggest').click()
  assert.match(await box.locator('#wp-bee-text').inputValue(),/startpagina/)
  await box.locator('.wp-bee-preview .wp-bee-icon').click()
  await frame.evaluate(el=>el.ownerDocument.defaultView.history.replaceState({},'','/app/d/012abcde'))
  await p.locator('.wp-caption strong').evaluate(el=>{el.textContent='Gamma.md'})
  await assertEvent(2)
  assert.deepEqual((await latest()).sections,[{label:'Verder werken',items:['Gamma.md · Project']}])
  await frame.evaluate(el=>el.ownerDocument.defaultView.reply({type:'bee-flow:context-remove'}))
  await assertEvent(3)
  assert.equal(await latest(),null)
  await action.click()
  await join.click()
  await assertEvent(4)
  await p.evaluate(()=>window.panel.change('files'))
  await assertEvent(5)
  assert.equal(await latest(),null)
  await frame.evaluate(el=>el.ownerDocument.defaultView.ready(false))
  await action.click()
  await join.waitFor({state:'hidden'})
  await box.locator('.wp-share-draft').click()
  assert.match(await box.locator('#wp-bee-text').inputValue(),/Gamma.md/)
  assert.equal(await latest(),null)
  await trigger.click()
  assert.deepEqual(unexpected,[])
  console.log('✓ Preview, selection, direct chat URL, live changes, removal, navigation and legacy draft')
}finally{await browser.close()}
