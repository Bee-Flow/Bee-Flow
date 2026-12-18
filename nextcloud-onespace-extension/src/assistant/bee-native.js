// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'

// Read only named presentation fields on the active surface. Never follow a
// link, inspect an embedded editor or use a tooltip, input value or API cache.
const excluded=[
  '[hidden]','[inert]','[aria-hidden=true]','dialog:not([open])','.hidden-visually','.sr-only',
  'form','input','textarea','select','option','[data-no-share]','[data-sensitive]','[data-secret]',
  'script','style','template','svg','code','pre','blockquote','[data-private]','.signature','.quoted-text',
  '.composer','.new-message-form','.rich-contenteditable','.draft','.message--sending','.message--failed',
  '.envelope--draft','.rij--concept','.message--editing','.message--pending','.message--unsent','.message-main--editing',
  '.sender__email','.bk__adres','.maprij__sub','.opstellen','.wp-bee',
].join(',')
// Apply these to both raw nodes and the resulting visible text. Do not cut
// a URL or token in half and then try to recognise the remaining fragment.
const unsafeText=/@|[<>]|\b[a-z][a-z\d+.-]{0,30}:\/\/|\b(?:www\.|mailto:|data:|blob:|file:|tel:|javascript:)|(?:^|\s)\/\/|\b(?:\d{1,3}\.){3}\d{1,3}\b/iu
const domain=/\b[\w-]+\.(?!(?:pdf|md|txt|docx?|xlsx?|pptx?|od[stpg]|csv|rtf|json|xml|zip|ics|vcf|jpe?g|png|gif|webp|svg|mp[34])(?:\s|$))\p{L}{2,63}\b/iu
const secret=/\b(?:password|passwd|passcode|wachtwoord|pincode|pin|otp|verification code|one.time code|verificatiecode|bearer|api[ _-]?key|token|secret|authorization|access[ _-]?key|private[ _-]?key)\b|\b(?:sk[-_]|ghp_|AKIA)[a-z\d_-]{12,}|[a-z\d_-]{40,}|[a-f\d]{32,}|\d{6,}|(?:\d[ -]?){12,}/iu
const confidential=text=>unsafeText.test(text)||secret.test(text)||domain.test(text)
const plain=text=>text.normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu,'').replace(/[\p{Cc}\s]+/gu,' ').trim()
const limit=(text,max)=>text.length>max?text.slice(0,max-1).replace(/[\uD800-\uDBFF]$/,'')+'…':text
const join=(...fields)=>fields.filter(Boolean).join(' · ')
const draftFolder=/\b(?:concept(?:en)?|drafts?|outbox|postvak uit|entwürfe|brouillons|borradores|bozze)\b/iu

