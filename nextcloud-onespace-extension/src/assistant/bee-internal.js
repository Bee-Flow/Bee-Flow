// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'

const roots={home:'#onespace-home',planner:'#wp-planner',tasks:'#wp-tasks',bookings:'#wp-bookings'}
const excluded='form,dialog,[hidden],[inert],[aria-hidden=true],[aria-disabled=true],[contenteditable],.pl-poker,.wt-editor,.bk-editor,.bk-invite,.wp-bee'
const forbidden=/[\p{Cc}<>@\u200b-\u200f\u202a-\u202e\u2066-\u2069]|:\/\/|\b(?:www\.|mailto:|data:|javascript:|password|wachtwoord|bearer|secret|token|api[ _-]?key)|\b[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\b|[\w-]{40}/iu

function safeLabel(value,limit){
  if(typeof value!=='string'||value.length>limit||value.length>512||!value.trim())return false
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- Fixed-width patterns on at most 512 code units after normalization.
  const normalized=value.normalize('NFKC')
  return normalized.length<=limit&&normalized.length<=512&&!forbidden.test(normalized)
}

// A file action may only follow a local OneSpace file link. The identifier
// stays in the approval binding and never appears in the proposed action.
function fileTarget(el){
  try{
    if(el.hasAttribute('target')||el.hasAttribute('download')||el.hasAttribute('ping'))return ''
    const here=el.ownerDocument.location
    const base=here.pathname.match(/^(.*?)(?:\/index\.php)?\/apps\/onespace(?:\/|$)/)?.[1]
    const url=new URL(el.href,here.href)
    if(base===undefined||url.origin!==here.origin||url.search||url.hash||url.username||url.password||!url.pathname.startsWith(base+'/'))return ''
    return url.pathname.slice(base.length).match(/^\/(?:index\.php\/)?f\/([1-9]\d*)\/?$/)?.[1]||''
  }catch{return ''}
}

export function internalActions({app,doc,flow},{add,read,first,visible,search}){
  if(!Object.hasOwn(roots,app)||!doc?.body||!doc.defaultView||doc.visibilityState==='hidden'||doc.querySelector('dialog[open]'))return
  const root=doc.querySelector(roots[app])
  if(!root||root.querySelector('.pl-warning,.pl-alert,.pl-quick-add,.bk-editor,.wt-editor'))return
  const candidates=new Map()
  const live=el=>el.isConnected&&root.contains(el)&&!el.closest(excluded)&&!el.matches(':disabled')&&visible(el)
  const checked=new WeakMap()
  function ready(el){
    if(!el)return false
    if(!checked.has(el))checked.set(el,live(el))
    return checked.get(el)
  }
  const {innerWidth,innerHeight}=doc.defaultView
  function inView(el){
    const box=el.getBoundingClientRect()
    return box.width>0&&box.height>0&&box.bottom>0&&box.top<innerHeight&&box.right>0&&box.left<innerWidth
  }
  const title=(el,selector)=>{
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- A single anchored run of digits after the 512-character label check.
    const text=selector?first(el,selector):read(el)
    return safeLabel(text,512)&&!/^#?\d+$/.test(text)?text:''
  }
  const clipped=el=>!el||el.clientWidth>0&&el.scrollWidth>el.clientWidth+1
  function fullName(el,selector){
    const target=el?.querySelector(selector)
    return clipped(target)?'':title(target)
  }
  function offer(el,label,options={}){
    if(!safeLabel(label,100)||!ready(el))return
    // Identical labels for distinct targets are ambiguous in an approval.
    if(candidates.has(label)){
      const previous=candidates.get(label)
      if(!options.binding||previous?.options.binding!==options.binding)candidates.set(label,null)
      return
    }
    candidates.set(label,{el,options:{kind:'activate',...options}})
  }
  function change(el,label,limit=0,binding=''){
    const command=el?.onespaceAction
    if(typeof command!=='function')return
    let used=false
    offer(el,label,{
      kind:limit?'fill':'activate',mutation:true,binding,
      async run(value,signal){
        if(used||!live(el)||doc.querySelector('dialog[open]')||el.onespaceAction!==command)return false
        if(limit&&!safeLabel(value,limit))return false
        used=true
        try{return await command(limit?value.trim():undefined,{flow,signal})===true}catch{return false}
      },
    })
  }
  const button=selector=>root.querySelector(selector)
  const buttons=selector=>root.querySelectorAll(selector)
  if(app==='home'){
    for(const el of buttons('.wp-tabs > button[aria-pressed=false]')){
      const name=title(el)
      if(name)offer(el,t('Bestandslijst ‘{name}’ openen',{name}))
    }
    offer(button('.wp-arrows > button:first-child'),t('Vorige bestanden'))
    offer(button('.wp-arrows > button:last-child'),t('Volgende bestanden'))
    offer(button('.wp-browser > button.wp-more'),t('Meer bestanden tonen'))
    for(const link of buttons('.wp-row .wp-col-name > a[href],.wp-card > a[href]')){
      if(!inView(link)||!ready(link))continue
      const binding=fileTarget(link)
      const name=title(link,'strong')
      if(binding&&name)offer(link,t('Bestand ‘{name}’ openen',{name}),{binding})
    }
  }else if(app==='tasks'){
    const create=button('.wt-heading > button.wt-new-task')
    const destination=fullName(root,'.wt-quick > .wt-destination')
    if(destination)change(create,t('Taak maken in ‘{list}’',{list:destination}),512)
    offer(create,t('Formulier voor een nieuwe taak openen'))
    search?.(root,'.wt-toolbar .wt-search input[type=search]',t('Zoeken in taken'))
    const toggle=button('.wt-toolbar > .wt-toggle')
    offer(toggle,toggle?.getAttribute('aria-pressed')==='true'?t('Voltooide taken verbergen'):t('Voltooide taken tonen'))
    offer(button('.wt-toolbar > button.wt-icon'),t('Taken vernieuwen'))
    for(const row of buttons('.wt-rows > .wt-row')){
      if(candidates.size>=50)break
      // Measuring a child would force layout of offscreen, content-visibility
      // managed task rows. Check the row before touching its descendants.
      if(!inView(row))continue
      const open=row.querySelector('button.wt-open')
      const check=row.querySelector('button.wt-check[aria-pressed=false]')
      if(!ready(open)&&!ready(check))continue
      const name=title(row,'.wt-title > span')
      if(!name)continue
      const target=fullName(row,'.wt-meta > span')
      const card=row.classList.contains('wt-project')
      if(target&&!clipped(row.querySelector('.wt-title > span'))&&!row.classList.contains('wt-complete')){
        change(check,card?t('Kaart ‘{name}’ afronden op ‘{target}’',{name,target}):t('Taak ‘{name}’ voltooien · {target}',{name,target}))
      }
      offer(open,card?t('Kaart ‘{name}’ openen',{name}):t('Taak ‘{name}’ openen',{name}))
    }
    for(const el of buttons('.wt-sidebar nav > button:not([aria-current])')){
      const name=title(el,'span')
      if(name)offer(el,t('Takenweergave ‘{name}’ openen',{name}))
    }
  }else if(app==='planner'){
    const board=fullName(root,'.pl-title .pl-truncate')
    search?.(root,'.pl-tools .pl-find input[type=search]',t('Zoeken op het bord'))
    offer(button('button.pl-title[aria-expanded=false]'),t('Bord kiezen'))
    for(const el of buttons('.pl-board-link:not(.pl-current) > button:first-child')){
      const name=title(el,'strong')
      if(name)offer(el,t('Bord ‘{name}’ openen',{name}))
    }
    for(const el of buttons('.pl-tabs > button:not([aria-current])')){
      const name=title(el)
      if(name)offer(el,t('Plannerweergave ‘{name}’ openen',{name}))
    }
    const create=button('.pl-project > button.pl-new')
    if(create&&read(create)===t('Nieuwe kaart'))offer(create,t('Formulier voor een nieuwe kaart openen'))
    offer(button('button.pl-new-lane'),t('Formulier voor een nieuwe kolom openen'))
    const newBoard=button('.pl-welcome > .pl-row > button.pl-primary')
    if(newBoard&&read(newBoard)===t('Bord maken'))offer(newBoard,t('Formulier voor een nieuw bord openen'))
    const newSprint=button('.pl-sprints > .pl-section-heading > button.pl-primary,.pl-backlog:not(.pl-time) > .pl-section-heading button.pl-alt:not([aria-pressed])')
    if(newSprint&&read(newSprint)===t('Sprint maken'))offer(newSprint,t('Formulier voor een nieuwe sprint openen'))
    for(const lane of buttons('.pl-board > .pl-lane')){
      if(!inView(lane))continue
      const name=fullName(lane,'.pl-lane-title .pl-truncate')
      const create=lane.querySelector('.pl-lane-head > button.pl-lane-add')
      if(name&&board)change(create,t('Kaart maken in ‘{name}’ op bord ‘{board}’',{name,board}),255,lane.dataset.listId||'')
    }
    for(const el of buttons('.pl-board .pl-card-title > button,.pl-card-row > button.pl-row-title,.pl-chart > button.pl-chart-col')){
      if(candidates.size>=50)break
      if(!inView(el)||!ready(el))continue
      const name=el.matches('.pl-row-title,.pl-chart-col')?title(el,'.pl-truncate'):title(el)
      if(name)offer(el,t('Kaart ‘{name}’ openen',{name}),{binding:el.closest('[data-card]')?.dataset.card||''})
    }
    for(const head of buttons('.pl-sprint-head')){
      const name=title(head,'h3')
      if(name)offer(head.querySelector('.pl-line > button.pl-alt'),t('Sprint ‘{name}’ op het bord bekijken',{name}))
    }
  }else if(app==='bookings'){
    search?.(root,'.bk-list .bk-search input[type=search]',t('Afspraaklinks zoeken'))
    offer(button('.bk-heading .bk-actions > button.bk-primary,.bk-start > button.bk-primary'),t('Formulier voor een nieuwe afspraaklink openen'))
    offer(button('.bk-heading .bk-actions > button.bk-icon'),t('Afspraaklinks vernieuwen'))
    for(const el of buttons('.bk-list button.bk-entry:not([aria-current])')){
      const name=title(el,'strong')
      if(name)offer(el,t('Afspraaklink ‘{name}’ bekijken',{name}))
    }
    const month=title(root,'.bk-month .bk-month-bar h3')
    if(month)for(const el of buttons('.bk-month .bk-grid button[aria-pressed=false]')){
      if(!ready(el))continue
      const day=read(el)
      if(/^\d{1,2}$/.test(day))offer(el,t('Vrije tijden bekijken voor {day} {month}',{day,month}))
    }
  }
  let count=0
  for(const [label,candidate] of candidates){
    if(!candidate)continue
    if(++count>50)break
    add(candidate.el,label,candidate.options)
  }
}
