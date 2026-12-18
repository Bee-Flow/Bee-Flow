// SPDX-License-Identifier: AGPL-3.0-or-later
// Exercise the source modules against synthetic Nextcloud surfaces only.
// There is no live server or account. Fail if any external request is made.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {chromium,firefox,webkit} from 'playwright'

const shell=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const kind=process.env.BROWSER||'chromium'
const executablePath=kind==='webkit'?process.env.WEBKIT_PATH:kind==='chromium'?(process.env.CHROMIUM_PATH||(existsSync(shell)?shell:undefined)):undefined
const browser=await ({chromium,firefox,webkit})[kind].launch({executablePath})
try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1250,height:840}})
  const errors=[],requests=[]
  const start='https://onespace.invalid/cloud/index.php/apps/gallery/'
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    requests.push(url.href)
    if(url.href===start)return route.fulfill({contentType:'text/html',body:`<!doctype html>
      <style>body,input,button,select,textarea {font:16px sans-serif} button,input,select {min-height:32px}
        main{min-height:150px} .op__editor{height:80px;border:1px solid} [role=dialog]{padding:10px}</style>
      <script type="importmap">{"imports":{"@nextcloud/initial-state":"/state.js"}}</script>
      <script type="module">
        import {canHit,pageControls,controlLabels} from '/bee-controls.js'
        import {universalActions,universalPage} from '/bee-universal.js'
        import {dialogSurface} from '/bee-generic.js'
        import {visibleReader,nativePage} from '/bee-native.js'
        import {currentPage} from '/bee-page.js'
        import {closeFields} from '/bee-fields.js'
        const ui=window.ui={events:[],pageControls,controlLabels,close:()=>closeFields(document),
          mount(html,app,settings){
            this.close()
            this.owner={doc:document,app,label:'Gallery',screenSupport:true,allowDialog:true,flow:true,...settings}
            const path='/cloud/index.php/apps/'+app+'/'
            if(location.pathname!==path||location.search||location.hash)history.replaceState(null,'',path)
            document.body.dataset.wpApp=app
            document.body.innerHTML=html
            this.events=[]
            return this.labels()
          },
          actions(){
            const list=[],owner=this.owner
            const dialog=dialogSurface(owner)
            const visible=el=>canHit(el,dialog?.root||null)
            universalActions(owner,{
              visible,read:visibleReader(document).read,
              claimed:el=>el.hasAttribute('data-already-offered'),
              add(element,label,options){list.push({element,label,kind:'activate',...options})}
            },dialog)
            if(list.some(x=>x.safe||!x.binding||!x.unknown||!(x.kind==='activate'||x.kind==='fill')||x.label.length>100))throw Error('Missing binding or disclosure')
            return list
          },
          labels(){return this.actions().map(c=>c.label)},
          get(match){return this.actions().find(c=>c.label.includes(match))},
          fallback(){return universalPage(this.owner)},
          live(){
            const page=currentPage(this.owner,nativePage)
            return page&&{...page,controls:controlLabels(pageControls(this.owner,page))}
          }
        }
        document.addEventListener('click',e=>{
          if(e.target.closest('a'))e.preventDefault()
          ui.events.push('click')
        })
        document.addEventListener('submit',e=>{ui.events.push(e.defaultPrevented?'handled':'unsafe');e.preventDefault()})
        document.addEventListener('input',()=>ui.events.push('input'))
      </script><body></body>`})
    if(url.origin!==new URL(start).origin)return route.abort()
    if(url.pathname==='/state.js')return route.fulfill({contentType:'text/javascript',body:'export const loadState=(_a,_b,fallback)=>fallback'})
    if(!/^\/(?:bee-[a-z-]+|i18n)\.js$/.test(url.pathname))return route.abort()
    return route.fulfill({contentType:'text/javascript',body:readFileSync(new URL((url.pathname.startsWith('/bee-')?'../src/assistant':'../src')+url.pathname,import.meta.url))})
  })
  await page.goto(start)
  await page.waitForFunction(()=>window.ui)
  const initial=requests.length
  const mount=(html,app='gallery',settings={})=>page.evaluate(args=>ui.mount(...args),[html,app,settings])
  const run=(match,value)=>page.evaluate(([match,value])=>ui.get(match)?.run(value),[match,value])
  const labels=()=>page.evaluate(()=>ui.labels())
  const events=()=>page.evaluate(()=>ui.events)
  const fallback=()=>page.evaluate(()=>ui.fallback())
  const live=()=>page.evaluate(()=>ui.live())
  const main=html=>'<main>'+html+'</main>'
  const icon='<svg width="20" height="20" aria-hidden="true"><circle cx="10" cy="10" r="8"></circle></svg>'
  const broad='<div id="content-vue"><nav id="app-navigation-vue"><a href="./albums">Albums</a>'+
    '<button aria-label="Nieuw album">'+icon+'</button></nav><main><button title="Vernieuwen">'+icon+'</button>'+
    '<div id="caption">Extra opties</div><button aria-labelledby="caption">'+icon+'</button>'+
    '<button role="tab" aria-selected="false">Onlangs</button><button role="tab" aria-selected="true">Overzicht</button>'+
    '<button data-already-offered>Eerder aangeboden</button><div role="menu"><button role="menuitem">Sorteren</button></div>'+
    '<div role="listbox"><div role="option">Op datum</div></div><input type="search" aria-label="Zoeken"></main></div>'
  assert.deepEqual(await mount(broad),[
    'Link openen · Albums','Knop gebruiken · Nieuw album','Knop gebruiken · Vernieuwen','Knop gebruiken · Extra opties',
    'Menuoptie · Sorteren','Kies “Op datum”','Tabblad “Onlangs” openen','Invullen · Zoeken',
  ])
  assert.deepEqual(await fallback(),{title:'Gallery',sections:[]})
  for(const name of ['Albums','Nieuw album','Vernieuwen','Extra opties','Sorteren','Op datum'])assert.equal(await run(name),true)
  assert.equal(await run('Zoeken','Bos'),true)
  assert.equal(await page.locator('input').inputValue(),'Bos')
  assert.deepEqual(await events(),[...Array(6).fill('click'),'input'])
  assert.deepEqual(await mount(main('<button aria-label="Nieuw album">'+icon+'</button><button>Overzicht</button>'),'gallery',{screenSupport:false}),['Knop gebruiken · Overzicht'])
  assert.equal(await fallback(),null)
  const popup=main('<button aria-expanded="true" aria-controls="view-options">Weergave</button>')+
    '<div id="view-options" role="menu"><button role="menuitem">Tegels</button><button>Delete</button></div>'+
    '<div id="other" role="menu"><button role="menuitem">Unshared</button></div>'
  assert.deepEqual(await mount(popup),['Menuoptie · Tegels','Knop gebruiken · Weergave'])
  assert.equal(await page.evaluate(()=>{
    const option=ui.get('Tegels')
    document.querySelector('main button').setAttribute('aria-expanded','false')
    return option.run()
  }),false)
  assert.deepEqual(await labels(),['Knop gebruiken · Weergave'])
  await mount(main('<input type="search" placeholder="Zoeken…">'))
  assert.deepEqual(await labels(),['Invullen · Zoeken'])
  for(const app of ['home','planner','tasks','bookings','files','photos','activity','calendar','mail','spreed','talk','notes','contacts','dashboard','other']){
    assert.deepEqual(await mount(main('<button aria-label="Overzicht">'+icon+'</button>'),app),['Knop gebruiken · Overzicht'],app)
    assert.deepEqual(await fallback(),{title:'Gallery',sections:[]})
  }
  await mount(main('<div class="app-files"><input type="search" aria-label="Zoeken"><button>Sorteren</button></div>'),'files')
  assert.deepEqual((await live()).controls.map(c=>c.label),['Bestanden zoeken','Knop gebruiken · Sorteren'])
  await mount(main('<div id="wp-tasks"><div class="wt-name"><h2>Mijn lijst</h2></div><div class="wt-heading"><button class="wt-new-task">Nieuw</button></div></div>'),'tasks')
  assert.deepEqual((await live()).controls.map(c=>c.label),['Formulier voor een nieuwe taak openen'])
  await mount(main('<button>Dubbel</button><button>Dubbel</button><button>Uniek</button>'))
  assert.deepEqual((await live()).controls,[{id:'c1',label:'Knop gebruiken · Uniek',kind:'activate'}])
  await mount(main(Array.from({length:60},(_,i)=>'<button>Item '+i+'</button>').join('')))
  assert.equal((await live()).controls.length,50)
  console.log('✓ Visible icons, tabs, menus, same-app links, searches and fallback across supported apps')

  const nav=(app,body,content='')=>'<div id="content-vue" class="app-'+app+'"><div class="app-navigation">'+
    '<nav id="app-navigation-vue" class="app-navigation__content" aria-hidden="false">'+body+'</nav>'+
    '<div class="app-navigation-toggle-wrapper"><button class="app-navigation-toggle" aria-controls="app-navigation-vue" '+
    'aria-expanded="true" aria-label="Navigatie sluiten">'+icon+'</button></div></div><main>'+content+'</main></div>'
  const appControls=()=>page.evaluate(()=>ui.controlLabels(ui.pageControls(ui.owner,{})))
  const runNative=(match,value,change)=>page.evaluate(([match,value,change])=>{
    const action=ui.pageControls(ui.owner,{}).find(a=>a.label.includes(match))
    if(!action)throw Error('Missing control '+match)
    const el=action.element,controller=new AbortController()
    if(change==='url')el.href='./other'
    if(change==='name')el.querySelector('.file-name,.list-item-content__name').textContent='Andere naam'
    if(change==='replace')el.replaceWith(el.cloneNode(true))
    if(change==='child'){
      const field=el.querySelector('.file-name,.list-item-content__name')
      field.replaceWith(field.cloneNode(true))
    }
    if(change==='route')history.replaceState(null,'','./settings')
    if(change==='owner')ui.owner.app='activity'
    if(change==='aria')el.setAttribute('aria-label','Andere opdracht')
    if(change==='attribute')el.setAttribute('data-action','import')
    if(change==='parent')el.parentElement.setAttribute('data-action','import')
    if(change==='cover')document.body.insertAdjacentHTML('beforeend','<div style="position:fixed;inset:0;background:white;z-index:100"></div>')
    if(change==='closed')document.querySelector('nav').setAttribute('aria-hidden','true')
    if(change==='typing')el.addEventListener('focus',()=>{el.value='Eigen invoer'})
    if(change==='focus')el.addEventListener('focus',()=>controller.abort())
    if(change==='stop')controller.abort()
    if(change==='title')el.title='/ander/'+el.querySelector('.file-name').innerText
    const first=action.run(value,controller.signal)
    return change==='twice'?[first,action.run(value,controller.signal)]:first
  },[match,value,change])
  const contact='<div class="contacts-list"><a class="list-item__anchor" aria-label="" href="./Alle%20contactpersonen/ab+C==">'+
    '<span class="list-item-content__name">Sam</span></a></div>'
  const people=nav('contacts','<div class="app-navigation__search"><div class="import-and-new-contact-buttons">'+
    '<button type="button" class="button-vue new-contact-button-wide">Nieuwe contactpersoon</button>'+
    '<button type="button" class="button-vue">Importeren</button></div></div>',contact)
  await mount(people,'contacts')
  assert.deepEqual((await live()).controls.map(c=>c.label),['Nieuwe contactpersoon aanmaken','Contact openen · Sam','Knop gebruiken · Navigatie sluiten'])
  assert.doesNotMatch(JSON.stringify(await live()),/ab\+C|contactpersonen\/|Importeren/)
  assert.deepEqual(await runNative('Contact openen',undefined,'twice'),[true,false])
  assert.equal(await runNative('Nieuwe contactpersoon'),true)
  assert.deepEqual(await events(),['click','click'])
  for(const path of ['./settings/abc','./admin/abc','./foo%2Fsettings/abc','./foo/abc%20','./foo/abc===','./foo/abc?key=a','./foo/abc#x','../other/foo/abc','https://other.invalid/x/y']){
    await mount(people.replace('./Alle%20contactpersonen/ab+C==',path),'contacts')
    assert.ok(!(await appControls()).some(c=>c.label.includes('Sam')),path)
  }
  for(const html of [people.replace('Nieuwe contactpersoon','Contacten importeren'),people.replace('button-vue new-contact-button-wide','button-vue'),
    people.replace('import-and-new-contact-buttons','import-and-new-contact-buttons import'),people.replace('<button type','<button data-command="import" type')]){
    await mount(html,'contacts')
    assert.ok(!(await appControls()).some(c=>c.label.includes('Nieuwe contactpersoon')||c.label.includes('importeren')))
  }
  const dashboard='<main id="app-dashboard"><div class="dashboard-widget">'+
    '<a tabindex="0" class="recommendation" title="/werk/Brief.pdf"><div class="details"><div class="file-name">Brief.pdf</div></div></a></div></main>'
  await mount(dashboard,'dashboard')
  assert.deepEqual((await live()).controls,[{id:'c1',label:'Bestand openen · Brief.pdf',kind:'activate'}])
  assert.doesNotMatch(JSON.stringify(await live()),/werk\//)
  assert.deepEqual(await runNative('Brief.pdf',undefined,'twice'),[true,false])
  for(const html of [dashboard.replace('/werk/Brief.pdf','/werk/Ander.pdf'),dashboard.replace('tabindex','href="./other" tabindex'),
    dashboard.replace('class="file-name"','class="file-name" style="overflow:hidden;width:8px"'),dashboard.replace('class="details"','class="details" data-private')]){
    await mount(html,'dashboard')
    assert.deepEqual(await appControls(),[])
  }
  const agenda=nav('calendar','<header class="app-navigation-header">'+
    '<button type="button" class="new-event button-vue" aria-label="Maak nieuwe afspraak">Afspraak</button>'+
    '<div class="app-navigation-header__filter"><div class="app-navigation-search__input">'+
    '<input type="search" aria-label="Filter afspraken ..." placeholder="Filter afspraken ..."></div></div></header>',
    '<h2 class="fc-toolbar-title">December</h2>')
  for(const html of [agenda,agenda.replace('Maak nieuwe afspraak','Create a new event').replace('Afspraak','Event').replaceAll('Filter afspraken','Filter events')]){
    await mount(html,'calendar')
    assert.deepEqual((await live()).controls.map(c=>c.label),['Formulier voor een nieuwe afspraak openen','Afspraken filteren','Knop gebruiken · Navigatie sluiten'])
    assert.equal(await runNative('nieuwe afspraak'),true)
    assert.equal(await runNative('Afspraken filteren','Museum'),true)
    assert.deepEqual(await events(),['click','input'])
    assert.doesNotMatch(JSON.stringify(await live()),/Museum|Afspraken filteren/)
  }
  for(const [html,app,match,extra,value] of [
    [people,'contacts','Contact openen',['url','name','child']],
    [people,'contacts','Nieuwe contactpersoon',['closed','parent']],
    [dashboard,'dashboard','Brief.pdf',['url','name','child','title']],
    [agenda,'calendar','nieuwe afspraak',['closed']],
    [agenda,'calendar','Afspraken filteren',['closed','typing','focus'],'Museum'],
  ]){
    for(const change of ['route','owner','aria','attribute','replace','cover','stop',...extra]){
      await mount(html,app)
      assert.equal(await runNative(match,value,change),false,match+' '+change)
      assert.deepEqual(await events(),[])
      if(change==='typing')assert.equal(await page.locator('input').inputValue(),'Eigen invoer')
      if(change==='route')assert.deepEqual(await appControls(),[])
    }
  }
  console.log('✓ Dashboard filenames, local contact routes, new-contact button, calendar form and empty filter rechecked')

  // The compact Photos navigation covers the title. No readable gallery
  // surface remains, but its own visible navigation still has local links.
  const photos='<style>#content-vue,main{display:contents}.app-navigation{position:fixed;inset:0 auto 0 0;width:250px;z-index:10;background:white}'+
    '#app-navigation-vue{height:240px;padding:12px}.photos-navigation__title__main{width:140px}</style>'+
    nav('photos','<div class="app-navigation-entry"><a class="app-navigation-entry-link" href="./albums">Albums</a></div>'+
      '<div class="app-navigation-entry"><a class="app-navigation-entry-link" href="./videos">Video’s</a></div>'+
      '<button>Onbekend</button><input type="search" aria-label="Onbekend">',
      '<h2 class="photos-navigation__title__main">Fotogalerij</h2><button>Onderliggend</button>')
  await mount(photos,'photos')
  assert.deepEqual((await live()).controls.map(c=>c.label),['Link openen · Albums','Link openen · Video’s','Knop gebruiken · Navigatie sluiten'])
  assert.doesNotMatch(JSON.stringify(await live()),/Onbekend|Onderliggend|Fotogalerij/)
  assert.equal(await runNative('Albums'),true)
  for(const change of ['route','closed','url','attribute','replace','cover','stop']){
    await mount(photos,'photos')
    assert.equal(await runNative('Albums',undefined,change),false,change)
    assert.deepEqual(await events(),[])
  }
  for(const html of [photos.replace('aria-expanded="true"','aria-expanded="false"'),photos.replace('aria-hidden="false"','aria-hidden="true"'),
    photos.replace('aria-controls="app-navigation-vue"','aria-controls="other"'),photos+'<div id="viewer"></div>']){
    await mount(html,'photos')
    assert.deepEqual(await appControls(),[])
    assert.equal(await fallback(),null)
  }
  console.log('✓ Occluded Photos gallery exposes only its own expanded navigation')

  const form='<form><label for="name">Naam</label><input id="name" name="name" required>'+
    '<label>Omschrijving <textarea></textarea></label><button type="button">Annuleren</button><button type="submit">Aanmaken</button></form>'
  const dialog='<main><button>Onderliggend</button></main><div role="dialog" aria-modal="true"><h2>Nieuw album</h2>'+form+'</div>'
  assert.deepEqual(await mount(dialog,'photos'),['Invullen · Naam','Invullen · Omschrijving'])
  assert.equal((await live()).title,'Nieuw album')
  const draftFields=(await live()).controls
  assert.deepEqual(draftFields.map(c=>c.kind),['fill','fill'])
  const [title,description]=draftFields.map(c=>c.id)
  assert.match(title,/^field_[0-9]+_[0-9]+$/)
  assert.equal(title.split('_')[1],description.split('_')[1])
  assert.notEqual(title,description)
  assert.doesNotMatch(JSON.stringify(await live()),/Onderliggend|selector|binding/)
  assert.equal(await run('Naam','Zomer'),true)
  assert.deepEqual(await labels(),['Knop gebruiken · Aanmaken','Invullen · Omschrijving'])
  const afterName=(await live()).controls
  assert.equal(afterName.find(c=>c.kind==='fill').id,description)
  assert.doesNotMatch(afterName.find(c=>c.kind==='activate').id,/^field_/)
  assert.equal(await run('Omschrijving','Onze reis'),true)
  assert.deepEqual(await labels(),['Knop gebruiken · Aanmaken'])
  assert.deepEqual((await live()).controls,[{id:'c1',label:'Knop gebruiken · Aanmaken',kind:'activate'}])
  assert.doesNotMatch(JSON.stringify(await live()),/Zomer|Onze reis/)
  assert.equal(await page.evaluate(async()=>{
    const action=ui.get('Aanmaken')
    return await action.run()&&!(await action.run())
  }),true)
  assert.deepEqual(await events(),['input','input','click','handled'])
  assert.deepEqual(await labels(),[])
  await mount(dialog,'photos')
  const replaced=(await live()).controls
  assert.notEqual(replaced[0].id.split('_')[1],title.split('_')[1])
  await page.evaluate(()=>document.querySelector('textarea').replaceWith(document.querySelector('textarea').cloneNode(true)))
  assert.notEqual((await live()).controls[1].id,replaced[1].id)
  await mount(dialog,'photos',{flow:false})
  assert.deepEqual((await live()).controls.map(c=>c.id),['c1','c2'])
  for(const popup of ['<dialog open aria-label="Unshared">'+form+'</dialog>',
    '<div role="dialog">'+form.replace('<form>','<form><h2>Unshared</h2>')+'</div>']){
    assert.deepEqual(await mount(popup),['Invullen · Naam','Invullen · Omschrijving'])
    assert.doesNotMatch(JSON.stringify(await live()),/Unshared/)
  }
  for(const change of ['user','app','hidden','external','stop','form','new-button']){
    await mount(dialog)
    assert.equal(await run('Naam','Zomer'),true)
    assert.equal(await page.evaluate(async change=>{
      const action=ui.get('Aanmaken')
      const input=document.querySelector('input'),form=document.querySelector('form')
      if(change==='user')input.dispatchEvent(new Event('input',{bubbles:true}))
      if(change==='app')input.value='Unshared'
      if(change==='hidden')form.insertAdjacentHTML('beforeend','<input type="hidden" name="entry" value="unshared">')
      if(change==='external')form.action='https://external.invalid/'
      if(change==='stop')ui.close()
      if(change==='form')form.insertAdjacentHTML('beforeend','<textarea>Unshared</textarea>')
      if(change==='new-button')action.element.replaceWith(action.element.cloneNode(true))
      return action.run()
    },change),false,change)
    assert.ok(!(await events()).includes('click'))
  }
  const browse='<form role="search"><input type="search" aria-label="Zoeken"><button>Zoek</button></form>'
  assert.deepEqual(await mount(main(browse)),['Invullen · Zoeken'])
  assert.equal(await run('Zoeken','Reizen'),true)
  assert.equal(await run('Zoek'),true)
  assert.deepEqual(await events(),['input','click','handled'])
  await mount(main(form.replace('name="name"','name="name" value="Unshared"')))
  assert.equal(await run('Omschrijving','Onze reis'),true)
  assert.deepEqual(await labels(),[])
  await mount(main('<div><input value="Unshared"><button>Aanmaken</button></div>'))
  assert.deepEqual(await labels(),[])
  console.log('✓ Form buttons depend on this session’s unchanged input, with native navigation blocked')

  const prohibited=['Send','Versturen','Verzenden','Delete','Payment','Download','Approve','Share','Upload','Export','Publish','Privacy','Install','Inloggen','Sign in','OTP','Wachtwoord','Token','Secret','123456','http://external.invalid']
  assert.deepEqual(await mount(main(prohibited.map(name=>'<button aria-label="'+name+'">'+icon+'</button>').join(''))),[])
  const links=['https://external.invalid/','./admin','./settings','./logout','./send','./share','./download','./redirect','./profile?token=unshared','./x#drafts','../other/albums','./%73end','mailto:unshared','javascript:void(0)']
  assert.deepEqual(await mount(main(links.map((href,i)=>'<a href="'+href+'">Link '+i+'</a>').join('')+
    '<a href="./albums" target="_blank">Ander venster</a><a href="./albums" ping="/ping">Ping</a>')),[])
  const blocked='<div data-private><button>Privaat</button></div><div class="composer"><button>Concept</button></div>'+
    '<button aria-label="Create">Send</button><button aria-label="Delete">Aanmaken</button><button hidden aria-label="Unshared">'+icon+'</button>'+
    '<button aria-labelledby="hidden">'+icon+'</button><span hidden id="hidden">Unshared</span><button type="submit">Los</button>'+
    '<form><input type="email"><label>Naam<input></label><button>Opslaan</button></form>'+
    '<form><label>Titel<input name="cardNumber"></label><button>Opslaan</button></form>'+
    '<button disabled>Dicht</button><button data-action="sendMessage">Gaan</button><button aria-disabled="true">Uit</button>'
  assert.deepEqual(await mount(main(blocked)),[])
  assert.equal(await fallback(),null)
  for(const path of ['login','admin','settings','payment','billing','checkout','password','recovery','tokens','private','drafts','%73ecurity']){
    await mount(main('<button>Overzicht</button>'))
    await page.evaluate(path=>history.replaceState(null,'','./'+path),path)
    assert.deepEqual(await labels(),[],path)
    assert.equal(await fallback(),null)
  }
  for(const extra of ['<div id="viewer"></div>','<input type="password">','<input autocomplete="cc-number">','<h1>Login</h1>',
    '<div role="dialog"><h2>Security</h2><button>Overzicht</button></div>','<div class="account-settings"><input autocomplete="one-time-code"></div>']){
    assert.deepEqual(await mount(main('<button>Overzicht</button>'+extra)),[])
    assert.equal(await fallback(),null)
  }
  for(const change of ['stop','private','new-label','route','overlay']){
    await mount(main('<button aria-label="Overzicht">'+icon+'</button>'))
    assert.equal(await page.evaluate(change=>{
      const action=ui.get('Overzicht')
      const controller=new AbortController()
      if(change==='stop')controller.abort()
      if(change==='private')action.element.setAttribute('data-private','')
      if(change==='new-label')action.element.setAttribute('aria-label','Andere optie')
      if(change==='route')history.replaceState(null,'','./albums')
      if(change==='overlay')document.body.insertAdjacentHTML('beforeend','<div style="position:fixed;inset:0;background:white"></div>')
      return action.run(undefined,controller.signal)
    },change),false,change)
    assert.deepEqual(await events(),[])
  }
  await mount(main('<input aria-label="Titel">'))
  assert.equal(await page.evaluate(()=>{
    const input=ui.get('Titel'),controller=new AbortController()
    input.element.addEventListener('focus',()=>controller.abort())
    return input.run('Zomer',controller.signal)
  }),false)
  assert.equal(await page.locator('input').inputValue(),'')
  console.log('✓ Sensitive controls, external routes, changed targets, viewer, overlays and cancellation blocked')

  const mail='<div id="beeflow-mail"><main><button>Onderliggend</button></main><section class="op" data-opsteller="42">'+
    '<div class="op__lijf"><div class="op__velden"><input type="email" placeholder="Aan"><input class="op__onderwerp" type="text"></div>'+
    '<div contenteditable="true" class="op__editor" role="textbox"><p><br></p><div data-handtekening="1">Unshared</div></div>'+
    '<button>Verzenden</button></div></section></div>'
  assert.deepEqual(await mount(mail,'mail'),['Onderwerp van het concept invullen','Berichttekst in het lege concept invullen'])
  assert.deepEqual(await fallback(),{title:'Gallery',sections:[]})
  assert.deepEqual((await live()).controls.map(c=>c.label),await labels())
  assert.doesNotMatch(JSON.stringify(await live()),/Unshared|Onderliggend|Verzenden|@/)
  assert.equal(await run('Onderwerp','Bespreking'),true)
  assert.doesNotMatch(JSON.stringify(await live()),/Bespreking|Unshared|Onderliggend|Verzenden|@/)
  assert.equal(await run('Berichttekst','Goedemorgen'),true)
  assert.equal(await page.locator('.op__editor p').innerText(),'Goedemorgen')
  assert.equal(await page.locator('[data-handtekening]').innerText(),'Unshared')
  assert.deepEqual(await labels(),[])
  assert.equal(await fallback(),null)
  assert.equal(await live(),null)
  assert.deepEqual(await mount(mail.replace('<p><br></p>','<p>Persoonlijk bericht</p>').replace('class="op__onderwerp"','class="op__onderwerp" value="Unshared"'),'mail'),[])
  assert.deepEqual(await mount(mail+mail,'mail'),[])
  const calendar='<div role="dialog" class="bewerk"><form class="bewerk__vorm"><div class="bewerk__kop">'+
    '<input type="text" class="bewerk__titel"><button type="submit">Opslaan</button></div><div class="bewerk__details">'+
    '<div class="bewerk__rij"><input type="text" aria-label="Locatie"></div><div class="bewerk__rij"><textarea></textarea></div></div>'+
    '<div class="bewerk__gasten"><input type="text" aria-label="Deelnemer toevoegen"><button>Uitnodigen</button></div></form></div>'
  assert.deepEqual(await mount(calendar,'calendar'),['Titel van de afspraak invullen','Locatie van de afspraak invullen','Beschrijving van de afspraak invullen'])
  assert.deepEqual((await live()).controls.map(c=>c.label),await labels())
  for(const match of ['Titel','Locatie','Beschrijving'])assert.equal(await run(match,'Voorbeeld'),true)
  assert.deepEqual(await events(),['input','input','input'])
  assert.deepEqual(await labels(),[])
  assert.deepEqual(await mount(main('<form class="new-message-form"><div contenteditable="true" role="textbox">Unshared</div><button>Send</button></form>'),'spreed'),[])
  assert.equal(requests.length,initial)
  assert.deepEqual(errors,[])
  console.log('✓ Blank Mail Plus and Agenda fields, signature preservation, no recipients, sends or network')
}finally{await browser.close()}
