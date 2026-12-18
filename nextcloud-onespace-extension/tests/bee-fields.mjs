// SPDX-License-Identifier: AGPL-3.0-or-later
// Native controls, focus and clipping need a real layout engine. No build,
// live Nextcloud account or Bee Flow service participates in this test.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {chromium,firefox} from 'playwright'

const local=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const browser=await (process.env.BROWSER==='firefox'?firefox.launch():chromium.launch({executablePath:process.env.CHROMIUM_PATH||(existsSync(local)?local:undefined)}))
try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1200,height:840}})
  const errors=[],requests=[]
  page.on('pageerror',error=>errors.push(error.message))
  const start='https://onespace.invalid/apps/new-local-app/'
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    requests.push(url.href)
    if(url.href===start)return route.fulfill({contentType:'text/html',body:`<!doctype html>
      <html lang="nl"><head><script type="importmap">{"imports":{"@nextcloud/initial-state":"/state.js"}}</script>
      <style>body,select,button,input,textarea {font:16px sans-serif}
        label{display:block;margin:10px}select{width:205px} main{min-height:180px}
      </style></head>
      <body><main></main><button id="outside">Elders</button><div id="wp-bee-panel"><button>Goedkeuren</button></div>
      <script type="module">
        import {fieldActions,closeFields} from '/bee-fields.js'
        import {visibleReader} from '/bee-native.js'
        import {canHit} from '/bee-controls.js'
        const main=document.querySelector('main')
        const events=[]
        for(const name of ['input','change','submit','keydown']){
          document.addEventListener(name,e=>{if(e.type==='submit')e.preventDefault();events.push(name)})
        }
        const controls=(root=main,visible=canHit)=>{
          const list=[]
          const add=(element,label,options)=>list.push({element,label,...options})
          const doc=root.ownerDocument
          fieldActions({doc,app:'new-local-app'},{root,read:visibleReader(doc).read,visible,add})
          if(list.some(x=>!x.mutation||!x.unknown||x.safe||!x.binding||!['fill','activate'].includes(x.kind)))throw Error('Missing approval')
          return list
        }
        window.ui={
          events,controls,main,close:()=>closeFields(document),
          mount(html){
            closeFields(document)
            main.innerHTML=html
            events.length=0
            return this.labels()
          },
          labels(){return controls().map(c=>c.label)},
          get(label){return controls().find(c=>c.label===label)}
        }
      </script></body></html>`})
    if(url.origin!==new URL(start).origin)return route.abort()
    if(url.pathname==='/apps/new-local-app/frame')return route.fulfill({contentType:'text/html',body:`<!doctype html>
      <main><label for="field">Herhaling</label>
      <select style="width:160px" id="field"><option>Geen</option><option>Wekelijks</option></select></main>`})
    if(url.pathname==='/state.js')return route.fulfill({contentType:'text/javascript',body:'export const loadState=(app,key,fallback)=>fallback'})
    if(!/^\/(?:bee-[a-z-]+|i18n)\.js$/.test(url.pathname))return route.abort()
    return route.fulfill({contentType:'text/javascript',body:readFileSync(new URL((url.pathname.startsWith('/bee-')?'../src/assistant':'../src')+url.pathname,import.meta.url))})
  })
  await page.goto(start)
  await page.waitForFunction(()=>window.ui)
  const initial=requests.length
  const mount=html=>page.evaluate(html=>ui.mount(html),html)
  const labels=()=>page.evaluate(()=>ui.labels())
  const run=(label,value)=>page.evaluate(([label,value])=>ui.get(label)?.run(value),[label,value])

  const plain='<form><label for="title">Titel</label><input id="title">'+
    '<label><strong>Omschrijving</strong> <textarea></textarea></label>'+
    '<label>Afgerond <input type="checkbox"></label><label>Rood <input type="radio" name="color"></label>'+
    '<label>Groen <input type="radio" name="color" checked></label><button>Opslaan</button></form>'+
    '<input type="search" placeholder="Zoeken">'
  assert.deepEqual(await mount(plain),['Invullen · Titel','Invullen · Omschrijving','“Afgerond” aanvinken','Kies “Rood”','Invullen · Zoeken'])
  assert.deepEqual(await page.evaluate(()=>ui.events),[])
  assert.equal(await run('Invullen · Titel','Nieuwe titel'),true)
  assert.equal(await run('Invullen · Omschrijving','Eén regel'),true)
  assert.equal(await run('Invullen · Zoeken','Projecten'),true)
  assert.deepEqual(await page.evaluate(()=>ui.events),['input','input','input'])
  assert.equal(await page.locator('#title').inputValue(),'Nieuwe titel')
  assert.equal(await run('“Afgerond” aanvinken'),true)
  assert.equal(await run('Kies “Rood”'),true)
  assert.deepEqual(await labels(),['“Afgerond” uitvinken','Kies “Groen”'])
  assert.equal(await run('“Afgerond” uitvinken'),true)
  assert.deepEqual(await page.evaluate(()=>ui.events),['input','input','input','input','change','input','change','input','change'])

  await mount('<label>Titel<input maxlength=5></label>')
  for(const value of ['','  ','123456','a\nb','x@x','x.de'])assert.equal(await run('Invullen · Titel',value),false)
  assert.equal(await page.evaluate(async()=>{
    const action=ui.controls()[0]
    action.element.addEventListener('focus',()=>{action.element.value='Mijn eigen tekst'})
    return action.run('Test')
  }),false)
  assert.equal(await page.locator('main input').inputValue(),'Mijn eigen tekst')
  assert.deepEqual(await page.evaluate(()=>{
    ui.main.innerHTML='<label>Titel<input value="Concept"></label><label>Notitie<textarea>Concept</textarea></label><input placeholder="Zoeken" value="Concept">'
    for(const field of ui.main.querySelectorAll('input,textarea')){
      Object.defineProperty(field,'value',{get(){throw Error('Read an existing field')}})
    }
    return ui.labels()
  }),[])

  const show='Keuzes voor Herhaling tonen',close='Keuzes voor Herhaling sluiten'
  const weekly='Kies “Wekelijks” voor Herhaling'
  const select=attrs=>'<form><label>Herhaling <select '+attrs+'><option selected>Nooit</option>'+
    '<option hidden>Verborgen</option><option>Wekelijks</option><option disabled>Geblokkeerd</option>'+
    '<option>Kies een veel te lange tekst die halverwege afgebroken wordt</option>'+
    '<option>Verwijderen</option><option>Extra</option><option>Later</option></select></label></form>'
  assert.deepEqual(await mount(select('style="height:34px!important"')),[show])
  assert.deepEqual(await page.evaluate(()=>{
    const select=ui.main.querySelector('select')
    Object.defineProperty(select,'options',{get(){throw Error('Read all options')}})
    for(const option of select.querySelectorAll('option')){
      if(option.hidden||option.index>5)Object.defineProperty(option,'label',{get(){throw Error('Read hidden option')}})
    }
    return ui.labels()
  }),[show])
  assert.equal(await run(show),true)
  assert.deepEqual(await labels(),[close,weekly])
  await page.locator('#wp-bee-panel button').click()
  assert.deepEqual(await labels(),[close,weekly])
  assert.equal(await run(weekly),true)
  assert.deepEqual(await page.evaluate(()=>{
    const el=ui.main.querySelector('select')
    return [el.selectedIndex,el.getAttribute('size'),el.style.height,el.style.getPropertyPriority('height'),ui.events]
  }),[2,null,'34px','important',['input','change']])
  assert.deepEqual(await labels(),[show])

  await mount(select('size="1"'))
  for(const dismiss of [()=>page.keyboard.press('Escape'),()=>page.locator('#outside').focus(),()=>page.evaluate(()=>ui.close()),()=>run(close)]){
    assert.equal(await run(show),true)
    await dismiss()
    assert.equal(await page.locator('main select').getAttribute('size'),'1')
  }
  assert.deepEqual(await mount(select('size=5')),[weekly])
  assert.equal(await page.evaluate(async()=>{
    const action=ui.controls()[0]
    const row=ui.main.querySelectorAll('option')[2]
    row.value='different'
    return action.binding!==ui.controls()[0].binding&&!(await action.run())
  }),true)
  assert.equal(await page.evaluate(async()=>{
    const action=ui.controls()[0]
    action.element.scrollTop=500
    return action.run()
  }),false)
  assert.deepEqual(await labels(),['Kies “Extra” voor Herhaling','Kies “Later” voor Herhaling'])
  assert.equal(await run('Kies “Later” voor Herhaling'),true)
  assert.equal(await page.locator('main select').getAttribute('size'),'5')
  assert.deepEqual(await mount('<label>Filters<select multiple size=3><option selected>Blauw</option><option>Rood</option></select></label>'),
    ['“Blauw” deselecteren voor Filters','Kies “Rood” voor Filters'])
  assert.equal(await run('Kies “Rood” voor Filters'),true)
  assert.equal(await run('“Blauw” deselecteren voor Filters'),true)
  assert.equal(await page.locator('main select option:checked').innerText(),'Rood')

  assert.deepEqual(await mount('<button role="tab" aria-selected="true">Tabel</button>'+
    '<button role="tab" aria-selected="false">Kalender</button> <div role="switch" aria-checked="false">Herinneringen</div>'+
    '<button role="tab">Onbekend</button>'),['Tabblad “Kalender” openen','“Herinneringen” inschakelen'])
  await page.evaluate(()=>{
    for(const action of ui.controls()){
      const el=action.element
      el.addEventListener('click',()=>el.setAttribute(el.matches('[role=tab]')?'aria-selected':'aria-checked','true'))
    }
  })
  assert.equal(await run('Tabblad “Kalender” openen'),true)
  assert.equal(await run('“Herinneringen” inschakelen'),true)
  assert.deepEqual(await labels(),['“Herinneringen” uitschakelen'])
  assert.equal(await page.evaluate(async()=>{
    const action=ui.controls()[0]
    action.element.textContent='Een ander doel'
    return action.run()
  }),false)

  assert.deepEqual(await mount('<span id="tips">Suggesties</span><button aria-labelledby="tips" aria-checked="false" role="switch"><span></span></button>'+
    '<button role="checkbox" aria-checked="true">Zichtbaar</button> <button role="radio" aria-checked="false">Lijst</button>'),
    ['“Suggesties” inschakelen','“Zichtbaar” uitvinken','Kies “Lijst”'])

  const deny='<label hidden>Uit<input></label><label>Uit<input readonly></label><label>Uit<input disabled></label>'+
    '<label>Uit<input type="password"></label><label>Uit<input autocomplete="current-password"></label>'+
    '<input type="search" placeholder="Zoeken" style="width:22px"><input aria-label="Alleen verborgen">'+
    '<label>Uit<input id="apiToken"></label><label>Uit<input autocomplete="webauthn"></label><label>Uit<input inputmode="numeric"></label><label>Uit<input name="cc_number"></label>'+
    '<form><label>Titel<input></label><button>Verzenden</button></form><form><label>Titel<input></label><input type="password"></form>'+
    '<form action="https://other.invalid"><label>Titel<input></label></form>'+
    '<label>Afgerond <span hidden>en verwijderen</span><input type=checkbox></label>'+
    '<button role="switch" aria-checked="mixed">Gemengd</button>'+
    '<a href="/abc"><button role="tab" aria-selected="false">Openen</button></a>'+
    '<form><button role="tab" aria-selected="false">Openen</button></form>'+
    '<div style="width:32px;overflow:hidden;white-space:nowrap"><label for="clip">Een onleesbaar label</label></div><input id="clip">'
  assert.deepEqual(await mount(deny),[])
  for(const label of ['Verwijderen','Send','Download','Machtigingen','Betalen','Wachtwoord','Share','API key','E-mailadres','https://example.invalid','12345678']){
    assert.deepEqual(await mount('<label>'+label+' <input type=checkbox></label>'),[])
  }
  assert.deepEqual(await mount('<form action="/apps/new-local-app/items"><label>Naam<input></label></form>'),['Invullen · Naam'])
  assert.deepEqual(await mount('<form action="/apps/new-local-app/export"><label>Naam<input></label></form>'),[])
  assert.deepEqual(await mount('<label for="danger"><span role="tab" aria-selected="false">Lijst</span></label><input id="danger" type=submit>'),[])
  assert.deepEqual(await mount('<span id="label">Omschrijving</span><input aria-labelledby="label">'),['Invullen · Omschrijving'])
  assert.deepEqual(await mount('<span id="label">Omschrijving</span><label>Verwijderen<input aria-labelledby="label" type=checkbox></label>'),[])
  assert.deepEqual(await mount('<textarea id="existing">Concept</textarea><input aria-labelledby="existing">'),[])
  assert.deepEqual(await mount('<span id="note">Overzicht</span><button aria-labelledby="note" role="tab" aria-selected="false">Delen</button>'),[])
  assert.deepEqual(await mount('<form><h3>Betaling</h3><label>Naam<input></label></form>'),[])
  assert.deepEqual(await mount('<form><input name="cardNumber"><label>Naam<input></label></form>'),[])
  await mount('<label>Zoekterm<input></label>')
  assert.equal(await page.evaluate(async()=>{
    const action=ui.controls()[0]
    const overlay=document.createElement('div')
    overlay.style='position:fixed;inset:0;background:white;z-index:10'
    ui.main.append(overlay)
    return action.run('Voorbeeld')
  }),false)
  assert.deepEqual(await mount('<label>Achtergrond<input></label><dialog open><label>Onderwerp<input></label></dialog>'),[])
  assert.deepEqual(await page.evaluate(()=>{
    const visible=el=>{
      const r=el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
    }
    return ui.controls(ui.main.querySelector('dialog'),visible).map(c=>c.label)
  }),['Invullen · Onderwerp'])
  assert.equal(requests.length,initial)
  assert.deepEqual(await mount('<div role="dialog"><h3>Beveiliging</h3><label>Naam<input></label></div>'),[])
  assert.deepEqual(await page.evaluate(()=>ui.controls(ui.main.querySelector('[role=dialog]'),()=>true).map(c=>c.label)),[])
  // The host panel must remain usable while the same-origin app is focused.
  await mount('<div id="wp-stage"><iframe data-wp-pane="new-local-app" class="wp-app-pane wp-shown" width="650" height="250" src="/apps/new-local-app/frame"></iframe></div>')
  await page.frameLocator('iframe').locator('select').waitFor()
  assert.equal(await page.evaluate(async()=>{
    ui.child=()=>document.querySelector('iframe').contentDocument.querySelector('main')
    return ui.controls(ui.child())[0]?.run()
  }),true)
  await page.locator('#wp-bee-panel button').click()
  assert.deepEqual(await page.evaluate(()=>ui.controls(ui.child()).map(c=>c.label)),[close,weekly])
  assert.equal(await page.evaluate(async()=>{
    const choice=ui.controls(ui.child())[1]
    document.querySelector('iframe').classList.remove('wp-shown')
    return choice.run()
  }),false)
  assert.deepEqual(requests.slice(initial),['https://onespace.invalid/apps/new-local-app/frame'])
  assert.deepEqual(errors,[])
  console.log('Bee Flow field controls passed (native choices, drafts, revalidation, privacy, no submit or requests).')
}finally{await browser.close()}
