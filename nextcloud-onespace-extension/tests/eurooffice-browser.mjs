// SPDX-License-Identifier: AGPL-3.0-or-later
// Real packaged modules and postMessage, synthetic editor, no live server.
// Run with node tests/eurooffice-browser.mjs or BROWSER=firefox / webkit.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {chromium,firefox,webkit} from 'playwright'
const release=fileURLToPath(new URL('../integrations/eurooffice/release.py',import.meta.url))
const renderer='https://office.invalid'
const sites=['https://cloud.example.invalid','https://werkplek:8443']
const editors={
  'onespace-excel':['cell','spreadsheeteditor','xlsx'],
  'onespace-word':['word','documenteditor','docx'],
  'onespace-powerpoint':['slide','presentationeditor','pptx'],
}
const tmp=mkdtempSync(join(tmpdir(),'office-package-'))
const output=join(tmp,'archives')
const engine=process.env.BROWSER||'chromium'
const local=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
let browser
try{
  execFileSync('python3',[release,'--output',output,...sites.flatMap(site=>['--origin',site])])
  const executablePath=process.env[engine.toUpperCase()+'_PATH']||(engine==='chromium'&&existsSync(local)?local:undefined)
  browser=await ({chromium,firefox,webkit})[engine].launch({executablePath})
  const manifest=JSON.parse(readFileSync(join(output,'manifest.json')))
  for(const plugin of manifest.plugins){
    const {id,guid,archive,directory,files}=plugin
    const [editorType,editor,ext]=editors[id]
    const path='/web-apps/apps/'+editor+'/main/index.html'
    const name='Proef.'+ext
    const type='onespace:'+id.slice('onespace-'.length)+':connect'
    const assets=new Map(Object.keys(files).map(file=>{
      const asset=directory+'/'+file
      return ['/sdkjs-plugins/'+asset,execFileSync('tar',['-xOzf',join(output,archive),asset])]
    }))
    const page=await browser.newPage({serviceWorkers:'block'})
    const errors=[]
    page.on('pageerror',err=>errors.push(err.message))
    const fakeEditor=`<!doctype html><script>
    const model={}
    window.Asc={editor:{documentTitle:${JSON.stringify(name)},getLogicDocument:()=>model,
      asc_registerCallback(){},asc_unregisterCallback(){}}}
    window.AscBuilder={Word:{Api:{}}}
    addEventListener('message',event=>{
      if(event.origin!==location.origin||event.source!==document.querySelector('iframe').contentWindow)return
      const {guid,type}=JSON.parse(event.data)
      if(guid!==${JSON.stringify(guid)}||type!=='initialize_internal')return
      // Register after the plug-in. Its first reply, if any, precedes the
      // marker on this same MessagePort, so negative assertions need no timeout.
      addEventListener('message',event=>{
        if(event.source===top&&event.ports.length===1)event.ports[0].postMessage({type:'observed'})
      })
      event.source.addEventListener('message',()=>{window.initialized=true},{once:true})
      event.source.postMessage(JSON.stringify({type:'init',guid,editorType:${JSON.stringify(editorType)}}),location.origin)
    })
    </script><iframe src="/sdkjs-plugins/${directory}/index.html"></iframe>`
    await page.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<iframe src="'+renderer+path+'"></iframe>'})
      if(url.origin===renderer&&url.pathname===path)return route.fulfill({contentType:'text/html',body:fakeEditor})
      if(url.origin===renderer&&assets.has(url.pathname))return route.fulfill({
        contentType:url.pathname.endsWith('.html')?'text/html':'text/javascript',body:assets.get(url.pathname),
      })
      errors.push(url.href)
      return route.abort()
    })
    for(const host of [...sites,'https://werkplek:9443','https://other.example.invalid']){
      await page.goto(host)
      await page.frame({url:renderer+path}).waitForFunction(()=>window.initialized,null,{timeout:4000})
      const reply=await page.evaluate(({name,type,renderer})=>new Promise((resolve,reject)=>{
        const {port1,port2}=new MessageChannel()
        const timer=setTimeout(()=>reject(new Error('Missing editor marker')),4000)
        port1.onmessage=event=>{clearTimeout(timer);port1.close();resolve(event.data.type)}
        document.querySelector('iframe').contentWindow.postMessage({type,name,version:1,editable:false},renderer,[port2])
      }),{name,type,renderer})
      assert.equal(reply,sites.includes(host)?'state':'observed',host+' '+id)
      assert.deepEqual(errors,[])
      console.log(engine,id,host,reply)
    }
    await page.close()
  }
}finally{
  await browser?.close()
  rmSync(tmp,{recursive:true,force:true})
}
