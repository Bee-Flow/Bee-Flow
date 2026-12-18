// SPDX-License-Identifier: AGPL-3.0-or-later
// Local reproduction of the Teams wizard, including its click and submit
// handlers. All routes, translations, controls and writes stay in the fixture.
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {chromium,firefox,webkit} from 'playwright'

const local=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const kind=process.env.BROWSER||'chromium'
const executablePath=kind==='webkit'?process.env.WEBKIT_PATH:kind==='chromium'?(process.env.CHROMIUM_PATH||(existsSync(local)?local:undefined)):undefined
const browser=await ({chromium,firefox,webkit})[kind].launch({executablePath})
try{
  const page=await browser.newPage({serviceWorkers:'block'})
  const start='https://onespace.invalid/apps/circles/teams/'
  const requests=[],errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    requests.push(url.href)
    if(url.href===start)return route.fulfill({contentType:'text/html',body:`<!doctype html>
      <style>body{font:16px sans-serif}button,input{min-height:32px}.cover{position:fixed;inset:0;background:#fff}</style>
      <script type="importmap">{"imports":{"@nextcloud/initial-state":"/state.js"}}</script>
      <script type="module">import * as teams from '/bee-teams.js';Object.assign(window,teams)</script><body></body>`})
    if(url.origin!==new URL(start).origin)return route.abort()
    if(url.pathname==='/state.js')return route.fulfill({contentType:'text/javascript',body:'export const loadState=(_a,_b,fallback)=>fallback'})
    if(!['/bee-teams.js','/i18n.js'].includes(url.pathname))return route.abort()
    return route.fulfill({contentType:'text/javascript',body:readFileSync(new URL((url.pathname.startsWith('/bee-')?'../src/assistant':'../src')+url.pathname,import.meta.url))})
  })
  await page.goto(start)
  await page.waitForFunction(()=>window.teamActions)
  const initial=requests.length

  async function mount(scenario='',english=false){
    return page.evaluate(({scenario,english})=>{
      const terms=english?
        ['New team','Create a new team','Name your team','Team name','Advanced','Next','Cancel','Back','Add initial members',
          'Search people, groups, teams…','Search for people to add','You can always add or remove members later from the team page.','Create team','created']:
        ['Nieuw team','Nieuw team aanmaken','Geef je team een naam','Teamnaam','Geavanceerd','Volgende','Annuleren','Terug','Eerste leden toevoegen',
          'Zoek naar personen, groepen, teams…','Zoek naar personen om toe te voegen','Je kunt op de teampagina altijd nog leden toevoegen of verwijderen.','Team aanmaken','aangemaakt']
      const [launch,title,name,field,advanced,next,cancel,back,members,search,empty,hint,create,done]=terms
      history.replaceState(null,'','/apps/circles/teams/')
      const doc=document
      doc.body.innerHTML=`<div id="content" class="app-circles"><div id="circles-teams"><div id="content-vue" class="app-teams">
        <main id="app-content-vue"><div class="_home-view__banner-action_X">
          <button type="button" class="button-vue button-vue--primary">${launch}</button>
        </div></main></div></div></div>`
      const open=doc.querySelector('button')
      const cover=()=>doc.body.insertAdjacentHTML('beforeend','<div class="cover"></div>')
      const controller=new AbortController()
      const state=window.wizard={opened:0,next:0,writes:[],implicit:0,typed:[],signal:controller.signal,abort:()=>controller.abort()}
      const owner={app:scenario==='other'?'files':'circles',doc}
      const visible=el=>{
        const r=el.getBoundingClientRect()
        return el.isConnected&&r.width>0&&r.height>0&&!el.closest('[hidden],[inert],:disabled')&&
          el.contains(doc.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
      }
      if(scenario==='wrong-root')doc.querySelector('#content-vue').className='app-files'
      if(scenario==='duplicate')open.after(open.cloneNode(true))
      if(scenario==='different-button')open.textContent+=' and invite'
      if(scenario==='covered')cover()
      if(scenario==='other-dialog')doc.body.insertAdjacentHTML('beforeend','<div role="dialog"></div>')
      if(scenario==='existing')open.insertAdjacentHTML('afterend','<span class="_team-card__name_X">Studio Orion</span>')
      if(scenario==='stale')history.replaceState(null,'','/apps/circles/admin')
      if(scenario==='hidden')open.hidden=true
      open.addEventListener('click',()=>{
        state.opened++
        const dialog=doc.createElement('div')
        dialog.className='dialog__modal modal-mask fade-enter-active'
        dialog.setAttribute('role','dialog')
        dialog.setAttribute('aria-modal','true')
        dialog.setAttribute('aria-labelledby','team')
        dialog.innerHTML=`<h2 class="dialog__name" id="team">${title}</h2><form class="dialog"></form>`
        doc.body.append(dialog)
        setTimeout(()=>dialog.classList.remove('fade-enter-active'),50)
        const form=dialog.querySelector('form')
        form.addEventListener('submit',event=>{
          event.preventDefault()
          // The real wizard already advances in its click handler.
          state.implicit++
        })
        let value=''
        function show(second){
          const fieldId=second?'members':'name'
          const button=caption=>'<button class="button-vue" type="button">'+caption+'</button>'
          form.innerHTML=`<div class="team-wizard"><section class="team-wizard__step">
            <h3>${second?members:name}</h3>
            <div class="input-field"><input type="text" class="input-field__input" id="${fieldId}"><label class="input-field__label" for="${fieldId}">${second?search:field}</label></div>
            ${second?'<span class="team-wizard__loading"></span>':'<div class="team-wizard__advanced"><button class="button-vue" type="button" aria-expanded="false">'+advanced+'</button></div>'}
          </section></div>
          <div class="dialog__actions">${second?button(back):''}${button(cancel)}
            <button type="submit" class="button-vue button-vue--primary" aria-label="${second?create:next}">${second?create:next}</button></div>`
          const input=form.querySelector('input')
          const submit=form.querySelector('[type=submit]')
          const others=form.querySelectorAll('.dialog__actions > button[type=button]')
          others[others.length-1].addEventListener('click',()=>dialog.remove())
          if(second)others[0].addEventListener('click',()=>queueMicrotask(()=>show(false)))
          if(!second){
            input.value=value
            if(scenario==='prefilled')input.value='Existing'
            if(scenario==='wrong-label')form.querySelector('label').textContent='Password'
            if(scenario==='action')form.setAttribute('action','/unexpected')
            if(scenario==='advanced')form.querySelector('[aria-expanded]').setAttribute('aria-expanded','true')
            input.addEventListener('input',()=>{
              value=input.value
              state.typed.push(value)
              if(scenario==='changed')input.value='Changed'
              if(scenario==='abort')controller.abort()
            })
          }else{
            if(scenario==='abort-next')controller.abort()
            const delay=scenario==='keyboard'?1000:65
            setTimeout(()=>{
              if(!form.isConnected)return
              form.querySelector('.team-wizard__loading').outerHTML=`<div class="empty-content" role="note">
                <div class="empty-content__name">${empty}</div><p class="empty-content__description">${hint}</p></div>`
              if(scenario==='member')input.value='Another person'
              if(scenario==='hidden-member')form.insertAdjacentHTML('beforeend','<input type="hidden" value="member">')
              if(scenario==='avatar')form.querySelector('.empty-content').insertAdjacentHTML('beforeend','<span class="avatardiv"></span>')
              if(scenario==='chip')form.querySelector('.empty-content').insertAdjacentHTML('beforeend','<span>Another person</span>')
              if(scenario==='overlay')cover()
              if(scenario==='route')history.replaceState(null,'','/apps/circles/other')
              if(scenario==='disabled')submit.disabled=true
              if(scenario==='replacement')submit.textContent='Send invitation'
              if(scenario==='second-dialog')doc.body.append(dialog.cloneNode(true))
            },delay)
          }
          submit.addEventListener('click',()=>{
            if(!second){state.next++;queueMicrotask(()=>show(true));return}
            state.writes.push({value,member:input.value})
            dialog.remove()
            history.replaceState(null,'','/apps/circles/teams/team/Example123'+(english?'/folder':''))
            const toast=doc.createElement('div')
            toast.className='toastify toast-success'
            toast.textContent='Team "'+(scenario==='wrong-proof'?'Unrelated':value)+'" '+done
            doc.body.append(toast)
            if(scenario==='wrong-proof')setTimeout(()=>controller.abort(),300)
          })
        }
        show(false)
      })
      const choices=[]
      const read=el=>el.innerText.trim()
      teamActions(owner,{add:(el,label,action)=>choices.push({el,label,action}),read,first:()=>'',visible})
      const action=choices[0]?.action
      state.run=(v='Studio Orion')=>action.run(v,controller.signal)
      state.open=()=>open.click()
      state.clear=()=>clearTeamSteps(doc)
      state.steps=()=>{
        const options=[]
        teamStepActions(owner,{root:doc.querySelector('[role=dialog]'),read,visible,
          add:(element,label,control)=>options.push({element,label,control})})
        return options
      }
      state.labels=()=>state.steps().map(option=>option.label)
      state.take=(caption,value)=>state.steps().find(option=>option.label===caption)?.control.run(value,controller.signal)
      return choices.map(({label,action})=>[label,action.kind,action.mutation])
    },{scenario,english})
  }

  for(const key of ['other','wrong-root','duplicate','different-button','covered','hidden','other-dialog','stale'])assert.deepEqual(await mount(key),[],key)
  for(const english of [false,true]){
    assert.deepEqual(await mount('',english),[['Team aanmaken zonder extra leden','fill',true]])
    assert.equal(await page.evaluate(()=>wizard.run()),true)
    assert.equal(await page.evaluate(()=>wizard.run()),false)
    assert.deepEqual(await page.evaluate(()=>[wizard.opened,wizard.typed,wizard.next,wizard.writes,wizard.implicit]),
      [1,['Studio Orion'],1,[{value:'Studio Orion',member:''}],0])
  }
  await mount()
  for(const invalid of ['','  ','Studio\nOrion','Team@example.test','<input>','https://example.test/',' x ','A'.repeat(101)]){
    assert.equal(await page.evaluate(value=>wizard.run(value),invalid),false)
  }
  assert.equal(await page.evaluate(()=>wizard.opened),0)
  for(const key of ['existing','prefilled','wrong-label','action','advanced','changed','abort','abort-next','member','hidden-member','avatar','chip','overlay','route','disabled','replacement','second-dialog']){
    await mount(key)
    assert.equal(await page.evaluate(()=>wizard.run()),false,key)
    assert.deepEqual(await page.evaluate(()=>[wizard.writes,wizard.implicit]),[[],0],key)
    if(key==='prefilled')assert.deepEqual(await page.evaluate(()=>[wizard.typed,document.querySelector('input').value]),[[],'Existing'])
  }
  await mount('wrong-proof')
  assert.equal(await page.evaluate(()=>wizard.run()),false)
  assert.equal(await page.evaluate(()=>wizard.writes.length),1)
  await mount('keyboard')
  await page.evaluate(()=>{window.finished=wizard.run()})
  await page.locator('#members').waitFor()
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(()=>window.finished),false)
  assert.deepEqual(await page.evaluate(()=>[wizard.writes,wizard.implicit]),[[],0])
  const fill='Teamnaam invullen',next='Volgende stap · Teamleden kiezen',back='Terug naar teamnaam',cancel='Team aanmaken annuleren'
  const create='Team ‘Studio Orion’ aanmaken zonder extra leden'
  async function begin(english=false){
    await mount('',english)
    await page.evaluate(()=>wizard.open())
    await page.locator('#name').waitFor()
    await page.waitForFunction(()=>!document.querySelector('.fade-enter-active'))
    assert.deepEqual(await labels(),[cancel,fill])
  }
  const labels=()=>page.evaluate(()=>wizard.labels())
  const take=(label,value)=>page.evaluate(([label,value])=>wizard.take(label,value),[label,value])
  for(const english of [false,true]){
    await begin(english)
    assert.equal(await take(fill,'Studio Orion'),true)
    assert.deepEqual(await labels(),[cancel,next])
    assert.equal(await take(next),true)
    assert.deepEqual(await labels(),[cancel,back,create])
    assert.equal(await take(create),true)
    assert.deepEqual(await page.evaluate(()=>[wizard.writes,wizard.implicit]),[[{value:'Studio Orion',member:''}],0])
  }

  await begin()
  await page.locator('#name').fill('Never expose this')
  assert.deepEqual(await labels(),[cancel,next])
  assert.equal(await take(next),true)
  assert.deepEqual(await labels(),[cancel,back])
  assert.equal(await take(back),true)
  assert.deepEqual(await labels(),[cancel,next])
  assert.equal(await take(cancel),true)
  assert.deepEqual(await page.evaluate(()=>[wizard.writes,wizard.implicit]),[[],0])

  await begin()
  assert.equal(await take(fill,'Studio Orion'),true)
  assert.equal(await take(next),true)
  assert.equal(await page.evaluate(caption=>{
    const creating=wizard.take(caption)
    wizard.clear()
    return creating
  },create),false)
  assert.deepEqual(await page.evaluate(()=>[wizard.writes,wizard.implicit]),[[],0])

  for(const key of ['clear','typing','replacement','abort']){
    await begin()
    assert.equal(await take(fill,'Studio Orion'),true)
    assert.equal(await take(next),true)
    assert.deepEqual(await labels(),[cancel,back,create])
    await page.evaluate(label=>{window.current=wizard.steps().find(item=>item.label===label).control},create)
    if(key==='clear')await page.evaluate(()=>wizard.clear())
    if(key==='typing'){
      await page.locator('#members').fill('Manual')
      await page.locator('#members').fill('')
    }
    if(key==='replacement')await page.locator('.dialog__actions [type=submit]').evaluate(el=>el.replaceWith(el.cloneNode(true)))
    if(key==='abort')await page.evaluate(()=>wizard.abort())
    assert.equal(await page.evaluate(()=>current.run(undefined,wizard.signal)),false,key)
    if(key==='clear'||key==='typing')assert.deepEqual(await labels(),[cancel,back])
    assert.deepEqual(await page.evaluate(()=>[wizard.writes,wizard.implicit]),[[],0])
  }

  await begin()
  assert.equal(await take(fill,'Studio Orion'),true)
  await page.locator('#name').fill('Another name')
  assert.equal(await take(next),true)
  assert.deepEqual(await labels(),[cancel,back])
  assert.deepEqual(await page.evaluate(()=>[wizard.writes,wizard.implicit]),[[],0])
  assert.deepEqual(errors,[])
  assert.equal(requests.length,initial)
  console.log(kind,'Teams wizard passed in Dutch and English, including interrupted, covered and changed steps. No requests during the actions.')
}finally{await browser.close()}
