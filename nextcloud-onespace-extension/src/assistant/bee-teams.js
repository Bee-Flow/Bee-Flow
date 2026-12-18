// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'

// These are the captions of the two Nextcloud Teams wizards we can recognise.
// Pick one complete language at the launcher. Do not mix or guess later steps.
const captions=[
  {
    open:'Nieuw team',title:'Nieuw team aanmaken',name:'Geef je team een naam',label:'Teamnaam',
    advanced:'Geavanceerd',next:'Volgende',cancel:'Annuleren',back:'Terug',
    members:'Eerste leden toevoegen',search:'Zoek naar personen, groepen, teams…',
    empty:'Zoek naar personen om toe te voegen',hint:'Je kunt op de teampagina altijd nog leden toevoegen of verwijderen.',
    create:'Team aanmaken',created:'aangemaakt',
  },{
    open:'New team',title:'Create a new team',name:'Name your team',label:'Team name',
    advanced:'Advanced',next:'Next',cancel:'Cancel',back:'Back',
    members:'Add initial members',search:'Search people, groups, teams…',
    empty:'Search for people to add',hint:'You can always add or remove members later from the team page.',
    create:'Create team',created:'created',
  },
]
const teams='#content.app-circles > #circles-teams > #content-vue.app-teams'
const launcher='main#app-content-vue [class*="home-view__banner-action_"] > button.button-vue--primary[type=button]'
const dialogs='dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]'
const running=new WeakMap()
const steps=new WeakMap()
let revision=0
const only=(root,selector)=>{
  const items=root?.querySelectorAll(selector)
  return items?.length===1?items[0]:null
}
const text=el=>el?.innerText?.trim()
const exact=(el,label)=>text(el)===label&&el.textContent.trim()===label
const safeButton=(el,label)=>el?.matches('button.button-vue:enabled')&&exact(el,label)&&
  (!el.hasAttribute('aria-label')||el.getAttribute('aria-label')===label)&&
  !el.matches('[onclick],[form],[formaction],[formtarget],[formmethod],[popovertarget],[aria-disabled=true]')
const pause=()=>new Promise(resolve=>setTimeout(resolve,40))

// Nextcloud advances its wizard in the button's click handler. A second,
// implicit HTML form submit would run the next step too, before its review.
function press(button){
  const singleClick=event=>event.preventDefault()
  button.addEventListener('click',singleClick,{capture:true,once:true})
  try{button.click()}finally{button.removeEventListener('click',singleClick,true)}
}

