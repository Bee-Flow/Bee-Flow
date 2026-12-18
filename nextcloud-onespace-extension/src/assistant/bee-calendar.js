// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'
import {allowedDocument} from './bee-generic.js'
import {empty,writeEmpty} from './bee-fields.js'
import {calendarTimes,setCalendarTimes} from './bee-calendar-time.js'

// The standard Calendar app teleports this editor outside #content. Its
// attendee picker, email actions and any other dialogs are never controls.
const selector='div.event-popover[role=dialog][aria-modal=true]'
const drafts=new WeakMap()
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
let sequence=0

export function clearCalendar(doc){
  drafts.get(doc)?.listener.abort()
  drafts.delete(doc)
}
export function calendarRoot(owner){
  if(owner?.app!=='calendar'||!owner.allowDialog||!owner.screenSupport)return null
  return owner.doc.querySelector(selector)
}

function one(root,query){
  const found=root.querySelectorAll(query)
  return found.length===1?found[0]:null
}

function visibleName(button){
  const label=button?.querySelector('.button-vue__text')
  if(!label||label.scrollWidth>label.clientWidth+1&&label.clientWidth)return ''
  const name=label.innerText.trim()
  if(!name||name.length>90||/[@<>\p{C}]|:\/\/|…|\.\.\./u.test(name))return ''
  const rect=label.getBoundingClientRect()
  if(!rect.width||!rect.height)return ''
  const hit=label.ownerDocument.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)
  // The only available calendar has a disabled (pointer-events:none) picker.
  return hit&&button.closest('.calendar-picker-header')?.contains(hit)?name:''
}

function editor(owner,root){
  const {doc}=owner
  if(!root||root!==calendarRoot(owner)||!root.isConnected||!allowedDocument(doc,root)||
    !/\/apps\/calendar\/[\w-]+\/[\w:-]+\/new\/popover\/[01]\/\d+\/\d+\/?$/.test(doc.location.pathname)||
    !one(doc,'#content-vue.app-calendar')||!one(root,':scope > .event-popover__inner.edit-simple')||
    root.querySelector('form,[form],[href],[onclick],[oninput],[onchange],[contenteditable],iframe,embed,object,[data-private],[data-sensitive],[data-secret],[data-no-share],.invitees-list__item,[aria-invalid=true]'))return null
  const picker=one(root,'.event-popover__header .calendar-picker-header button.action-item__menutoggle[aria-expanded=false]')
  const name=visibleName(picker)
  const title=one(root,'.event-popover__header .property-title__input input.input-field__input[type=text]')
  const location=one(root,'.event-popover__location-row .property-text__input textarea')
  const description=one(root,'textarea.textarea--description')
  const save=one(root,'.event-popover__footer .save-buttons.event-popover__buttons > button.button-vue--primary[type=button]')
  const count=one(root,'.event-popover__invitees .invitees-list__header__title .counter-bubble__counter')
  const fields={title,location,description}
  if(!name||!title||!location||!description||!save||!['Save','Opslaan'].includes(save.innerText.trim())||
    !one(root,'.property-repeat.does-not-repeat')||count?.textContent.trim()!=='1'||
    [...Object.values(fields),save].some(e=>e.closest('[inert],[hidden],[aria-hidden=true],[readonly],[aria-readonly=true]')))return null
  for(const field of root.querySelectorAll('input,textarea,select')){
    if(Object.values(fields).includes(field)||field.matches('.property-title-time-picker input.dp__input,:is(.event-popover__date-options,.event-popover__all-day) input[type=checkbox]'))continue
    if(!field.matches('.event-popover__invitees input[type=search]')||!empty(field)||field.matches('[aria-expanded=true]'))return null
  }
  let state=drafts.get(doc)
  if(!state||state.root!==root){
    clearCalendar(doc)
    if(!Object.values(fields).every(empty))return null
    const listener=new AbortController()
    state={root,name,picker,fields,save,id:++sequence,values:{},url:doc.location.href,listener}
    drafts.set(doc,state)
    const changed=event=>{if(event.isTrusted)state.interrupted=true}
    for(const event of ['input','change','click','keydown','paste','drop'])
      root.addEventListener(event,changed,{capture:true,signal:listener.signal})
  }
  if(state.saving||state.interrupted||state.url!==doc.location.href||state.name!==name||state.picker!==picker||state.save!==save)return null
  for(const [key,field] of Object.entries(fields)){
    if(state.fields[key]!==field||(key in state.values?field.value!==state.values[key]:!empty(field)))return null
  }
  return state
}