export function visibleReader(doc,sharedEditor=null){
  const styles=new WeakMap()
  const visibility=new WeakMap()
  const range=doc.createRange()
  let words=3000
  function style(el){
    if(!styles.has(el))styles.set(el,el.ownerDocument.defaultView.getComputedStyle(el))
    return styles.get(el)
  }
  function visible(el){
    if(!el?.isConnected)return false
    if(!visibility.has(el))visibility.set(el,onScreen(el))
    return visibility.get(el)
  }
  function onScreen(el){
    if(el.closest(excluded))return false
    const writing=el.closest('[role=textbox],[contenteditable]:not([contenteditable=false])')
    if(writing&&writing!==sharedEditor)return false
    const box=el.getBoundingClientRect()
    const win=el.ownerDocument.defaultView
    if(!box.width||!box.height||box.bottom<=0||box.right<=0||box.top>=win.innerHeight||box.left>=win.innerWidth)return false
    for(let node=el;node;node=node.parentElement){
      const css=style(node)
      if(css.visibility!=='visible'||css.display==='none'||Number(css.opacity)<.1||css.contentVisibility==='hidden')return false
      if(css.clipPath!=='none'||css.clip!=='auto'||/opacity\(0%?\)/.test(css.filter))return false
    }
    const css=style(el)
    const transparent=/^(?:transparent|rgba\(.*?, 0\))$/
    return parseFloat(css.fontSize)>0&&!transparent.test(css.color)&&!transparent.test(css.webkitTextFillColor)
  }
  // Point tests catch sticky bars, clipping containers and overlays. Check
  // the containing OneSpace frame too, including a panel covering that frame.
  function shown(el,x,y){
    const owner=el.ownerDocument
    const hit=owner.elementFromPoint(x,y)
    if(!hit)return false
    if(hit!==el){
      if(style(el).pointerEvents!=='none'||!hit.contains(el))return false
      // A non-interactive descendant can be clipped even when its nearest
      // clickable ancestor is the hit target for the entire viewport.
      for(let node=el;node!==hit;node=node.parentElement){
        const css=style(node)
        if(css.overflowX==='visible'&&css.overflowY==='visible')continue
        const rect=node.getBoundingClientRect()
        if(css.overflowX!=='visible'&&(x<rect.left||x>=rect.right))return false
        if(css.overflowY!=='visible'&&(y<rect.top||y>=rect.bottom))return false
      }
    }
    const win=owner.defaultView
    if(win===win.top)return true
    const frame=win.frameElement
    if(!frame||!visible(frame))return false
    const box=frame.getBoundingClientRect()
    return shown(frame,box.left+frame.clientLeft+x,box.top+frame.clientTop+y)
  }
  function readable(el,rect){
    if(!rect.width||!rect.height||rect.left<0||rect.top<0||rect.right>doc.documentElement.clientWidth||rect.bottom>doc.documentElement.clientHeight)return false
    const x=(rect.left+rect.right)/2,y=(rect.top+rect.bottom)/2
    // Font bounding boxes can extend into the next line's leading.
    return shown(el,x,y)&&shown(el,Math.ceil(rect.left),y)&&shown(el,Math.floor(rect.right)-1,y)
      &&shown(el,x,y-rect.height/4)&&shown(el,x,y+rect.height/4)
  }
  function read(el,max=180){
    if(!visible(el)||words<=0)return ''
    const walker=doc.createTreeWalker(el,4) // SHOW_TEXT
    let value='',nodes=0,previous=''
    for(let node=walker.nextNode();node&&nodes++<120&&words>0;node=walker.nextNode()){
      const parent=node.parentElement
      const link=parent.closest('a[href]')
      if((link&&el!==link&&el.contains(link)&&!link.matches('.fc-daygrid-day-number,.fc-col-header-cell-cushion'))||!visible(parent))continue
      // Only include complete words. A long clipped message may have a
      // visible first line and a large invisible remainder in the same node.
      const raw=node.nodeValue.slice(0,12000)
      if(confidential(plain(raw)))return ''
      for(const token of raw.matchAll(/\S+/gu)){
        if(--words<0)break
        range.setStart(node,token.index)
        range.setEnd(node,token.index+token[0].length)
        const rects=Array.from(range.getClientRects())
        if(!rects.length||!rects.every(rect=>readable(parent,rect)))continue
        const inline=style(parent).display==='inline'
        const adjacent=inline&&!token.index&&previous&&!/\s$/u.test(previous)
        value+=(adjacent?'':' ')+token[0]
        if(value.length>max)break
      }
      if(value.length>max)break
      previous=raw
    }
    value=plain(value)
    return confidential(value)?'':limit(value,max)
  }
  function first(root,selector,max){
    for(const element of root?.querySelectorAll(selector)||[]){
      const value=read(element,max)
      if(value)return value
    }
    return ''
  }
  function rows(root,selector,project=el=>read(el)){
    const items=new Set()
    for(const el of root?.querySelectorAll(selector)||[]){
      if(items.size>=25||words<=0)break
      if(!visible(el))continue
      const item=project(el)
      if(item&&!confidential(item))items.add(limit(item,400))
    }
    return [...items]
  }
  return {visible,read,first,rows}
}