// Only the two known form shapes are actionable. In particular a member chip,
// search result, hidden control or expanded Advanced section is not an empty step.
function inspect(dialog,labels,members,value,visible){
  const form=only(dialog,'form')
  const title=only(dialog,'h2.dialog__name')
  if(!dialog?.matches('body > .dialog__modal.modal-mask[role=dialog][aria-modal=true]')||
    !form?.matches('form.dialog:not([action],[target],[method],[onsubmit])')||
    !exact(title,labels.title)||!title.id||dialog.getAttribute('aria-labelledby')!==title.id||!visible(title))return
  const wizard=only(form,'.team-wizard')
  const step=only(wizard,':scope > section.team-wizard__step')
  const heading=only(step,':scope > h3')
  const input=only(form,'input,select,textarea,[contenteditable]')
  const label=only(step,'label.input-field__label')
  if(!step||wizard.children.length!==1||step.children.length!==3||!exact(heading,members?labels.members:labels.name)||
    !input?.matches('.input-field input.input-field__input[type=text]:enabled:not([readonly],[form],[aria-invalid=true])')||
    !input.id||label?.control!==input||input.form!==form||(value!==undefined&&input.value!==value)||label.textContent.trim()!==(members?labels.search:labels.label)||
    !visible(heading)||!visible(input)||form.querySelector('a,iframe,img,ul,ol,li,.avatardiv,.chip,[class*="__member"],'+
      '[aria-selected=true],[aria-checked=true],[role=option],[role=listitem],[role=listbox],[role=alert]'))return
  const actions=only(form,':scope > .dialog__actions')
  const submit=only(form,'button[type=submit]')
  const buttons=actions?.querySelectorAll(':scope > button[type=button]')
  if(form.querySelectorAll('button').length!==3||submit?.parentElement!==actions||
    !submit?.matches('.button-vue--primary')||submit.form!==form||!safeButton(submit,members?labels.create:labels.next)||
    buttons?.length!==(members?2:1)||!safeButton(buttons[buttons.length-1],labels.cancel)||!visible(submit))return
  if(members){
    const empty=only(step,':scope > .empty-content[role=note]')
    const note=only(empty,'.empty-content__name')
    if(!safeButton(buttons[0],labels.back)||!exact(note,labels.empty)||!visible(note)||
      !exact(only(empty,'.empty-content__description'),labels.hint))return
  }else if(!safeButton(only(step,'.team-wizard__advanced > button[type=button][aria-expanded=false]'),labels.advanced))return
  const expected=members?[labels.members,labels.search,labels.empty,labels.hint,labels.back,labels.cancel,labels.create]:
    [labels.name,labels.label,labels.advanced,labels.cancel,labels.next]
  if(form.textContent.replace(/\s/gu,'')!==expected.join('').replace(/\s/gu,''))return
  return {form,input,submit,back:members?buttons[0]:null,cancel:buttons[buttons.length-1]}
}

const nameAllowed=value=>typeof value==='string'&&value.trim()===value&&
  /^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'’._()#+-]{0,99}$/u.test(value)
const overview=doc=>doc?.defaultView&&!doc.hidden&&doc.location.origin===location.origin&&/\/apps\/circles\/teams\/?$/.test(doc.location.pathname)&&
  !doc.location.search&&!doc.location.hash&&only(doc,teams)
const duplicate=(root,value)=>Array.from(root.querySelectorAll('[class*="team-card__name_"]')).some(el=>text(el)===value)

async function guarded(owner,signal,work){
  const {doc}=owner
  const root=overview(doc)
  if(!root||running.has(doc)||signal?.aborted!==false)return false
  const win=doc.defaultView
  const start=doc.location.href
  const operation={stop:false}
  running.set(doc,operation)
  // Both the OneSpace panel and its displayed app can receive a user gesture.
  const stop=event=>{if(event.isTrusted)operation.stop=true}
  const windows=new Set([win,window])
  const events=['pointerdown','touchstart','keydown','input','beforeinput','click','paste','drop','wheel','pagehide','visibilitychange']
  const active=()=>!operation.stop&&!signal.aborted&&owner.doc===doc&&owner.app==='circles'&&
    !document.hidden&&!doc.hidden&&root.isConnected&&doc.defaultView===win
  const current=dialog=>active()&&doc.location.href===start&&only(doc,dialogs)===dialog
  const wait=async(test,timeout=2400)=>{
    const end=Date.now()+timeout
    do{
      await pause()
      if(!active()||Date.now()>end)return false
      const result=test()
      if(result!==undefined)return result
    }while(true)
  }
  for(const scope of windows)for(const type of events)scope.addEventListener(type,stop,true)
  try{
    return active()&&await work({doc,win,root,active,current,wait})===true
  }catch{return false}finally{
    for(const scope of windows)for(const type of events)scope.removeEventListener(type,stop,true)
    running.delete(doc)
  }
}

async function fill(ctx,dialog,labels,first,value,visible){
  const {input,submit,form}=first
  if(!nameAllowed(value)||duplicate(ctx.root,value)||!ctx.current(dialog))return false
  input.focus({preventScroll:true})
  const focused=inspect(dialog,labels,false,'',visible)
  if(focused?.input!==input||focused.form!==form||focused.submit!==submit||ctx.doc.activeElement!==input||
    (input.maxLength>=0&&value.length>input.maxLength)||!ctx.current(dialog))return false
  input.value=value
  input.dispatchEvent(new ctx.win.Event('input',{bubbles:true}))
  await pause()
  if(!ctx.current(dialog)||!input.validity.valid)return false
  const filled=inspect(dialog,labels,false,value,visible)
  return filled?.input===input&&filled.submit===submit&&filled.form===form
}

