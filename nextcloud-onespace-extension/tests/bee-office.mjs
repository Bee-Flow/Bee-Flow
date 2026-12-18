// SPDX-License-Identifier: AGPL-3.0-or-later
// Private browser fixture. Exercise a real two-origin message relay and
// Nextcloud wrapper, without loading a document, using a service or logging in.
// Integration check on a real EuroOffice server with disposable files:
// In DOCX and PPTX, use Insert → Smart Picker twice on the same text, then
// close the editor and reopen the saved file from Nextcloud. ODS still
// uses the manual selection path. Live XLSX has its own Excel tests.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {chromium,firefox} from 'playwright'

const local=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const browser=await (process.env.BROWSER==='firefox'?firefox.launch():chromium.launch({executablePath:process.env.CHROMIUM_PATH||(existsSync(local)?local:undefined)}))
const home='https://cloud.invalid'
const origin='https://office.invalid'
const errors=[]
try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1250,height:800}})
  page.setDefaultTimeout(12000)
  page.on('pageerror',error=>errors.push(error.message))
  const editors={word:'documenteditor',slide:'presentationeditor',cell:'spreadsheeteditor'}
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    const type=url.searchParams.get('type')||'slide'
    const mode=url.searchParams.has('view')?'&mode=view':''
    const html=body=>route.fulfill({contentType:'text/html',body})
    const js=body=>route.fulfill({contentType:'text/javascript',body})
    if(url.origin===home&&url.pathname==='/apps/files/')return html(`<!doctype html>
      <html lang="nl"><head><script type="importmap">{"imports":{"@nextcloud/initial-state":"/state.js"}}</script></head>
      <body><iframe id="euroofficeFrame" width="800" height="600" src="/apps/eurooffice/45?type=${type}${mode?'&view':''}"></iframe>
      <div id="wp-bee-panel"><div id="wp-bee-office"></div></div>
      <script type="module">
        import {mountOffice,officePage,officeSurface,officeActions,closeOffice,isOfficeControl} from '/bee-office.js'
        import {currentPage} from '/bee-page.js'
        import {pageControls} from '/bee-controls.js'
        const container=document.querySelector('#wp-bee-office')
        const frame=document.querySelector('iframe')
        const events=[],copies=[]
        Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>copies.push(text)}})
        const owner={app:'files',doc:document,label:'Bestanden',screenSupport:true,screenOnly:true}
        window.OC={getCurrentUser:()=>({uid:'test'})}
        const options={editable:()=>ui.write,changed:()=>events.push('changed'),notify:msg=>events.push(msg)}
        window.hostCalls=0
        window.OCA={Eurooffice:{onSmartPickerRequest(){if(!this.showSmartPicker)hostCalls++}}}
        addEventListener('message',e=>{if(e.data?.method==='editorRequestSmartPicker')OCA.Eurooffice.onSmartPickerRequest()})
        function list(){
          const out=[]
          officeActions(owner,{visible:el=>!!el.getBoundingClientRect().width,add:(el,label,action)=>{
            if(!isOfficeControl(el)||!action.mutation||!action.binding)throw Error('Missing local binding')
            out.push({el,label,...action})
          }})
          return out
        }
        window.ui={
          events,copies,frame,write:true,list,
          mount:()=>mountOffice(owner,container,options),close:()=>closeOffice(document),
          context:()=>currentPage(owner),
          actions:()=>pageControls(owner,currentPage(owner)).map(a=>[a.id,a.kind,a.mutation]),
          api:()=>frame.contentWindow.OCA.Eurooffice,
          surface:()=>!!officeSurface(owner),selection:()=>officePage(owner)?.sections[0]?.items,
          controls:()=>list().map(a=>a.kind),
          run(kind,text){
            this.abort=new AbortController()
            this.result=list().find(a=>a.kind===kind).run(text,this.abort.signal)
          }
        }
      </script></body></html>`)
    if(url.origin===home&&url.pathname==='/apps/eurooffice/45')return html(`<!doctype html>
      <html><body><div id="app"><iframe width="740" height="510" src="${origin}/9/web-apps/apps/${editors[type]}/main/index.html?type=desktop${mode}"></iframe></div>
      <script src="${origin}/web-apps/apps/api/documents/api.js"></script>
      <script>
        const editor=document.querySelector('iframe')
        const sdk={enabled:[],inserted:[],notify:true,
          setAssistantAvailable(value){this.enabled.push(value)},
          insertPlainText(value){
            this.inserted.push(value)
            if(this.notify)editor.contentWindow.postMessage('changed','${origin}')
          }
        }
        window.OCA={Eurooffice:{
          AppName:'eurooffice',inframe:true,fileId:45,filePath:'/private/Test.${type==='cell'?'ods':'pptx'}',documentType:'${type}',
          currentWindow:parent,currentUser:{uid:'test'},docEditor:sdk
        }}
        addEventListener('message',e=>{
          if(e.origin!=='${origin}'||e.source!==editor.contentWindow||typeof e.data!=='string')return
          const info=JSON.parse(e.data)
          if(info.event==='onRequestSmartPicker')parent.postMessage({method:'editorRequestSmartPicker',param:info.data},'${home}')
        })
      </script></body></html>`)
    if(url.origin===origin&&url.pathname.endsWith('/main/index.html'))return html(`<!doctype html><body><script>
      window.message=(event,data)=>parent.postMessage(JSON.stringify({event,data}),'${home}')
      addEventListener('message',e=>{if(e.data==='changed')message('onDocumentStateChange',true)})
    </script></body>`)
    if(url.origin===origin&&url.pathname.endsWith('/api.js'))return js('')
    if(url.origin===home&&url.pathname==='/state.js')return js('export const loadState=()=>({})')
    if(url.origin===home&&/^\/(?:bee-[a-z-]+|i18n)\.js$/.test(url.pathname))return js(readFileSync(new URL((url.pathname.startsWith('/bee-')?'../src/assistant':'../src')+url.pathname,import.meta.url),'utf8'))
    return route.abort()
  })
  const load=async(type='slide',view=false)=>{
    await page.goto(home+'/apps/files/?type='+type+(view?'&view':''))
    assert.equal(await page.evaluate(()=>ui.mount()),true)
  }
  const renderer=()=>page.frames().find(f=>f.url().startsWith(origin))
  const choose=(selectedText,source='toolbar')=>renderer().evaluate(({selectedText,source})=>message('onRequestSmartPicker',{selectedText,source}),{selectedText,source})
  const activate=()=>page.evaluate(()=>{ui.run('activate')})
  const replace=text=>page.evaluate(value=>{ui.run('fill',value)},text)
  const result=()=>page.evaluate(()=>ui.result)
  const selected=()=>page.evaluate(()=>ui.selection())
  const controls=()=>page.evaluate(()=>ui.controls())
  const writes=()=>page.evaluate(()=>ui.api().docEditor.inserted)
  const share=async value=>{
    await activate()
    await choose(value)
    assert.equal(await result(),true)
  }

  for(const type of ['slide','word','cell']){
    await load(type)
    assert.deepEqual(await controls(),['activate'])
    const context=await page.evaluate(()=>ui.context())
    assert.equal(context.title,type==='cell'?'Test.ods':'Test.pptx')
    assert.equal(context.sections.length,1)
    assert.deepEqual(await page.evaluate(()=>ui.actions()),[['c1','activate',true]])
    await choose('Unrequested')
    await page.waitForFunction(()=>hostCalls===1)
    assert.equal(await selected(),undefined)
    await share('OneSpace proef')
    assert.deepEqual(await selected(),['OneSpace proef'])
    assert.deepEqual(await controls(),['activate','fill'])
    assert.equal(await page.evaluate(()=>ui.mount()),true)
    assert.deepEqual(await page.evaluate(()=>ui.context().sections[1].items),['OneSpace proef'])
    assert.deepEqual(await page.evaluate(()=>ui.actions()),[['c1','activate',true],['c2','fill',true]])
    await replace('Nieuw')
    assert.deepEqual(await writes(),[])
    if(type==='cell'){
      assert.equal(await result(),true)
      const input=page.locator('#wp-bee-office input')
      assert.equal(await input.inputValue(),'Nieuw')
      assert.equal(await input.isEditable(),false)
      assert.deepEqual(await writes(),[])
      assert.deepEqual(await controls(),[])
      assert.deepEqual(await page.evaluate(()=>ui.actions()),[])
      const copy=page.locator('[data-wp-office=copy]')
      await copy.evaluate(el=>el.click())
      assert.deepEqual(await page.evaluate(()=>ui.copies),[])
      assert.deepEqual(await selected(),['OneSpace proef'])
      await copy.click()
      assert.deepEqual(await page.evaluate(()=>ui.copies),['Nieuw'])
      await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw new Error('Clipboard disabled')}})
      await copy.click()
      assert.equal(await input.evaluate(el=>document.activeElement===el&&el.selectionStart===0&&el.selectionEnd===el.value.length),true)
      assert.deepEqual(await page.evaluate(()=>ui.copies),['Nieuw'])
      assert.deepEqual(await writes(),[])
      await page.locator('[data-wp-office=cancel]').click()
      assert.equal(await input.inputValue(),'')
      assert.deepEqual(await controls(),['activate','fill'])
      continue
    }
    await choose('OneSpace proef')
    assert.equal(await result(),true)
    assert.deepEqual(await writes(),['Nieuw'])
    assert.equal(await selected(),undefined)
    assert.equal(await page.evaluate(()=>hostCalls),1)
    assert.deepEqual(await page.evaluate(()=>ui.api().docEditor.enabled),[true,false,true,false])
    await choose('Native after')
    await page.waitForFunction(()=>hostCalls===2)
    assert.equal(await selected(),undefined)
  }

  await load('cell')
  for(const text of ['=1+1','+1','@test','\t=calc','ab\tcd','\n','https://invalid','token: abc','x'.repeat(3001)]){
    await activate()
    await choose(text)
    assert.equal(await result(),false)
    assert.equal(await selected(),undefined)
  }
  await share('Celfragment')
  for(const value of ['=1+1','+100','\t=calc','\n','https://invalid','token: value','ab\tcd']){
    await replace(value)
    assert.equal(await result(),false)
  }
  assert.deepEqual(await writes(),[])

  await load('slide',true)
  await share('Alleen lezen')
  assert.deepEqual(await controls(),['activate'])
  assert.deepEqual(await writes(),[])

  await load()
  await activate()
  await page.evaluate(()=>{
    const relay={method:'editorRequestSmartPicker',param:{source:'toolbar',selectedText:'Spoof'}}
    window.dispatchEvent(new MessageEvent('message',{source:ui.frame.contentWindow,origin:location.origin,data:relay}))
    ui.frame.contentWindow.parent.postMessage(relay,location.origin)
  })
  await choose('Menu','contextmenu')
  await page.waitForFunction(()=>hostCalls>=3)
  assert.equal(await selected(),undefined)
  await choose('Een tekst')
  assert.equal(await result(),true)
  assert.deepEqual(await selected(),['Een tekst'])
  await replace('Gewijzigd')
  await choose('Andere tekst')
  assert.equal(await result(),false)
  assert.deepEqual(await writes(),[])
  assert.equal(await selected(),undefined)
  await share('Een tekst')
  await replace('Gewijzigd')
  await page.evaluate(()=>{ui.write=false})
  await choose('Een tekst')
  assert.equal(await result(),false)
  assert.deepEqual(await writes(),[])
  assert.deepEqual(await controls(),['activate'])
  await page.evaluate(()=>{ui.write=true;ui.mount()})
  await share('Een tekst')
  await page.evaluate(()=>{ui.old=ui.list()[1]})
  await page.locator('[data-wp-office=remove]').click()
  assert.equal(await selected(),undefined)
  await share('Een tekst')
  assert.equal(await page.evaluate(()=>ui.old.run('Nieuw',new AbortController().signal)),false)
  await replace('Niet uitvoeren')
  await page.evaluate(()=>ui.abort.abort())
  assert.equal(await result(),false)
  await choose('Een tekst')
  await page.waitForFunction(()=>hostCalls>=4)
  assert.deepEqual(await writes(),[])

  await replace('Niet uitvoeren')
  await page.evaluate(()=>ui.close())
  assert.equal(await result(),false)
  assert.equal(await selected(),undefined)
  assert.deepEqual(await controls(),[])
  await choose('Een tekst')
  await page.waitForFunction(()=>hostCalls>=5)
  assert.deepEqual(await writes(),[])
  await page.evaluate(()=>ui.mount())
  await page.locator('[data-wp-office=selection]').click()
  await choose('Handmatig')
  await page.waitForFunction(()=>!!ui.selection())
  await page.locator('[data-wp-office=replace]').click()
  await page.getByPlaceholder('Vervangende tekst').fill('Handmatig bevestigd')
  assert.deepEqual(await selected(),['Handmatig'])
  await page.locator('[data-wp-office=apply]').click()
  await choose('Handmatig')
  await page.waitForFunction(()=>!ui.selection())
  assert.deepEqual(await writes(),['Handmatig bevestigd'])
  await share('Verouderd')
  await renderer().evaluate(()=>message('onDocumentStateChange',true))
  await page.waitForFunction(()=>!ui.selection())
  await share('Sessie')
  await page.evaluate(()=>{ui.frame.hidden=true})
  assert.equal(await selected(),undefined)
  assert.deepEqual(await controls(),[])
  await page.evaluate(()=>{ui.frame.hidden=false;ui.api().currentUser.uid='other'})
  assert.equal(await page.evaluate(()=>ui.surface()),false)
  assert.equal(await selected(),undefined)
  await load('word')
  await page.evaluate(()=>{
    const api=ui.api()
    api.shareToken='public'
    if(ui.surface())throw Error('Shared document accepted')
    api.shareToken=null
    api.inviewer=true
    if(ui.surface())throw Error('Viewer accepted')
    api.inviewer=false
    api.template=true
    if(ui.surface())throw Error('Template accepted')
    api.template=false
    const button=ui.list()[0].el
    const label=button.textContent
    button.textContent='Other command'
    if(ui.list().length)throw Error('Modified command accepted')
    button.textContent=label
    ui.frame.contentWindow.OCP={InitialState:{loadState:()=>true}}
  })
  await share('Een '.repeat(280))
  assert.equal((await selected()).every(item=>item.length<=400),true)
  assert.deepEqual(await page.evaluate(()=>ui.api().docEditor.enabled),[])
  await page.evaluate(()=>{ui.api().docEditor.notify=false})
  await replace('Test')
  await choose('Een '.repeat(280))
  await page.waitForFunction(()=>ui.api().docEditor.inserted.length===1)
  await page.evaluate(()=>{
    const wrapper=ui.frame.contentWindow
    const data={event:'onDocumentStateChange',data:true}
    wrapper.dispatchEvent(new MessageEvent('message',{source:wrapper,origin:'https://office.invalid',data}))
    wrapper.postMessage(data,location.origin)
  })
  await renderer().evaluate(()=>message('onError',{}))
  assert.equal(await result(),false)
  assert.equal(await selected(),undefined)
  await page.clock.install()
  await activate()
  await page.clock.fastForward(41000)
  assert.equal(await result(),false)
  await share('Tijdelijk')
  await page.clock.fastForward(181000)
  assert.equal(await selected(),undefined)
  assert.deepEqual(await controls(),['activate'])
  assert.deepEqual(errors,[])
  console.log('EuroOffice selection, relay, cancellation and editing checks passed')
}finally{
  await browser.close()
}