export function nativePage(app,doc){
  const page={sections:[]}
  if(!doc?.body||!doc.defaultView||doc.visibilityState==='hidden')return page
  const {visible,read,first,rows}=visibleReader(doc)
  const title=value=>{if(value)page.title=limit(value,180)}
  function group(label,items){
    if(!items.length)return
    const section={label,items}
    page.sections.push(section)
    while(items.length&&JSON.stringify(page).length>8000)items.pop()
    if(!items.length)page.sections.pop()
  }
  const active='.app-navigation-entry.active .app-navigation-entry__name'
  const root=doc.querySelector('#beeflow-mail')
  const agenda=root?.querySelector('.schil__weergave--agenda .hoofd')
  if(app==='beeflow_mail')app=visible(agenda)?'calendar':'mail'
  if(app==='mail'){
    const mailbox=root||doc.querySelector('.app-mail')
    const folder=first(mailbox,root?'.maprij--actief .maprij__naam':active)
    if(!mailbox||draftFolder.test(folder)||mailbox.querySelector('[data-knop=concept-bewerken],.drafts.active,.composer--draft,.maprij--actief .file-document-edit-outline-icon,.maprij--actief[data-map=uitgaand]'))return page
    const message=mailbox.querySelector(root?'.lees':'#mail-message')
    const subject=first(message,root?'.lees__onderwerp':'#mail-thread-header-fields h2')
    const article=Array.from(message?.querySelectorAll(root?'article.bk:not(.bk--dicht)':'.envelope--expanded')||[]).find(visible)
    if(subject||article){
      title(subject)
      const sender=first(article,root?'.bk__van strong':'.sender')
      let body=first(article,root?'.bk__tekst':'#mail-content .plain-text, #mail-content > div:not([class]), .message-plain-text',360)
      // HTML messages live in a sandboxed frame. Use only a matching
      // visible list preview, never the frame's document or source.
      if(!body&&subject&&article?.querySelector('iframe')){
        const row=mailbox.querySelector(root?'.lijst .rij--open':'.envelope-list .envelope.list-item__wrapper--active')
        const selected=first(row,root?'.rij__titel':'.envelope__subtitle__subject__text')
        if(subject===selected)body=first(row,root?'.rij__voorbeeld':'.envelope__preview-text',240)
      }
      if(sender)group(t('Van'),[sender])
      if(body)group(t('Berichtfragment'),[body])
    }else{
      title(folder)
      group(t('Berichten'),rows(mailbox,root?'.lijst .rij':'.envelope-list .envelope',row=>{
        const subject=first(row,root?'.rij__titel':'.envelope__subtitle__subject__text')
        return subject?join(first(row,root?'.rij__van':'.envelope__recipient-text'),subject):''
      }))
    }
  }else if(app==='calendar'||app==='beeflow_agenda'){
    const calendar=agenda||doc.querySelector('#beeflow-agenda .hoofd,.app-beeflow_agenda .hoofd,.app-calendar')
    if(!calendar)return page
    title(first(calendar,'.balk__titel,.datepicker-button-section__datepicker button,.fc-toolbar-title'))
    const headers=Array.from(calendar.querySelectorAll('.raster__dagknop,.fc-col-header-cell-cushion,.maand__dagnaam'))
    const days=headers.map(el=>({box:el.getBoundingClientRect(),name:read(el)}))
    group(t('Dagen'),[...new Set(days.map(day=>day.name).filter(Boolean))].slice(0,25))
    group(t('Agenda-afspraken'),rows(calendar,'.raster .afspraak:not(.afspraak--spook),.raster__heledagvlak .balk,.maand__week .item,.lijst__dag .lijst__item,.fc-view-harness .fc-event:not(.fc-event-mirror)',event=>{
      const name=first(event,'.afspraak__titel,.item__titel,.lijst__titel,.fc-event-title,.fc-list-event-title')||(event.matches('.balk')?read(event):'')
      if(!name)return ''
      const rect=event.getBoundingClientRect()
      const column=event.closest('.kolom,.fc-timegrid-col')?.getBoundingClientRect()
      const x=column?column.left+column.width/2:rect.left+4
      const week=event.closest('.maand__week')
      const cell=Array.from(week?.querySelectorAll('.maand__dag')||[]).find(el=>{
        const box=el.getBoundingClientRect()
        return x>=box.left&&x<box.right
      })
      const date=first(event.closest('.fc-daygrid-day,.lijst__dag')||cell,'.fc-daygrid-day-number,.lijst__datum,.maand__nummer')
        ||days.find(d=>x>=d.box.left&&x<d.box.right)?.name
      return join(date,first(event,'.afspraak__tijd,.item__tijd,.lijst__tijd,.fc-event-time,.fc-list-event-time'),name)
    }))
  }else if(app==='spreed'||app==='talk'){
    const talk=doc.querySelector('.app-talk,.app-spreed')
    const conversation=first(talk,'.conversation-header__text .title,.top-bar__title .conversation-title')
    if(conversation||talk?.querySelector('.messages-list__scroller')){
      title(conversation)
      group(t('Berichten'),rows(talk,'.messages-list__scroller .message-main__text:not(.system-message),.messages-list .message-body__text',el=>read(el,360)))
    }else{
      group(t('Gesprekken'),rows(talk,'.conversation .list-item-content__name .text'))
    }
  }else if(app==='contacts'){
    const contacts=doc.querySelector('.app-contacts')
    const name=first(contacts,'.contact-header__infos-title .contact-title')
    if(name){
      title(name)
      group(t('Organisatie en functie'),rows(contacts,'.contact-details-wrapper-read-only :is(.property-org,.property-title,.property-role) .property__value'))
    }else group(t('Personen'),rows(contacts,'.contacts-list .list-item-content__name'))
  }else if(app==='notes'){
    const notes=doc.querySelector('.app-notes')
    title(first(notes,'.note__title,.note-header .note-title,.note-entry.active .app-navigation-entry__name,.welcome-content h2'))
    group(t('Notities'),rows(notes,'.note-entry .app-navigation-entry__name,.notes-list__item .note-title'))
    group(t('Tekstfragment'),rows(notes,'.note-preview p,.note-content[aria-readonly=true] p'))
  }else if(['files','photos','office','richdocuments','eurooffice'].includes(app)){
    const viewer=Array.from(doc.querySelectorAll('#viewer,.viewer__content,.office-editor')).find(visible)
    if(viewer){
      title(first(viewer,'.modal-header__name,.modal-header__title,.viewer__title,.file-title'))
      group(t('Tekstfragment'),rows(viewer,'.ProseMirror[contenteditable=false] p,.text-preview p,.text-preview[role=document]'))
    }else if(doc.querySelector('#iframeEditor,#richdocumentsframe,#euroofficeFrame,#euroofficeViewerFrame')){
      title(first(doc,'.office-header .file-name,.document-title,.filename-container .filename'))
    }else if(app==='files'){
      const files=doc.querySelector('.app-files')
      title(first(files,'.breadcrumb__crumbs li:last-child .breadcrumb__crumb-text')||first(files,active))
      group(t('Bestanden'),rows(files,'.files-list__row-name-text'))
    }else if(app==='photos'){
      title(first(doc,'.app-photos .photos-navigation__title__main'))
      group(t("Foto's"),rows(doc.querySelector('.app-photos'),'.photo__name,.album__title,.photo .name'))
    }else if(app==='office'){
      const office=doc.querySelector('.app-office')
      group(t('Bestanden'),rows(office,'.file-entry__name,.files-list__row-name-text'))
      group(t('Sjablonen'),rows(office,'.template-card__name'))
    }
  }else if(app==='dashboard'){
    const dashboard=doc.querySelector('#app-dashboard')
    group(t('Widgets'),rows(dashboard,'.panel--header h2'))
    group(t('Bestanden'),rows(dashboard,'.recommendation .file-name'))
  }else if(app==='activity'){
    group(t('Activiteit'),rows(doc.querySelector('.app-activity'),'.activity-entry__content__subject'))
  }
  return page
}