async function advance(ctx,dialog,labels,first,visible){
  if(!ctx.current(dialog)||!first.input.value.trim()||!first.input.validity.valid)return false
  press(first.submit)
  const second=await ctx.wait(()=>{
    if(!ctx.current(dialog)||!first.form.isConnected)return false
    if(only(first.form,'.team-wizard__step > .team-wizard__loading'))return
    return inspect(dialog,labels,true,'',visible)||false
  })
  return second&&second.form===first.form&&second.input!==first.input?second:false
}

async function finish(ctx,dialog,labels,second,value,visible){
  const {doc,root}=ctx
  const route=doc.location.pathname.replace(/\/$/,'')+'/team/'
  const oldNotices=new Set(doc.querySelectorAll('.toastify'))
  // Re-check the exact empty selection after Vue has settled. No retries,
  // keyboard shortcuts or form.submit() if anything changed.
  await pause()
  if(!ctx.current(dialog)||duplicate(root,value))return false
  const final=inspect(dialog,labels,true,'',visible)
  if(final?.input!==second.input||final.form!==second.form||final.submit!==second.submit||!ctx.active())return false
  press(final.submit)
  return ctx.wait(()=>{
    if(doc.querySelector(dialogs)||!doc.location.pathname.startsWith(route))return
    if(!/^[a-zA-Z0-9_-]+(?:\/folder)?\/?$/.test(doc.location.pathname.slice(route.length)))return false
    const heading=only(root,'#app-navigation-vue .team-navigation__team-header h2.team-header__name')
    if(exact(heading,value)&&visible(heading))return true
    for(const toast of doc.querySelectorAll('.toastify.toast-success')){
      if(!oldNotices.has(toast)&&visible(toast)&&text(toast)?.replace(/\s*✖$/u,'')==='Team "'+value+'" '+labels.created)return true
    }
  },5000)
}

export function teamActions(owner,{add,read,visible}){
  if(owner?.app!=='circles')return
  const {doc}=owner
  const root=overview(doc)
  if(!root||doc.querySelector(dialogs))return
  const open=only(root,launcher)
  if(!open||open.form||!visible(open))return
  const caption=read(open,60)
  const labels=captions.find(item=>item.open===caption)
  if(!labels||!safeButton(open,labels.open))return
  let used=false
  add(open,t('Team aanmaken zonder extra leden'),{
    kind:'fill',binding:'circles:new-team:'+caption,mutation:true,
    run:(value,signal)=>guarded(owner,signal,async ctx=>{
      const home=()=>ctx.root===root&&only(root,launcher)===open&&safeButton(open,labels.open)&&!open.form
      if(used||!home()||doc.querySelector(dialogs)||!visible(open)||!nameAllowed(value)||duplicate(root,value))return false
      used=true
      open.click()
      const dialog=await ctx.wait(()=>!home()?false:doc.querySelector(dialogs)?only(doc,dialogs):undefined)
      if(!dialog)return false
      const first=await ctx.wait(()=>{
        if(!ctx.current(dialog)||!home()||!dialog.matches('.dialog__modal.modal-mask')||only(dialog,'input')?.value!=='')return false
        if(dialog.matches('.fade-enter-active')||dialog.querySelector('.modal-in-enter-active'))return
        return inspect(dialog,labels,false,'',visible)||false
      })
      if(!first||!await fill(ctx,dialog,labels,first,value,visible)||!home())return false
      const second=await advance(ctx,dialog,labels,first,visible)
      return !!second&&home()&&finish(ctx,dialog,labels,second,value,visible)
    }),
  })
}

