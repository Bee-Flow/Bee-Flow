// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'
import {contentEditor} from './bee-office-content.js'
import {universalPage} from './bee-universal.js'
import {viewerSurface,viewerPage,sharedFragment} from './bee-viewer.js'
import {activeEditor} from './bee-editor.js'
import {calendarPage,calendarRoot} from './bee-calendar.js'
import {cardEditorPage} from './bee-card-editor.js'
import {taskEditorPage} from './bee-task-editor.js'
import {officeSurface,officePage} from './bee-office.js'
import {visibleReader} from './bee-native.js'
import {dialogSurface,genericPage,genericSurface} from './bee-generic.js'

// Never serialise a complete DOM node, API response or document URL. The
// preview and the envelope for the Hub are built from the same bounded values.
const unsafe=/(?::\/\/|\b(?:www\.|mailto:|data:|javascript:|blob:|file:|tel:)|(?:^|\s)\/\/|<\/?[a-z!][^>]*>|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+|\b(?:password|wachtwoord|bearer|api[ _-]?key|token|secret|authorization|access[ _-]?key|private[ _-]?key)\b(?:\s*[:=]|\s+\S)|\b(?:sk[-_]|ghp_|AKIA)[a-zA-Z0-9_-]{12}|[a-zA-Z0-9_-]{48})/iu

function plain(value,max){
  if(typeof value!=='string'||value.length>4096)return ''
  const text=value.replace(/[\p{Cc}\u200b\u202a-\u202e\u2066-\u2069\ufeff\s]+/gu,' ').trim()
  if(!text||unsafe.test(text))return ''
  return text.length<=max?text:text.slice(0,max-1).replace(/[\uD800-\uDBFF]$/,'')+'…'
}
function validApplicationId(id){
  return typeof id==='string'&&id.length>0&&id.length<=64&&!/[^A-Za-z0-9_-]/.test(id)
}
export function normalizePage(app,label,source){
  if(!validApplicationId(app)||!plain(label,100)||!Array.isArray(source?.sections))return null
  const title=plain(source.title,200)
  const page={app,label:plain(label,100),...(title?{title}:{}),sections:[]}
  let left=10000
  for(const section of source.sections.slice(0,40)){
    if(page.sections.length>=12||left<200)break
    const name=plain(section?.label,100)
    if(!name||!Array.isArray(section.items))continue
    const items=new Set()
    for(const value of section.items.slice(0,100)){
      const item=plain(value,400)
      if(!item||items.has(item))continue
      if(items.size>=25||left<item.length)break
      left-=item.length
      items.add(item)
    }
    if(items.size){
      let unique=name
      let n=1
      while(page.sections.some(s=>s.label===unique))unique=plain(name,90)+' ('+(++n)+')'
      page.sections.push({label:unique,items:[...items]})
    }
  }
  return page.sections.length||page.title?page:null
}
export function pageText(page){
  const summary=[t('Zichtbare pagina in OneSpace'),[page.label,page.title].filter(Boolean).join(' · ')]
  for(const group of page.sections)summary.push([group.label,...group.items.map(s=>'• '+s)].join('\n'))
  // Legacy chat inputs have a smaller message size limit.
  const text=summary.join('\n\n')
  return text.length>7700?text.slice(0,7699).replace(/[\uD800-\uDBFF]$/,'')+'…':text
}

const join=(...values)=>values.filter(Boolean).join(' · ')
const dedicated=new Set(['files','mail','calendar','spreed','talk','notes','contacts','activity','dashboard','beeflow_mail','beeflow_agenda','richdocuments','eurooffice'])
export const supportsDialog=app=>!['home','planner','tasks','bookings','richdocuments','eurooffice'].includes(app)