function inspect(owner,root){
  const state=editor(owner,root)
  const times=state&&calendarTimes(root)
  if(!times)return null
  const slot=times.start+' - '+times.end
  if(state.slot&&(state.slot!==slot||state.zone!==times.zone))return null
  const binding=JSON.stringify([state.id,state.name,state.values,slot,times.zone,!!state.slot])
  return {state,slot,times,binding}
}

export function calendarPage(owner,root){
  const current=inspect(owner,root)
  if(!current)return null
  const {state,slot,times}=current
  const {title,location,description}=state.values
  const items=[t('Agenda')+' · '+state.name,t('Tijdvak')+' · '+slot,t('Tijdzone')+' · '+times.zone]
  // Disclose only text accepted from this chat, never manual field contents.
  if(title)items.push(t('Titel')+' · '+title)
  if(location)items.push(t('Locatie')+' · '+location)
  if(description)items.push(t('Omschrijving')+' · '+description)
  return {title:t('Nieuwe afspraak'),sections:[{label:t('Nieuwe afspraak'),items}]}
}

export function calendarActions(owner,{root,visible,add}){
  const current=inspect(owner,root)
  if(!current)return
  const {state,times,binding}=current
  const {doc}=owner
  const valid=(el,signal)=>!signal?.aborted&&visible(el)&&inspect(owner,root)?.binding===binding
  for(const [key,label,max] of [
    ['title',t('Afspraaktitel invullen'),160],
    ['location',t('Afspraaklocatie invullen'),180],
    ['description',t('Afspraakomschrijving invullen'),380],
  ]){
    const field=state.fields[key]
    if(key in state.values||!visible(field))continue
    add(field,label,{kind:'fill',fieldScope:state,binding,operation:'calendar:'+key,mutation:true,async run(value,signal){
      if(!value||value.length>max||value.trim()!==value||!valid(field,signal))return false
      if(!writeEmpty(field,value,()=>valid(field,signal),false,signal))return false
      state.values[key]=value
      field.blur()
      await delay(80)
      return !signal.aborted&&inspect(owner,root)?.state===state
    }})
  }
  const clock=root.querySelector('.property-title-time-picker__time-pickers-from-inner input.dp__input')
  if(clock&&visible(clock)){
    add(clock,t('Tijdvak invullen · YYYY-MM-DD HH:mm - YYYY-MM-DD HH:mm'),{kind:'fill',fieldScope:state,binding,operation:'calendar:slot',mutation:true,
      async run(value,signal){
        if(!valid(clock,signal))return false
        const ok=await setCalendarTimes(root,value,signal,()=>state===editor(owner,root))
        if(!ok||signal.aborted)return false
        state.slot=value
        state.zone=times.zone
        return inspect(owner,root)?.state===state
      }})
  }
  if(!state.values.title||!state.slot||!visible(state.save))return
  add(state.save,t('Nieuwe afspraak opslaan · {date}',{date:times.start}),{
    binding,mutation:true,operation:'calendar:save:'+state.name,
    async run(value,signal){
      if(value!==undefined||!valid(state.save,signal)||state.saving)return false
      state.saving=true
      state.save.click()
      // Require a return from this editor to Calendar. Do not retry the
      // click if the app displays an error or the result is uncertain.
      let settled=0
      for(let i=0;i<60&&!signal.aborted;i++){
        await delay(90)
        if(doc.hidden||document.hidden||state.interrupted||signal.aborted||
          doc.querySelector('.toast-error,.toastify.toast-error,[role=alert].error'))return false
        if(!root.isConnected&&!doc.querySelector(selector)&&allowedDocument(doc)&&
          doc.querySelector('#content-vue.app-calendar .fc')&&
          /\/apps\/calendar\/[\w-]+\/[\w:-]+\/?$/.test(doc.location.pathname)){
          if(++settled===4){
            clearCalendar(doc)
            return true
          }
        }else settled=0
      }
      return false
    },
  })
}
