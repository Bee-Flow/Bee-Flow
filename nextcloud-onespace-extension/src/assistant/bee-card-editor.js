// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'

const field=(root,key)=>root.querySelector('[data-pl-field="'+key+'"]')
function plain(text,max=100){
  return typeof text==='string'&&text.length<=max&&!/[<>@\p{Cc}\p{Cf}]|:\/\/|\b(?:www\.|tel:|data:|mailto:|javascript:|password|wachtwoord|bearer|token|secret|api[ _-]?key|authorization|access[ _-]?key|private[ _-]?key)|\b[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\b|[a-zA-Z0-9_-]{48,}/iu.test(text)?text.trim():''
}
function visible(el){
  if(!el?.isConnected||el.closest('[inert],[hidden],[aria-hidden=true],[data-no-share],[data-private],[data-sensitive]'))return false
  const doc=el.ownerDocument,rect=el.getBoundingClientRect()
  if(rect.width<4||rect.height<4||rect.left<0||rect.top<0||rect.bottom>doc.defaultView.innerHeight||rect.right>doc.defaultView.innerWidth)return false
  return el.contains(doc.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2))
}
function inspect(owner,root){
  if(owner?.app!=='planner'||!root?.matches('#wp-planner > dialog.pl-aside[open]')||
    owner.doc!==root.ownerDocument||owner.doc.hidden||document.hidden||!root.isConnected||
    root.querySelector('.pl-alert,.pl-conflict,.pl-danger-text[role=alert],input[type=password],.pl-pop:popover-open'))return
  const editor=root.querySelector('form.pl-card-editor')?.onespaceCard
  const info=editor?.status?.()
  const heading=root.querySelector('.pl-dialog-head h2')
  if(!info||!visible(heading))return
  const title=plain(heading.innerText.replace(/\s+/gu,' ').trim())
  if(title)return {editor,info,title}
}
export function clearCardEditor(doc){
  for(const form of doc?.querySelectorAll('#wp-planner > dialog.pl-aside[open] form.pl-card-editor')||[])form.onespaceCard?.clear()
}

export function cardEditorPage(owner,root){
  const view=inspect(owner,root)
  if(!view)return null
  const {info,title}=view,sections=[],items=[]
  const unchanged=key=>!info.changed.includes(key)
  // Read only persisted display values. Never expose a manual draft, people,
  // uploads, comments, hidden choices or option values. Keep staged names only.
  const key=root.querySelector('.pl-card-key')
  const name=field(root,'title')||root.querySelector('.pl-read-title')
  const cardName=info.existing&&unchanged('title')&&visible(name)&&name.scrollHeight<=name.clientHeight+1?
    plain(name.value||name.innerText,168):''
  for(const [id,label] of [['type',t('Kaarttype')],['list',t('Kolom')],['status',t('Status')],['priority',t('Prioriteit')],['points',t('Story points')],['parent',t('Bovenliggende kaart')],['sprint',t('Planning')],['start',t('Startdatum')],['due',t('Deadline')]]){
    const el=field(root,id)
    if(!unchanged(id)||!visible(el)||id==='sprint'&&!unchanged('backlog'))continue
    const text=plain(el.localName==='select'?el.selectedOptions[0]?.textContent:el.value)
    if(text)items.push(label+' · '+text)
  }
  if(items.length)sections.push({label:t('Kaartdetails'),items})
  if(info.existing&&unchanged('checks')){
    const checklist=[]
    for(const row of root.querySelectorAll('.pl-steps > .pl-step')){
      const el=row.querySelector('input[type=text],:scope > span')
      if(!visible(el)||el.scrollWidth>el.clientWidth+1)continue
      const value=plain(el.value||el.innerText,160)
      if(value)checklist.push((row.classList.contains('pl-step-done')?'✓ ':'○ ')+value)
    }
    if(checklist.length)sections.push({label:t('Checklist'),items:checklist})
  }
  if(info.labels.length)sections.push({label:t('Nog niet opgeslagen'),items:info.labels})
  return {title:cardName?[plain(key?.innerText)||title,cardName].join(' · '):title,sections}
}

export function cardEditorActions(owner,{root,visible:canHit,add}){
  const view=inspect(owner,root)
  if(!view?.info.writable)return
  const {editor,info}=view
  function offer(el,key,label,option=null,fieldTarget=el){
    const live=()=>root.contains(el)&&canHit(el)&&!el.disabled&&!el.readOnly
    if(!el||!plain(label)||!live())return
    const kind=option===null?'fill':'activate'
    const operation='planner:editor:'+key+':'+(info.existing?'update':'new')+':'+(option||'')
    let used=false
    add(el,label,{
      kind,operation,mutation:true,binding:operation+'/'+info.revision,
      fieldScope:['save','child','comment'].includes(key)?null:editor,fieldTarget,
      async run(value,signal){
        if(used||signal?.aborted!==false||!live())return false
        const current=inspect(owner,root)
        if(current?.editor!==editor||current.info.revision!==info.revision)return false
        if(kind==='fill'&&(!plain(value,500)||value!==value.trim()))return false
        used=true
        return await editor.run(info.revision,key,el,option??value,signal)===true
      },
    })
  }
  const fill=(key,label)=>offer(field(root,key),key,label)
  if(info.canSave)offer(field(root,'save'),'save',info.existing?t('Kaartwijzigingen opslaan'):t('Nieuwe kaart opslaan'),'')
  fill('title',info.existing?t('Kaarttitel wijzigen'):t('Kaarttitel invullen'))
  offer(root.querySelector('textarea[data-pl-field=description]')||field(root,'description'),'description',
    info.notes?t('Tekst toevoegen aan de beschrijving'):t('Kaartbeschrijving invullen'))
  fill('checks',t('Stap toevoegen aan de checklist'))
  fill('points',t('Story points instellen (0–10000)'))
  fill('start',t('Startdatum instellen (JJJJ-MM-DD)'))
  fill('due',t('Deadline instellen (JJJJ-MM-DD)'))
  if(info.addChild)offer(field(root,'child'),'child',t('Onderliggende kaart voorbereiden'),'')
  if(info.existing&&!info.changed.length)fill('comment',t('Reactie op deze kaart plaatsen'))
  for(const [key,label] of [['assignees',t('Toewijzen op exacte weergavenaam')],['labels',t('Bestaand label toevoegen op naam')],['depends',t('Afhankelijkheid toevoegen op kaartcode')]]){
    offer(field(root,key)?.querySelector('button[popovertarget]'),key,label)
  }
  for(const [key,label] of [['priority',t('Prioriteit')],['list',t('Kolom')],['status',t('Status')],['type',t('Kaarttype')],['sprint',t('Planning')],['parent',t('Bovenliggende kaart')]]){
    const el=field(root,key)
    if(!el||!canHit(el))continue
    const opts=[...el.options].filter(o=>!o.disabled&&!o.selected&&(key!=='parent'||o.value))
    for(const opt of opts.slice(0,key==='parent'?4:6)){
      const name=plain(opt.textContent,70)
      if(!name||opts.filter(o=>o.textContent===name).length!==1)continue
      offer(el,key,t('{field} instellen op {value}',{field:label,value:name}),opt.value,opt)
    }
  }
  for(const button of field(root,'color')?.querySelectorAll('button[data-color]')||[]){
    const color=plain(button.getAttribute('aria-label'))
    if(color&&button.getAttribute('aria-pressed')==='false')offer(button,'color',t('Kaartkleur · {color}',{color}),button.dataset.color)
  }
}