export function currentPage(surface,nativePage){
  if(!surface)return null
  const {app,label,doc}=surface
  if(!doc?.body||doc.visibilityState==='hidden')return null
  if(['mail','beeflow_mail'].includes(app)&&doc.querySelector('.op[data-opsteller]'))return normalizePage(app,label,universalPage(surface))
  const viewer=viewerSurface(surface)
  if(viewer)return normalizePage(app,label,viewerPage(viewer))
  const appointment=calendarRoot(surface)
  if(appointment)return normalizePage(app,label,calendarPage(surface,appointment))
  const editor=activeEditor(surface)
  if(editor)return normalizePage(app,label,app==='planner'?cardEditorPage(surface,editor):taskEditorPage(surface,editor))
  if(surface.screenSupport&&doc.querySelector('#euroofficeFrame')){
    const office=officeSurface(surface)
    if(!office)return null
    const type=office.type==='slide'?t('Presentatie'):office.type==='cell'?t('Spreadsheet'):t('Document')
    const fragment=sharedFragment({...office,key:surface.key,doc,app,root:office.frame})
    const items=[type]
    if(surface.documentSupport&&!contentEditor(office,surface)&&/\.(?:pptx|docx)$/i.test(office.name))
      items.push(t('De knop ‘Bewerken in Bee Flow’ staat bovenaan in het zijpaneel, naast de bestandsnaam. Alleen de gebruiker kan deze aanklikken. Selecteer de tekst, cellen of diaonderdelen daarna in de nieuwe privéchat.'))
    return normalizePage(app,label,{title:office.name,sections:[{label:t('Geopend in Office'),items},...officePage(surface)?.sections||[],...(fragment?[fragment]:[])]})
  }
  if(doc.querySelector('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]')){
    const dialog=supportsDialog(app)&&dialogSurface(surface)
    if(dialog)return normalizePage(app,label,{title:dialog.title,sections:[]})
    if(doc.querySelector('dialog[open]:modal')||Array.from(doc.querySelectorAll('[role=dialog],[role=alertdialog],[aria-modal=true]'))
      .some(el=>el.getClientRects().length&&doc.defaultView.getComputedStyle(el).visibility!=='hidden'))return null
  }
  const {read,first:one,rows:collect}=visibleReader(doc)
  // Use only visible words. Distinguish an abbreviated name from a complete
  // filename, and do not turn half a timestamp into an unexplained number.
  const clipped=el=>!!el&&el.scrollWidth>el.clientWidth+1&&el.clientWidth>0
  const filename=el=>{
    const value=read(el)
    return value&&clipped(el)&&!value.endsWith('…')?value+'…':value
  }
  let title=''
  const sections=[]
  const group=(label,items)=>{if(items.length)sections.push({label,items})}
  if(app==='home'){
    const root=doc.querySelector('#onespace-home')
    if(!root)return null
    group(t('Verder werken'),collect(root,'.wp-resume .wp-caption strong',el=>{
      const name=filename(el)
      const metadata=el.parentNode.querySelector('span')
      const details=read(metadata)
      return name?join(name,clipped(metadata)?details.split(' · ')[0]:details):''
    }))
    group(one(root,'.wp-tabs [aria-pressed=true]')||t('Bestanden'),[
      ...collect(root,'.wp-row .wp-col-name strong',el=>{
        const name=filename(el)
        const row=el.closest('.wp-row')
        return name?join(name,one(row,'.wp-col-path a'),one(row,'.wp-col-mtime')||one(row,'.wp-col-name small'),one(row,'.wp-col-size')):''
      }),...collect(root,'.wp-browser .wp-caption strong',filename),
    ])
    if(!sections.length)title=one(root,'.wp-browser .wp-heading h3,.wp-welcome h2')
  }else if(app==='planner'){
    const root=doc.querySelector('#wp-planner')
    if(!root||root.querySelector('.pl-warning,.pl-alert,.pl-aside[open]'))return null
    const view=one(root,'.pl-tabs [aria-current=page]')
    title=join(one(root,'.pl-title .pl-truncate'),view)||one(root,'.pl-welcome h1,.pl-welcome h2,.pl-empty h2')
    group(t('Actieve sprint'),collect(root,'.pl-sprint-shortcut'))
    // No activity feed, hidden votes, descriptions, people or attachments.
    for(const lane of root.querySelectorAll('.pl-lane')){
      const name=one(lane,'.pl-lane-title .pl-truncate')
      if(!name)continue
      const cards=collect(lane,'.pl-card-title button',el=>{
        const title=read(el)
        const card=el.closest('.pl-card')
        return title?join(one(card,'.pl-card-id > span'),title,one(card,'.pl-date'),one(card,'.pl-points')):''
      })
      group(name,cards)
    }
    group(t('Sprints'),collect(root,'.pl-sprint-head h3'))
    group(t('Kaarten'),collect(root,'.pl-row-title .pl-truncate,button.pl-chart-col .pl-truncate'))
  }else if(app==='tasks'){
    const root=doc.querySelector('#wp-tasks')
    if(!root||root.querySelector('.wt-editor[open]'))return null
    title=one(root,'.wt-name h2')
    group(t('Mijn taken'),collect(root,'.wt-row',row=>{
      const title=one(row,'.wt-title > span')
      if(!title||!row)return ''
      return join(title,one(row,'.wt-meta > span'),one(row,'.wt-deadline'),row.classList.contains('wt-complete')&&t('Voltooid'))
    }))
  }else if(app==='bookings'){
    // Do not share links, invitation details, guest fields or free/busy URLs.
    const root=doc.querySelector('#wp-bookings .bk-detail')
    title=one(root,'.bk-intro h2')||(!root?one(doc,'#wp-bookings .bk-heading h1'):'')
    group(t('Afspraak'),collect(root,'.bk-intro .bk-meta'))
    const slots=collect(root,'.bk-times[aria-busy=false] .bk-slots time')
    const date=one(root,'.bk-times h3')
    if(slots.length)group(t('Beschikbare tijden'),[join(date,one(root,'.bk-month .bk-meta')),...slots].filter(Boolean))
  }else{
    // Never fall back to a general reader for a protected area of a known
    // client (for instance a draft or an open text editor).
    if(!dedicated.has(app)){
      if((app==='photos'||app==='office')&&nativePage){
        const page=normalizePage(app,label,nativePage(app,doc))
        if(page)return page
      }
      const source=genericPage(doc)
      if(app==='circles'&&genericSurface(doc)){
        const teams=doc.querySelector('#content.app-circles > #circles-teams > #content-vue.app-teams')
        const nav=teams?.querySelector('#app-navigation-vue[aria-hidden=false]:not(.app-navigation--closed)')
        const name=one(nav,'.team-navigation__team-header .team-header__name')
        if(name)source.title=join(name,source.title)
        const names=collect(teams,'main#app-content-vue a[class*="team-card_"] span[class*="team-card__name_"]',el=>clipped(el)?'':read(el,100))
        if(names.length)source.sections.unshift({label:t('Mijn teams'),items:names})
        const items=collect(nav,'.team-navigation__entry .app-navigation-entry__name,.team-navigation__add .button-vue__text')
        if(items.length)source.sections.unshift({label:t('Teamonderdelen'),items})
      }
      const result=normalizePage(app,label,source)
      if(result||!genericSurface(doc))return result||normalizePage(app,label,universalPage(surface))
      return normalizePage(app,label,{title:label,sections:[]})
    }
    if(!nativePage)return null
    const data=nativePage(app,doc)
    if((app==='spreed'||app==='talk')&&!data.title&&!data.sections.length){
      data.title=one(doc,'.app-talk .talk-dashboard__menu h2,.app-talk .talk-dashboard h2,.talk-dashboard__header h2')
    }
    return normalizePage(app,label,data)||normalizePage(app,label,universalPage(surface))
  }
  return normalizePage(app,label,{title,sections})||normalizePage(app,label,universalPage(surface))
}