// No user-entered name leaves the field. Only a value we have just filled
// ourselves can authorise a subsequent, separate Create proposal.
function forget(state){
  state.name=''
  state.input=null
  state.ready=false
  state.revision=++revision
}

export function clearTeamSteps(doc){
  const operation=running.get(doc)
  if(operation)operation.stop=true
  const state=steps.get(doc)
  if(!state)return
  forget(state)
  state.detach()
  steps.delete(doc)
}

function session(doc,dialog,form){
  const previous=steps.get(doc)
  if(previous?.dialog===dialog&&previous.form===form)return previous
  if(previous)clearTeamSteps(doc)
  const state={dialog,form}
  forget(state)
  const change=event=>{
    if(event.type==='click'&&!event.isTrusted)return
    forget(state)
  }
  const watched=['input','change','click']
  for(const type of watched)form.addEventListener(type,change,true)
  state.detach=()=>{for(const type of watched)form.removeEventListener(type,change,true)}
  steps.set(doc,state)
  return state
}

export function teamStepActions(owner,{root:dialog,add,visible}){
  if(owner?.app!=='circles'||!dialog)return
  const {doc}=owner
  if(!overview(doc)||running.has(doc)||only(doc,dialogs)!==dialog)return
  const labels=captions.find(item=>exact(only(dialog,'h2.dialog__name'),item.title))
  if(!labels)return
  const members=exact(only(dialog,'.team-wizard__step > h3'),labels.members)
  const step=inspect(dialog,labels,members,members?'':undefined,visible)
  if(!step)return
  const state=session(doc,dialog,step.form)
  const {input}=step
  if(state.name&&(state.ready!==members||state.input!==input||(!members&&input.value!==state.name)))forget(state)
  const version=state.revision
  function offer(key,label,perform){
    const target=step[key]
    if(!target||!visible(target)||label.length>100)return
    let used=false
    add(target,label,{
      kind:key==='input'?'fill':'activate',binding:'circles:wizard:'+version+':'+key,mutation:true,
      operation:'team:'+(members?'members:':'name:')+key,
      run:(value,signal)=>guarded(owner,signal,async ctx=>{
        if(used||steps.get(doc)!==state||state.revision!==version||!ctx.current(dialog))return false
        const current=inspect(dialog,labels,members,members?'':undefined,visible)
        if(current?.[key]!==target||current.input!==input||current.form!==step.form||!visible(target))return false
        used=true
        return perform(ctx,current,value)
      }),
    })
  }
  offer('cancel',t('Team aanmaken annuleren'),async ctx=>{
    forget(state)
    press(step.cancel)
    return ctx.wait(()=>!dialog.isConnected&&!doc.querySelector(dialogs)?true:undefined)
  })
  if(!members){
    if(!input.value)offer('input',t('Teamnaam invullen'),async(ctx,current,value)=>{
      if(!await fill(ctx,dialog,labels,current,value,visible))return false
      state.name=value
      state.input=input
      return true
    })
    else if(input.value.trim()&&input.validity.valid)offer('submit',t('Volgende stap · Teamleden kiezen'),async(ctx,current)=>{
      const known=state.name&&input.value===state.name
      const second=await advance(ctx,dialog,labels,current,visible)
      if(!second||!known||state.revision!==version)forget(state)
      else{
        state.input=second.input
        state.ready=true
        state.revision=++revision
      }
      return !!second
    })
    return
  }
  offer('back',t('Terug naar teamnaam'),async ctx=>{
    forget(state)
    press(step.back)
    return ctx.wait(()=>ctx.current(dialog)&&!!inspect(dialog,labels,false,undefined,visible))
  })
  if(state.ready&&state.name){
    const name=state.name
    offer('submit',t('Team ‘{name}’ aanmaken zonder extra leden',{name}),(ctx,current)=>{
      forget(state)
      return finish(ctx,dialog,labels,current,name,visible)
    })
  }
}
