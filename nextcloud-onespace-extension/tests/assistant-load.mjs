// SPDX-License-Identifier: AGPL-3.0-or-later
// Serve the actual built shell in a subdirectory. A suspended optional
// download must never hold up Files. No server, chat or account is used.
import assert from 'node:assert/strict'
import {existsSync, readFileSync} from 'node:fs'
import {build} from 'vite'
import {workspace} from './host.mjs'
import {chromium, firefox, webkit} from 'playwright'

const site='https://cloud.invalid'
const home='/nc/index.php/apps/onespace/'
const files='/nc/index.php/apps/files/'
const js='/nc/custom_apps/onespace/js/'
const assistant='/nc/custom_apps/onespace_beeflow/js/assistant.js'
const app='/nc/index.php/apps/app_api/embedded/bee_flow/main'
const id='app_api_bee_flow_main'
const style=readFileSync(workspace+'/onespace/css/layout.css','utf8')+
  readFileSync('onespace_beeflow/css/integrations.css','utf8')
const scripts={}
for(const mode of ['layout','assistant']){
  const [bundle]=await build({root:mode==='layout'?workspace:process.cwd(),mode,logLevel:'error',build:{write:false}})
  scripts[mode]=bundle.output.find(file=>file.type==='chunk'&&file.isEntry).code
}
function pageHtml(current,registered){
  const state={current,enabled:true,preload:false,user:'demo',panel:registered?{
    provider:'onespace_beeflow',id,alias:'bee-flow',name:'Bee Flow',
    icon:'/nc/index.php/apps/app_api/proxy/bee_flow/img/app.svg',script:assistant+'?v=1.0.0',
    actions:{file:'Bestand bespreken met Bee Flow'}}:null,
    links:{onespace:home,files,[id]:app},apps:[{id,app:'app_api',name:'Bee Flow',href:app}]}
  return `<!doctype html><html lang="nl"><head><style>${style}</style></head>
    <body id="body-user">
    <header id="header"><div class="header-start"></div><div class="header-end"></div></header>
    <main id="content-vue" class="app-files">Folder<button class="wp-assistant-action">Draft</button></main>
    <script>window._nc_initial_state=new Map([['#initial-state-onespace-navigation',${JSON.stringify(state)}]])</script>
    <script src="${js}layout.js?v=test"></script></body></html>`
}
const chromiumPath=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const browser=await (process.env.BROWSER==='webkit'?webkit.launch({executablePath:process.env.WEBKIT_PATH})
  :process.env.BROWSER==='firefox'?firefox.launch()
  :chromium.launch({executablePath:process.env.CHROMIUM_PATH||(existsSync(chromiumPath)?chromiumPath:undefined)}))
try{
  for(const mode of ['slow','missing','disabled','revoked','incomplete','unusable','change-error']){
    const valid=mode==='slow'||mode==='revoked'
    const broken=['incomplete','unusable','change-error'].includes(mode)
    const p=await browser.newPage({serviceWorkers:'block'})
    const errors=[],imports=[]
    p.on('pageerror',err=>errors.push(err.message))
    const {promise,resolve}=Promise.withResolvers()
    p.setDefaultTimeout(7500)
    await p.route('**/*',async r=>{
      const url=new URL(r.request().url())
      if(url.origin!==site)return r.abort()
      if(url.pathname===home||url.pathname===files)return r.fulfill({contentType:'text/html',
        body:pageHtml(url.pathname===home?'onespace':'files',mode!=='disabled')})
      if(url.pathname===js+'layout.js')return r.fulfill({contentType:'text/javascript',body:scripts.layout})
      if(url.pathname===assistant){
        imports.push([r.request().frame()===p.mainFrame(),url.search])
        await promise
        if(valid)return r.fulfill({contentType:'text/javascript',body:scripts.assistant})
        if(broken)return r.fulfill({contentType:'text/javascript',body:`
          export const apiVersion=1
          export function connect(){
            window.connected=true
            if('${mode}'==='incomplete')return {}
            let changed=false
            return {
              change(){
                if(changed || '${mode}'==='unusable')throw new Error('test failure')
                changed=true
              },
              draft(){},suspend(){},resume(){},open(){},
              setEnabled(enabled){window.detached=!enabled},
            }
          }`})
        return r.abort()
      }
      return r.abort()
    })
    try{
      await p.goto(site+home+'#/files',{waitUntil:'domcontentloaded'})
      const pane=p.frameLocator('#wp-stage .wp-shown')
      await pane.locator('body.wp-pane[data-wp-app=files]').waitFor({timeout:2600})
      assert.equal(await pane.locator('.wp-assistant-action').isVisible(),false)
      assert.equal(await p.locator('.wp-bee-trigger').count(),0)
      const preference=enabled=>p.evaluate(enabled=>window.dispatchEvent(
        new CustomEvent('wp:preference-saved',{detail:{enabled,preload:false}})),enabled)
      if(mode==='revoked')await preference(false)
      resolve()
      if(broken)await p.waitForFunction(()=>window.connected)
      if(mode==='change-error')await p.waitForFunction(()=>window.oneSpaceHost.assistantReady)
      if(mode==='slow'){
        await p.locator('.wp-bee-trigger').waitFor()
        await pane.locator('.wp-assistant-action').waitFor()
        await preference(false)
        assert.equal(await pane.locator('.wp-assistant-action').isVisible(),false)
        assert.equal(await p.locator('.wp-bee-trigger').isVisible(),false)
        assert.equal(await p.evaluate(()=>window.oneSpaceHost.assistantReady),false)
        await preference(true)
        await p.locator('.wp-bee-trigger').waitFor()
        await pane.locator('.wp-assistant-action').waitFor()
      }
      if(mode==='revoked'){
        // A late module download cannot override a more recent preference.
        await p.evaluate(async script=>{await import(script)},assistant+'?v=1.0.0')
        assert.equal(await p.locator('.wp-bee-trigger').count(),0)
        assert.equal(await p.evaluate(()=>window.oneSpaceHost.assistantReady),false)
        await preference(true)
      }
      await p.locator('#wp-rail [data-app=home]').first().click()
      await p.locator('body[data-wp-view=home]').waitFor()
      await p.locator('#wp-rail [data-app=files]').first().click()
      await pane.locator('body.wp-pane[data-wp-app=files]').waitFor()
      assert.equal(await pane.locator('.wp-assistant-action').isVisible(),mode==='slow')
      assert.equal(await p.locator('.wp-bee-trigger').count(),mode==='slow'?1:0)
      assert.deepEqual(imports,mode==='disabled'?[]:[[true,'?v=1.0.0']])
      assert.equal(await p.evaluate(()=>window.oneSpaceHost.assistantReady),mode==='slow')
      if(mode==='unusable'||mode==='change-error')assert.equal(await p.evaluate(()=>window.detached),true)
      assert.deepEqual(errors,[])
      console.log('OK',mode,'Files → Home → Files')
    }catch(error){console.error(errors);throw error}
    finally{resolve();await p.close()}
  }
}finally{await browser.close()}
