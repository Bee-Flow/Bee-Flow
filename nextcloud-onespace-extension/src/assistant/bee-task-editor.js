// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from '../i18n.js'

// Never serialise the editor, a task object, a description, an identifier or
// text currently being composed. Read only visible, unchanged display values.
const privateText=/[<>@\p{Cc}\p{Cf}\u2028\u2029]|:\/\/|\b(?:www\.|tel:|data:|mailto:|javascript:|password|wachtwoord|bearer|token|secret|api[ _-]?key|authorization|access[ _-]?key|private[ _-]?key|otp\b|pincode|2fa\b)|\b(?:sk[-_]|ghp_|AKIA)[a-zA-Z0-9_-]{12,}|\b[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\b|[a-zA-Z0-9_-]{48,}/iu
const plain=(text,max=100)=>typeof text==='string'&&text.trim()&&text.length<=max&&!privateText.test(text)?text.trim():''
const field=(root,key)=>root.querySelector('[data-wt-field="'+key+'"]')

function shown(el){
  if(!el?.isConnected||el.closest('[hidden],[inert],[aria-hidden=true],[data-private],[data-sensitive],[data-secret],[data-no-share]'))return false
  const doc=el.ownerDocument,win=doc.defaultView
  const r=el.getBoundingClientRect()
  if(r.width<4||r.height<4||r.left<0||r.top<0||r.right>win.innerWidth||r.bottom>win.innerHeight)return false
  for(let n=el;n;n=n.parentElement){
    const css=win.getComputedStyle(n)
    if(css.display==='none'||css.visibility!=='visible'||Number(css.opacity)<.15||css.contentVisibility==='hidden'||css.clip!=='auto')return false
  }
  const x=r.left+r.width/2,y=r.top+r.height/2
  if(!el.contains(doc.elementFromPoint(x,y)))return false
  if(win===window)return true
  const frame=win.frameElement
  if(!frame||frame.ownerDocument!==document||!shown(frame))return false
  const rect=frame.getBoundingClientRect()
  return document.elementFromPoint(rect.left+frame.clientLeft+x,rect.top+frame.clientTop+y)===frame
}

function inspect(owner,root){
  if(owner?.app!=='tasks'||!root?.matches('#wp-tasks > dialog.wt-editor[open]')||
    owner.doc!==root.ownerDocument||owner.doc.hidden||document.hidden||!root.isConnected||
    root.querySelector('.wt-danger,.wt-colors,.wt-readonly,input[type=password],.wt-form-error'))return
  const editor=root.onespaceTask
  const info=editor?.status?.()
  const heading=root.querySelector('header > #wt-editor-title')
  if(!info||!shown(heading))return
  const title=plain(heading.innerText)
  if(title)return {editor,info,title}
}

function caption(el){
  if(!shown(el)||el.scrollWidth>el.clientWidth+1)return ''
  return plain(el.innerText)
}

export function taskEditorPage(owner,root){
  const view=inspect(owner,root)
  if(!view)return null
  const {title,info}=view
  const sections=[]
  const group=(label,items)=>{if(items.length)sections.push({label,items:items.slice(0,20)})}
  const items=[]
  const original=key=>info.existing&&!info.changed.includes(key)
  const name=field(root,'title')
  if(original('title')&&shown(name)&&name.scrollWidth<=name.clientWidth+1){
    const value=plain(name.value,180)
    if(value)items.push(value)
  }
  const source=root.querySelector('.wt-source')
  const list=root.querySelector('select.wt-list')
  const destination=source?caption(source):shown(list)?plain(list.selectedOptions[0]?.textContent):''
  if(destination)items.push(t('Lijst · {name}',{name:destination}))
  const parent=caption(root.querySelector('.wt-parent'))
  if(parent)items.push(t('Hoofdtaak · {name}',{name:parent}))
  const priority=field(root,'priority')
  if(!info.changed.includes('priority')&&shown(priority)){
    const value=plain(priority.selectedOptions[0]?.textContent)
    if(value)items.push(t('Prioriteit · {value}',{value}))
  }
  for(const [key,label] of [['start',t('Startdatum')],['due',t('Einddatum')]]){
    const input=field(root,key)
    if(!info.changed.includes(key)&&shown(input)&&/^\d{4}-\d{2}-\d{2}$/.test(input.value))items.push(label+' · '+input.value)
  }
  group(t('Taakdetails'),items)
  if(original('labels'))group(t('Labels'),Array.from(root.querySelectorAll('.wt-labels > button'),caption).filter(Boolean))
  group(t('Subtaken'),Array.from(root.querySelectorAll('.wt-child > .wt-child-open'),caption).filter(Boolean))
  if(info.changed.length)group(t('Nog niet opgeslagen'),info.changed.map(key=>fieldNames()[key]).filter(Boolean))
  return {title,sections}
}

function fieldNames(){
  return {title:t('Taak'),description:t('Notities'),start:t('Startdatum'),due:t('Einddatum'),priority:t('Prioriteit'),labels:t('Labels')}
}

export function clearTaskEditor(doc){
  doc?.querySelector('#wp-tasks > dialog.wt-editor[open]')?.onespaceTask?.clear()
}

export function taskEditorActions(owner,{root,visible,add}){
  const view=inspect(owner,root)
  if(!view)return
  const {editor,info}=view
  function offer(el,key,label,kind='activate',option,fieldTarget=el){
    const live=()=>root.contains(el)&&shown(el)&&visible(el)&&!el.disabled&&!el.readOnly
    if(!el||!plain(label)||!live())return
    // Permission to fill an empty field or create a task must never double
    // as permission to overwrite the contents of an existing task.
    let operation='task:'+key+(option||'')
    if(key==='open')operation+=':'+label
    if(kind==='fill'&&el.value)operation+=':replace'
    if(key==='save'&&info.existing)operation+=':update'
    let used=false
    add(el,label,{
      kind,mutation:true,binding:'tasks:editor:'+info.revision+':'+key+':'+(option||''),
      operation,fieldScope:kind==='fill'||key==='priority'?editor:null,fieldTarget,
      async run(value,signal){
        if(used||signal?.aborted!==false||!live())return false
        const current=inspect(owner,root)
        if(current?.editor!==editor||current.info.revision!==info.revision)return false
        if(kind==='fill'&&(!plain(value,500)||value!==value.trim()))return false
        used=true
        return await editor.run(info.revision,key,el,kind==='fill'?value:option,signal,owner.flow===true)===true
      },
    })
  }
  const fill=(key,label)=>offer(field(root,key),key,label,'fill')
  fill('title',field(root,'title')?.value?t('Taaktitel wijzigen'):t('Taaktitel invullen'))
  fill('description',info.hasNotes?t('Taaknotities vervangen'):t('Taaknotities invullen'))
  if(!info.timed){
    fill('start',t('Startdatum instellen (JJJJ-MM-DD)'))
    fill('due',t('Einddatum instellen (JJJJ-MM-DD)'))
  }
  const priority=field(root,'priority')
  for(const option of priority?.options||[]){
    if(option.selected||option.disabled||!['urgent','high','normal','low'].includes(option.value))continue
    const name=plain(option.textContent,32)
    if(name)offer(priority,'priority',t('Prioriteit instellen op {value}',{value:name}),'activate',option.value,option)
  }
  fill('labels',t('Label toevoegen aan taak'))
  if(info.canSave)offer(field(root,'save'),'save',info.existing?t('Taakwijzigingen opslaan'):t('Nieuwe taak opslaan'))
  if(info.canAddChild)offer(field(root,'child'),'child',t('Formulier voor een subtaak openen'))
  if(!info.changed.length){
    const children=new Map()
    for(const child of root.querySelectorAll('.wt-child > .wt-child-open')){
      const name=caption(child)
      if(name)children.set(name,children.has(name)?null:child)
    }
    for(const [name,child] of children)if(child)offer(child,'open',t('Subtaak ‘{name}’ openen',{name}))
  }
}
