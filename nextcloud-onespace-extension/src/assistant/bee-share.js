// SPDX-License-Identifier: AGPL-3.0-or-later
import {pageSuggestion} from '../bee-text'
import {currentPage,pageText,supportsDialog} from './bee-page'
import {controlLabels,pageControls,sameControl} from './bee-controls'
import {approvals} from './bee-approval'
import {documentFragments} from './bee-fragments'
import {clearTaskEditor} from './bee-task-editor'
import {clearCardEditor} from './bee-card-editor'
import {closeOffice,mountOffice,officeSurface} from './bee-office'
import {clearCalendar} from './bee-calendar'
import {closeFields} from './bee-fields'
import {clearTeamSteps} from './bee-teams'
import {lineIcon,permissionOptions} from './bee-permissions'
import {button,icon,node} from '../shell-dom'
import {t} from '../i18n.js'

export const requestId=()=>Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
const sameActions=(a,b)=>a.length===b.length&&a.every((control,i)=>sameControl(control,b[i]))
const frozen=()=>document.body.classList.contains('wp-assistant-cover')
const switching=()=>document.body.classList.contains('wp-switching')

// Consent is local to this open panel and the private conversation. Only a
// Hub that can withdraw consent while suspended may follow the user between
// apps. A change of page always retires the previous list of action IDs.
export function pageSharing({surface,nativePage,send,asDraft,onView,slot}){
  const area=node('section','wp-share')
  area.setAttribute('aria-label',t('Pagina in Bee Flow'))
  const row=node('div','wp-share-row')
  // A scripted input.click() also produces a trusted change event in some
  // browsers. Cancel activation itself, including clicks on the parent label.
  area.addEventListener('click',event=>{
    if(!event.isTrusted&&event.target.closest?.('input,label'))event.preventDefault()
  },true)
  const toggle=button(null,null,'wp-share-toggle')
  const image=node('span','wp-share-icon')
  const caption=node('span','wp-share-caption')
  const name=node('strong')
  const subtitle=node('small')
  caption.append(name,subtitle)
  toggle.append(image,caption,icon('angle'))
  toggle.setAttribute('aria-controls','wp-share-preview')
  toggle.setAttribute('aria-expanded','false')
  const action=button(null,null,'wp-share-main')
  row.append(toggle,action)
  const detail=node('div','wp-share-detail')
  detail.id='wp-share-preview'
  detail.setAttribute('role','region')
  detail.setAttribute('aria-label',t('Delen en toegang'))
  detail.hidden=true
  const hint=node('p','wp-share-hint')
  const list=node('div','wp-share-list')
  const settings=node('div','wp-share-settings')
  const source=node('div','wp-share-source')
  source.setAttribute('role','group')
  source.setAttribute('aria-label',t('Toegang van Bee Flow'))
  const normal=button(t('Scherm en apps'),null,'wp-share-apps')
  const screen=button(t('Alleen scherm'),null,'wp-share-screen')
  normal.prepend(lineIcon('apps'))
  screen.prepend(lineIcon('screen'))
  source.append(normal,screen)
  const options=permissionOptions(changeMode)
  const sourceHint=node('p','wp-share-description')
  const permission=node('label','wp-share-permission',t('Toestemming'))
  const mode=node('select','wp-share-mode')
  function modes(){
    mode.replaceChildren()
    const options=[
      ...(flowSupport?[
        ['read',t('Alleen lezen')],
        ['always',t('Elke wijziging goedkeuren')],
        ['all',t('Volledige toegang')],
      ]:[
        ['always',t('Elke stap goedkeuren')],
        ['safe',t('Direct zoeken, overige acties voorleggen')],
        ['read',t('Alleen meelezen')],
      ]),
    ]
    for(const [key,text] of options){
      const option=node('option','',text)
      option.value=key
      mode.append(option)
    }
    mode.value=approval
  }
  permission.append(mode)
  const confirm=node('div','wp-share-confirm')
  const warning=node('p','',t('Bee Flow mag tijdens het delen zelf gegevens wijzigen en berichten versturen.'))
  const confirmButtons=node('div','wp-share-buttons')
  const cancelAll=button(t('Annuleren'),null,'wp-share-cancel-all')
  const allowAll=button(t('Volledige toegang geven'),null,'wp-share-allow-all')
  confirmButtons.append(cancelAll,allowAll)
  confirm.append(warning,confirmButtons)
  confirm.hidden=true
  const follow=node('input','wp-share-follow')
  follow.type='checkbox'
  follow.checked=true
  const remember=node('label','wp-share-remember')
  const followText=node('span')
  remember.append(follow,followText)
  const policy=node('p','wp-share-policy')
  const available=node('details','wp-share-controls')
  const summary=node('summary')
  const menu=node('ul')
  available.append(summary,menu)
  settings.append(source,sourceHint,permission,options.group,confirm,remember,policy,available)
  const buttons=node('div','wp-share-buttons')
  const draft=button(t('Als tekst gebruiken'),null,'wp-share-draft')
  const attach=button(t('Delen met deze chat'),null,'wp-share-attach')
  const suggest=button(null,null,'wp-share-suggest')
  suggest.hidden=true
  suggest.title=t('Vraag als concept gebruiken')
  const state=node('span','wp-share-state')
  state.setAttribute('role','status')
  const done=button(t('Gereed'),null,'wp-share-done')
  const scope=node('details','wp-share-scope')
  const scopeLabel=node('summary')
  const scopeActions=node('div','wp-share-scope-actions')
  const more=node('div','wp-share-details-group')
  const advanced=node('details','wp-share-advanced')
  advanced.append(node('summary','',t('Meer opties')))
  const shareTarget=node('strong','wp-share-target')
  const title=node('div','wp-share-titlebar')
  title.append(node('h3','',t('OneSpace-scherm delen')),shareTarget)
  scope.append(scopeLabel,hint,list,scopeActions)
  scope.name=available.name=advanced.name='wp-share-preview-part'
  more.append(scope,advanced,available)
  buttons.append(attach,done)
  detail.append(title,settings,more,buttons)
  function arrange(){
    area.classList.toggle('wp-access',flowSupport)
    title.hidden=more.hidden=!flowSupport
    attach.textContent=flowSupport?t('Scherm delen'):t('Delen met deze chat')
    if(flowSupport){
      scopeActions.append(draft)
      scope.append(hint,list,scopeActions)
      advanced.append(source,sourceHint,remember)
      more.append(scope,advanced,available)
    }else{
      settings.prepend(source,sourceHint)
      settings.append(remember,available)
      detail.insertBefore(hint,buttons)
      detail.insertBefore(list,buttons)
      buttons.prepend(draft)
    }
    scope.open=advanced.open=available.open=false
    followText.textContent=flowSupport?t('Blijf delen bij het wisselen van app'):t('Blijf delen als ik in deze chat van app wissel')
  }
  area.hidden=true

  let revalidating=false
  let requested=false,suggested=false,enabled=false,supported=false,tools=false,paused=false
  let page=null,owner=null,controls=[],live=null
  let compactChat=false
  let nextId=null,watcher=null,timer,timeout,sent='',stopListeners=null
  let approval='always',followApps=true,screenOnly=false,screenSupport=false,flowSupport=false,documentSupport=false,continuation=false
  modes()
  arrange()
  const choices=new Map()
  const preferences=()=>{
    if(!choices.has(owner.app))choices.set(owner.app,{title:true,excluded:new Set()})
    return choices.get(owner.app)
  }
  function selected(){
    if(!page||!owner)return null
    const {app,label,title,sections}=page
    const prefs=preferences()
    const result={app,label,...(prefs.title&&title?{title}:{}),sections:sections.filter(s=>!prefs.excluded.has(s.label))}
    return result.title||result.sections.length?result:null
  }
  // With a partial selection, neither action labels nor a native search may
  // silently reintroduce information the user explicitly removed.
  const partial=()=>!!owner&&(!preferences().title||preferences().excluded.size>0)
  const interactive=()=>tools&&approval!=='read'&&!partial()
  const follows=()=>enabled&&tools&&followApps
  const matches=now=>!!now&&now.key===owner?.key&&now.doc===owner.doc&&now.app===owner.app
  const sameApp=now=>!!now&&now.doc===owner?.doc&&now.app===owner.app
  let navigation=null
  function view(){
    const now=surface()
    if(!now)return null
    return {...now,screenOnly,approval,screenSupport,flow:flowSupport,documentSupport,
      navigate:flowSupport&&followApps&&now.openApp?navigate:null,
      allowDialog:tools&&screenSupport&&approval!=='read'&&supportsDialog(now.app)}
  }
  function release(){
    if(!owner)return
    closeFields(owner.doc)
    clearTaskEditor(owner.doc)
    clearCardEditor(owner.doc)
    clearCalendar(owner.doc)
    unmountOffice()
    fragments.close()
    clearTeamSteps(owner.doc)
  }
  let hideStatus
  const notify=message=>{
    clearTimeout(hideStatus)
    state.textContent=message
    if(flowSupport&&message===t('Actie uitgevoerd.'))hideStatus=setTimeout(()=>{state.textContent=''},2400)
  }
  const review=approvals({
    send,notify,afterStep,returnFocus:()=>toggle.focus({preventScroll:true}),
    getPage:()=>enabled&&tools&&!requested&&!nextId&&!paused&&interactive()&&!area.hidden?live:null,
    recheck(id){
      const now=view()
      if(!matches(now)||frozen()||switching()||!page||JSON.stringify(currentPage(now,nativePage))!==JSON.stringify(page))return null
      return pageControls(now,page).find(control=>control.id===id)
    },
    refresh:applied=>{
      if(applied&&!flowSupport&&screenSupport){continuation=true;suggested=false}
      if(enabled&&!switching()){schedule();render()}
    },
  })
  const fragments=documentFragments({current:()=>enabled&&!paused&&!document.hidden&&!frozen()&&matches(surface())?view():null,changed:schedule,notify})
  const office=node('div','wp-share-office')
  office.id='wp-bee-office'
  office.hidden=true
  let file=null
  function unmountOffice(){
    if(!file)return
    clearTimeout(file.renew)
    file.loader.abort()
    closeOffice(file.doc)
    file=null
    office.hidden=true
  }
  async function checkOfficeAccess(now,ref){
    const {signal}=ref.loader
    let result
    try{
      result=await now.documentAccess(ref.id,ref.name,AbortSignal.any([signal,AbortSignal.timeout(10000)]))
    }catch{ /* A permission that cannot be confirmed must expire. */ }
    if(file!==ref||signal.aborted)return
    if(typeof result!=='boolean')return stop(t('Controleer of je dit bestand nog kunt openen en downloaden.'))
    if(ref.editable&&!result){
      review.cancel()
      review.forget()
    }
    if(!ref.readable||ref.editable!==result){
      ref.readable=true
      ref.editable=result
      schedule()
    }
    // A read-only chat can remain open without a single action. Recheck
    // its grant too, independently of the editor's frequent local refresh.
    ref.renew=setTimeout(()=>checkOfficeAccess(now,ref),15000)
  }
  function editorAccess(now){
    fragments.refresh(enabled&&screenSupport?now:null)
    const current=enabled&&screenSupport&&now?.doc.querySelector('#euroofficeFrame')&&officeSurface(now)
    if(!current){unmountOffice();return}
    if(file?.frame!==current.frame||file.wrapper!==current.frame.contentDocument||file.id!==current.fileId||file.name!==current.name){
      unmountOffice()
      const loader=new AbortController()
      const ref=file={doc:now.doc,frame:current.frame,wrapper:current.frame.contentDocument,
        id:current.fileId,name:current.name,readable:false,editable:false,loader}
      if(typeof now.documentAccess==='function')void checkOfficeAccess(now,ref)
      // Older hosts have only the explicit, manual Smart Picker. They must
      // never receive a stream of selected cells through the Excel plug-in.
      else ref.readable=current.type!=='cell'
    }
    const ref=file
    if(!ref.readable)return
    office.hidden=!mountOffice(now,office,{notify,changed:schedule,editable:()=>ref===file&&ref.editable&&enabled&&interactive()&&!paused})
  }
  area.append(row,office,review.area,detail,fragments.area,suggest,state)

  // In a flow-capable host the permission switch belongs in the panel
  // heading. Leave Office's live hit target in its own, always visible row.
  function heading(){
    if(!slot)return
    slot.hidden=area.hidden||!flowSupport
    if(!slot.hidden&&row.parentNode!==slot)slot.append(row)
    if(slot.hidden&&row.parentNode!==area)area.prepend(row)
  }

  function render(){
    onView?.()
    area.hidden=!owner&&!enabled
    heading()
    if(area.hidden)return
    area.classList.toggle('wp-sharing',enabled&&!paused)
    area.classList.toggle('wp-paused',paused)
    const label=owner?.label||t('Pagina in Bee Flow')
    const symbol=owner?.apps?.get(owner.app)?.symbol||'page'
    if(image.dataset.symbol!==symbol){
      image.dataset.symbol=symbol
      image.replaceChildren(icon(symbol))
    }
    const granted=partial()?'read':approval
    const activeName=mode.querySelector('option[value="'+granted+'"]')?.textContent||''
    const sharing=selected()
    const contextName=sharing?.title
    const snapshot=enabled&&!paused&&frozen()
    name.textContent=paused?t('Delen gepauzeerd'):flowSupport?
      (contextName||label):
      enabled?t('Gedeeld · {app}',{app:label}):t('Pagina · {app}',{app:label})
    const sourceName=screenOnly?t('Alleen scherm'):t('Scherm en apps')
    shareTarget.textContent=contextName||label
    toggle.hidden=flowSupport&&!enabled
    subtitle.hidden=!flowSupport||!enabled||paused
    subtitle.textContent=snapshot?t('Momentopname'):activeName
    toggle.title=[name.textContent,subtitle.hidden?'':subtitle.textContent,
      !subtitle.hidden&&!snapshot&&granted!=='read'?sourceName:''].filter(Boolean).join(' · ')
    toggle.setAttribute('aria-label',toggle.title)
    toggle.setAttribute('aria-description',t('Delen en toegang'))
    toggle.setAttribute('aria-expanded',String(!detail.hidden))
    const mainText=enabled?t('Stop delen'):flowSupport?t('Scherm delen'):detail.hidden?t('Pagina delen'):t('Sluiten')
    const actionStyle=[flowSupport,enabled,mainText].join()
    if(action.dataset.style!==actionStyle){
      action.dataset.style=actionStyle
      action.replaceChildren(node('span','',mainText))
      action.title=mainText
      action.setAttribute('aria-label',mainText)
      if(flowSupport)action.prepend(lineIcon(enabled?'stop':'screen'))
    }
    if(flowSupport&&!enabled){
      action.setAttribute('aria-controls',detail.id)
      action.setAttribute('aria-expanded',String(!detail.hidden))
      action.removeAttribute('aria-pressed')
    }else{
      action.removeAttribute('aria-controls')
      action.removeAttribute('aria-expanded')
      action.setAttribute('aria-pressed',String(enabled))
    }
    area.classList.toggle('wp-full-access',enabled&&!paused&&interactive()&&approval==='all')
    area.classList.toggle('wp-share-open',!detail.hidden)
    done.hidden=!flowSupport||!enabled
    done.disabled=!confirm.hidden
    buttons.hidden=flowSupport&&!confirm.hidden
    permission.hidden=flowSupport
    options.update(flowSupport,confirm.hidden?granted:'all',partial())
    more.hidden=!flowSupport||!confirm.hidden
    const count=(sharing?.title?1:0)+(sharing?.sections.length||0)
    scopeLabel.textContent=enabled?t('Gedeelde inhoud ({count})',{count}):t('Geselecteerd ({count})',{count})
    const none=!sharing
    suggest.hidden=compactChat||snapshot||!enabled||paused||requested||suggested||!detail.hidden||review.waiting||review.running||!office.hidden||!fragments.area.hidden
    if(!suggest.hidden)suggest.textContent=continuation?t('Volgende stap voorbereiden'):pageSuggestion(owner.app,interactive(),page?.title)
    draft.disabled=none
    attach.hidden=!supported||enabled
    attach.disabled=none||!confirm.hidden
    settings.hidden=!tools
    mode.disabled=!!owner&&partial()
    source.hidden=!screenSupport||!interactive()
    sourceHint.hidden=!flowSupport||source.hidden
    sourceHint.textContent=screenOnly?t('Alleen wat je op deze pagina ziet en kunt bedienen.'):t('Gebruik de pagina en je gekoppelde Nextcloud-apps.')
    policy.hidden=flowSupport&&!partial()
    if(!page&&flowSupport)scopeLabel.textContent=t('Waarom is delen gepauzeerd?')
    normal.setAttribute('aria-pressed',String(!screenOnly))
    screen.setAttribute('aria-pressed',String(screenOnly))
    available.hidden=!interactive()||!controls.length
    if(!available.hidden){
      summary.title=t('Acties op deze pagina ({count})',{count:controls.length})
      summary.textContent=flowSupport?t('Acties ({count})',{count:controls.length}):summary.title
    }
    if(partial())policy.textContent=t('Je deelt een selectie. Bee Flow kan alleen de aangevinkte onderdelen lezen.')
    else if(approval==='read')policy.textContent=t('Bee Flow leest de gedeelde pagina en kan geen acties uitvoeren.')
    else{
      const scope=screenOnly?t('Bee Flow gebruikt de zichtbare bediening, zonder aparte koppeling met je apps.'):t('Bee Flow kan het scherm bedienen en je Nextcloud-koppelingen gebruiken.')
      const consent=approval==='all'?t('Bee Flow voert acties direct uit en kan bij twijfel om akkoord vragen.'):
        t('Wijzigingen en verzendingen vragen altijd je akkoord.')
      policy.textContent=scope+' '+consent
    }
    if(!page)hint.textContent=paused?t('Op deze pagina deelt OneSpace niets. Delen wordt hervat zodra er weer een geschikte weergave is.'):
      t('Er zijn geen zichtbare onderdelen om mee te nemen. Sluit een dialoog of open een andere weergave.')
    else if(!supported)hint.textContent=t('Je kunt de gekozen regels als concept bekijken en zelf in de chat plakken.')
    else if(frozen())hint.textContent=t('Bij je volgende vragen gaat deze momentopname mee. Details uit antwoorden blijven in de chat.')
    else hint.textContent=t('Gekozen onderdelen scrollen mee en worden gedeeld bij je vragen. Details uit antwoorden blijven in de chat.')
  }
  function draw(){
    const focused=list.contains(document.activeElement)?document.activeElement?.value:null
    const y=list.scrollTop
    list.replaceChildren()
    const prefs=owner&&preferences()
    function add(label,heading,items){
      const group=node('div',label?'wp-share-group':'wp-share-title')
      const line=node('label')
      const input=node('input')
      input.type='checkbox'
      input.value=label
      input.checked=label?!prefs.excluded.has(label):prefs.title
      line.append(input,node('strong','',heading))
      group.append(line)
      if(items){
        line.append(node('small','',String(items.length)))
        const ul=node('ul')
        for(const text of items)ul.append(node('li','',text))
        group.append(ul)
      }
      list.append(group)
      input.addEventListener('change',e=>{
        if(!e.isTrusted||!input.isConnected||!owner||prefs!==preferences())return
        if(!label)prefs.title=input.checked
        else if(input.checked)prefs.excluded.delete(label)
        else prefs.excluded.add(label)
        if(enabled&&!selected())return stop()
        resetScope()
      })
      if(label===focused)input.focus({preventScroll:true})
    }
    if(page?.title)add('',page.title)
    for(const section of page?.sections||[])add(section.label,section.label,section.items)
    list.scrollTop=y
    menu.replaceChildren(...controls.map(c=>node('li','',c.label)))
    render()
  }
  function clearLive(advancing=false){
    clearTimeout(timeout)
    nextId=live=null
    sent=''
    if(!advancing){
      navigation=null
      review.cancel()
    }
  }
  function resetScope(){
    confirm.hidden=true
    mode.value=approval
    clearLive()
    release()
    review.forget()
    continuation=false
    if(enabled&&flowSupport)send({type:'onespace:context',id:requestId(),context:null})
    capture()
    publish()
    render()
  }
  function stop(message=''){
    const wasEnabled=enabled
    enabled=requested=suggested=paused=false
    clearLive()
    release()
    review.forget()
    continuation=screenOnly=false
    confirm.hidden=true
    approval=mode.value='always'
    if(flowSupport)detail.hidden=true
    if(wasEnabled)send({type:'onespace:context',id:requestId(),context:null})
    notify(message)
    monitor()
    render()
  }
  function pause(){
    if(!follows())return stop()
    if(paused)return
    clearLive()
    release()
    requested=false
    paused=true
    suggested=false
    notify('')
    if(!send({type:'onespace:context',id:requestId(),context:null,suspended:true}))return stop(t('Geen verbinding met Bee Flow. Open het paneel opnieuw.'))
    render()
  }
  function publish(advancing=false){
    if(!enabled||revalidating)return
    if(!supported)return stop()
    const context=selected()
    if(!context||switching()||document.hidden)return pause()
    const active=interactive()
    const key=JSON.stringify([context,active?approval:null,active?controlLabels(controls):null,active&&screenOnly,active&&flowSupport])
    if(!advancing&&key===sent&&(!active||sameActions(live.controls,controls)))return
    clearLive(advancing)
    paused=false
    if(active){
      const pageId=requestId()
      live={pageId,app:page.app,label:page.label,title:page.title,controls,approval,screenOnly,flow:flowSupport}
      Object.assign(context,{pageId,controls:controlLabels(controls),approval})
      if(screenOnly)context.screenOnly=true
      if(flowSupport)context.flow=true
    }
    nextId=requestId()
    sent=key
    if(!send({type:'onespace:context',id:nextId,context}))return stop(t('Geen verbinding met Bee Flow. Open het paneel opnieuw.'))
    timeout=setTimeout(()=>stop(t('Bee Flow heeft de pagina niet bevestigd.')),4500)
  }
  // Only an authenticated rail shortcut can start this hand-off. Keep the
  // previous receipt pending while the requested pane loads. A user switch,
  // changed permissions or any other route must invalidate it immediately.
  function navigate(target,signal){
    if(!follows()||!interactive()||!flowSupport||navigation||signal.aborted||!owner?.openApp)return false
    const pending=navigation={target,signal}
    detach()
    release()
    const hidden=()=>{if(document.hidden&&navigation===pending)pause()}
    document.addEventListener('visibilitychange',hidden)
    const clear=()=>{
      document.removeEventListener('visibilitychange',hidden)
      if(navigation===pending)navigation=null
    }
    pending.clear=clear
    signal.addEventListener('abort',clear,{once:true})
    try{
      pending.route=owner.openApp(target,signal)
      if(pending.route&&navigation===pending)return true
    }catch{}
    clear()
    monitor()
    return false
  }
  async function afterNavigation(previous,signal,target){
    const pending=navigation
    if(!pending||pending.signal!==signal||pending.target!==target)return
    let before,completed=false
    const valid=()=>navigation===pending&&pending.route.valid()&&!signal.aborted&&follows()&&
      live===previous&&!paused&&!document.hidden&&!frozen()&&interactive()&&flowSupport&&
      approval===previous.approval&&screenOnly===previous.screenOnly
    try{
      for(let i=0;i<100&&valid();i++){
        await new Promise(resolve=>setTimeout(resolve,130))
        if(!valid())return
        if(!pending.route.ready()||switching()){before=null;continue}
        const now=view()
        if(!now){before=null;continue}
        if(now.app!==target||pending.doc&&now.doc!==pending.doc)return
        const prefs=choices.get(target)
        if(prefs&&(!prefs.title||prefs.excluded.size))return
        const data=currentPage(now,nativePage)
        if(!data||data.app!==target){before=null;continue}
        const buttons=pageControls(now,data)
        const key=JSON.stringify([now.key,data])
        if(!before||before.key!==key||before.doc!==now.doc||!sameActions(before.buttons,buttons)){
          before={key,doc:now.doc,buttons,since:performance.now()}
          continue
        }
        // Avoid acknowledging the skeleton before async app data arrives.
        if(performance.now()-before.since<380)continue
        if(!valid()||!pending.route.ready())return
        owner=now
        page=data
        controls=buttons
        detail.hidden=true
        publish(true)
        completed=!!live&&live!==previous&&live.app===target
        monitor()
        render()
        if(completed)return live.pageId
        return
      }
    }finally{
      pending.clear()
      if(!completed&&enabled&&!signal.aborted)setTimeout(()=>{if(live===previous)enter()},0)
    }
  }
  // A tool may continue the original question only after the actual displayed
  // page has settled. Mint fresh identifiers even when the caption is unchanged.
  // Ordinary controls stay in their own app. Never advance to a different chat.
  async function afterStep(previous,signal,destination){
    if(destination)return afterNavigation(previous,signal,destination)
    const began=performance.now()
    const valid=()=>!signal.aborted&&enabled&&live===previous&&!paused&&!document.hidden&&
      !switching()&&!frozen()&&interactive()&&flowSupport&&approval===previous.approval&&screenOnly===previous.screenOnly
    let before
    for(let i=0;i<18&&valid();i++){
      await new Promise(resolve=>setTimeout(resolve,i<3?85:135))
      if(!valid())return
      const current=view()
      if(!sameApp(current))return
      // Teams may briefly show the empty result between two async renders.
      // A receipt for that screen would expire while the next step is in flight.
      if(current.app==='circles'&&(current.doc.querySelector('.team-wizard__loading')||
        performance.now()-began<650&&current.doc.querySelector('.team-wizard__step .empty-content'))){
        before=null
        continue
      }
      const data=currentPage(current,nativePage)
      if(!data){before=null;continue}
      const buttons=pageControls(current,data)
      const key=JSON.stringify([current.key,data])
      if(before&&before.key===key&&sameActions(buttons,before.buttons)&&valid()){
        owner=current
        page=data
        controls=buttons
        publish(true)
        if(!detail.hidden)draw()
        else render()
        return live?.pageId
      }
      before={key,buttons}
    }
  }
  function detach(){
    clearTimeout(timer)
    timer=null
    watcher?.disconnect()
    stopListeners?.()
    watcher=stopListeners=null
  }
  function capture(){
    if(review.running)return
    if(switching()||document.hidden){if(enabled)pause();return}
    const now=view()
    if(!matches(now)){
      if(owner||now)enter()
      return
    }
    if(!frozen())editorAccess(now)
    let data
    try{data=frozen()?page:currentPage(now,nativePage)}catch{data=null}
    if(enabled&&(!data||data.title!==page?.title)&&!follows()){
      stop(t('De pagina is veranderd. Kies opnieuw wat je wilt delen.'))
    }
    if(enabled&&page&&data&&!follows()){
      for(const group of data.sections){
        if(!file&&fragments.area.hidden&&!page.sections.some(previous=>previous.label===group.label))preferences().excluded.add(group.label)
      }
    }
    const changed=JSON.stringify(data)!==JSON.stringify(page)
    if(changed)page=data
    let buttons=[]
    if(page&&interactive()&&!frozen()){
      try{buttons=pageControls(now,page)}catch{buttons=[]}
    }
    const different=!sameActions(buttons,controls)
    if(different)controls=buttons
    if(changed||different)publish()
    else if(paused&&selected())publish()
    if(!detail.hidden&&(changed||different))draw()
    else if(changed||different||enabled)render()
  }
  function schedule(){
    // Throttle, don't debounce. Animated list views must not starve an update.
    if(timer||!enabled&&detail.hidden&&!watchFile())return
    timer=setTimeout(()=>{
      timer=null
      if(!enabled&&detail.hidden){onView?.();return}
      capture()
    },130)
  }
  const watchFile=()=>!!owner&&!!onView&&['files','office','eurooffice','richdocuments'].includes(owner.app)
  function monitor(){
    detach()
    if(!owner||(!enabled&&detail.hidden&&!watchFile()))return
    const doc=owner.doc
    const win=doc.defaultView
    if(!win)return
    // The local Office wrapper adds its own frame after Files has finished
    // rendering. Its load and mutations are invisible to the Files observer.
    // Recheck only during that hand-off and never inspect the inner document.
    const officeHost=screenSupport&&['files','office','eurooffice'].includes(owner.app)
    let loading=null,until=0,retry
    const waitForOffice=()=>{
      if(!officeHost||document.hidden||retry)return
      const wrapper=doc.querySelector('iframe#euroofficeFrame')
      if(wrapper!==loading){
        loading=wrapper
        until=performance.now()+30000
      }
      if(!loading||performance.now()>=until||officeSurface(view()))return
      retry=setTimeout(()=>{
        retry=null
        schedule()
        waitForOffice()
      },450)
    }
    const frameLoaded=event=>{
      if(!event.target.matches?.('iframe#euroofficeFrame'))return
      loading=null
      schedule()
      waitForOffice()
    }
    const route=()=>{
      const current=surface()
      if(review.running&&sameApp(current))return
      if(!matches(current))enter()
      else{schedule();waitForOffice()}
    }
    const leave=()=>{if(doc===document)close();else suspend()}
    const visibility=()=>{if(document.hidden){if(enabled)pause()}else route()}
    const change=event=>{
      if(area.contains(event.target)||event.target?.closest?.('#wp-bee-panel'))return
      schedule()
    }
    // FullCalendar lays out the weekday columns separately after a viewport
    // change. Their final width can change without another DOM or resize event.
    const gridSize=owner.app==='calendar'&&win.ResizeObserver?new win.ResizeObserver(schedule):null
    let gridHeader
    const watchGrid=()=>{
      if(!gridSize||gridHeader?.isConnected)return
      gridSize.disconnect()
      gridHeader=doc.querySelector('.app-calendar .fc-col-header')
      if(gridHeader)gridSize.observe(gridHeader)
    }
    const root=doc.querySelector('#viewer,#content,#content-vue,#wp-workspace,main')
    if(root){
      const options={childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:[
        'aria-current','aria-pressed','aria-disabled','aria-hidden','aria-expanded','aria-checked','aria-selected',
        'aria-modal','disabled','hidden','open','inert','checked','selected','size','readonly',
      ]}
      const watchDialogs=()=>{
        for(const dialog of doc.querySelectorAll('dialog,[role=dialog],[role=alertdialog],[aria-modal=true]')){
          if(!root.contains(dialog)&&!area.contains(dialog))watcher.observe(dialog,options)
        }
      }
      watcher=new MutationObserver(records=>{
        if(records.some(record=>record.target===doc.body))watchDialogs()
        watchGrid()
        route()
      })
      watcher.observe(doc.body,{childList:true})
      watcher.observe(root,options)
      watchDialogs()
      watchGrid()
    }
    doc.addEventListener('scroll',change,{capture:true,passive:true})
    doc.addEventListener('input',change,true)
    doc.addEventListener('change',change,true)
    doc.addEventListener('transitionend',change,true)
    doc.addEventListener('animationend',change,true)
    if(officeHost){
      doc.addEventListener('load',frameLoaded,true)
      waitForOffice()
    }
    document.addEventListener('visibilitychange',visibility)
    win.addEventListener('resize',schedule)
    win.addEventListener('hashchange',route)
    win.addEventListener('popstate',route)
    win.addEventListener('pagehide',leave)
    stopListeners=()=>{
      gridSize?.disconnect()
      clearTimeout(retry)
      doc.removeEventListener('load',frameLoaded,true)
      doc.removeEventListener('scroll',change,true)
      doc.removeEventListener('input',change,true)
      doc.removeEventListener('change',change,true)
      doc.removeEventListener('transitionend',change,true)
      doc.removeEventListener('animationend',change,true)
      document.removeEventListener('visibilitychange',visibility)
      win.removeEventListener('resize',schedule)
      win.removeEventListener('hashchange',route)
      win.removeEventListener('popstate',route)
      win.removeEventListener('pagehide',leave)
    }
  }
  function resetView(){
    detach()
    release()
    confirm.hidden=true
    mode.value=approval
    continuation=false
    detail.hidden=true
    page=owner=null
    controls=[]
    list.replaceChildren()
    menu.replaceChildren()
    scope.open=advanced.open=available.open=false
    name.textContent=''
  }
  function resetPermissions(){
    choices.clear()
    review.forget()
    screenOnly=false
    approval=mode.value='always'
    followApps=follow.checked=true
  }
  function close(){
    detail.hidden=true
    stop()
    resetView()
    resetPermissions()
    area.hidden=true
    heading()
  }
  function suspend(target){
    if(navigation&&navigation.target===target)return
    if(!follows())return close()
    pause()
    resetView()
    render()
  }
  function resume(doc){
    // A cold pane can appear before its final load event. A second enter()
    // would revoke the very action waiting for that pane. Only coalesce
    // events for this document. A reload has a different Document object.
    if(doc&&navigation?.doc===doc&&navigation.route?.valid())return
    if(doc&&owner?.doc===doc&&!paused&&matches(surface()))return schedule()
    enter()
  }
  function enter(snapshot=false,target){
    if(navigation&&navigation.target===target){
      navigation.doc=surface()?.doc
      return
    }
    if(review.running&&sameApp(surface()))return
    suspend()
    owner=view()
    if(owner&&snapshot&&!switching()&&!frozen()){
      try{page=currentPage(owner,nativePage)}catch{page=null}
    }
    render()
    if(owner&&(enabled||watchFile())){monitor();schedule()}
  }
  function detailView(){
    if(!matches(surface())&&!paused)enter()
    if(!owner&&!paused)return
    // A canceled Smart Picker request belongs to the previous selection.
    if(state.textContent===t('Selectie geannuleerd.'))notify('')
    confirm.hidden=true
    mode.value=approval
    scope.open=advanced.open=available.open=false
    detail.hidden=!detail.hidden
    if(!detail.hidden){
      detail.scrollTop=0
      capture()
      draw()
    }
    render()
    monitor()
    if(enabled&&detail.hidden)schedule()
  }
  function changeMode(e,key){
    if(key)mode.value=key
    if(!e.isTrusted||!tools||detail.hidden||partial()||
      !(flowSupport?['always','read','all']:['always','safe','read']).includes(mode.value)){mode.value=approval;return}
    if(mode.value==='all'&&approval!=='all'){
      confirm.hidden=false
      render()
      return
    }
    approval=mode.value
    resetScope()
    focusMode()
  }
  mode.addEventListener('change',e=>{if(!flowSupport)changeMode(e)})
  const focusMode=()=>flowSupport?options.focus(approval):mode.focus({preventScroll:true})
  allowAll.addEventListener('click',e=>{
    if(!e.isTrusted||!flowSupport||detail.hidden||confirm.hidden||partial()||mode.value!=='all'||!matches(surface()))return
    const r=allowAll.getBoundingClientRect()
    if(!r.width||!allowAll.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)))return
    if(!enabled&&!canStart())return
    approval='all'
    resetScope()
    if(enabled)focusMode()
    else activate()
  })
  cancelAll.addEventListener('click',e=>{
    if(!e.isTrusted)return
    confirm.hidden=true
    mode.value=approval
    render()
    focusMode()
  })
  for(const item of [normal,screen])item.addEventListener('click',e=>{
    if(!e.isTrusted||!screenSupport||detail.hidden||!interactive()||source.hidden||screenOnly===(item===screen))return
    screenOnly=item===screen
    // Consent doesn't extend to a different app or screen scope.
    if(approval==='all')approval='always'
    resetScope()
  })
  follow.addEventListener('change',e=>{
    if(!e.isTrusted||!tools||detail.hidden){follow.checked=followApps;return}
    followApps=follow.checked
    if((paused||navigation)&&!followApps)stop()
    else capture()
  })
  function back(e){
    if(e.key!=='Escape'||detail.hidden||!flowSupport)return
    e.preventDefault()
    e.stopPropagation()
    if(!confirm.hidden){
      confirm.hidden=true
      mode.value=approval
      render()
      focusMode()
    }else if(scope.open||advanced.open||available.open){
      const group=[scope,advanced,available].find(group=>group.open)
      group.open=false
      group.querySelector('summary').focus()
    }else{
      detailView()
      const trigger=enabled?toggle:action
      trigger.focus({preventScroll:true})
    }
  }
  area.addEventListener('keydown',back)
  slot?.addEventListener('keydown',back)
  // A click in the editor or chat frame should dismiss only the settings.
  // Never dismiss a pending approval or infer permission from a focus change.
  function dismissSettings(target){
    if(flowSupport&&!detail.hidden&&!slot?.contains(target)&&!area.contains(target))detailView()
  }
  document.addEventListener('pointerdown',event=>{
    if(event.isTrusted)dismissSettings(event.target)
  },true)
  window.addEventListener('blur',()=>{
    if(!detail.hidden)requestAnimationFrame(()=>{
      if(document.activeElement?.tagName==='IFRAME')dismissSettings(document.activeElement)
    })
  })
  function openSettings(event){
    if(!event.isTrusted)return
    detailView()
    if(flowSupport&&!detail.hidden){
      if(tools&&!partial())focusMode()
      else detail.focus({preventScroll:true})
    }
  }
  detail.tabIndex=-1
  toggle.addEventListener('click',openSettings)
  done.addEventListener('click',e=>{if(e.isTrusted&&!detail.hidden){detailView();toggle.focus({preventScroll:true})}})
  action.addEventListener('click',e=>{
    if(!e.isTrusted)return
    if(enabled){stop();action.focus({preventScroll:true})}
    else openSettings(e)
  })
  function canStart(){
    if(enabled||!supported||detail.hidden||!selected()||area.hidden)return false
    if(!matches(surface())){enter();return false}
    const previous=page
    const previousControls=controls
    capture()
    return page===previous&&sameActions(previousControls,controls)&&!!selected()&&!detail.hidden
  }
  function activate(){
    enabled=requested=true
    editorAccess(view())
    if(file)controls=pageControls(view(),page)
    notify('')
    publish()
    render()
  }
  attach.addEventListener('click',e=>{
    if(e.isTrusted&&confirm.hidden&&canStart())activate()
  })
  suggest.addEventListener('click',e=>{
    if(!e.isTrusted||!enabled||suggest.hidden||!matches(surface()))return
    suggested=true
    suggest.hidden=true
    asDraft(continuation?t('Controleer het resultaat van de vorige stap en ga verder met mijn opdracht vanaf dit scherm.'):pageSuggestion(owner.app,interactive(),page?.title))
  })
  draft.addEventListener('click',()=>{
    if(!selected()||!matches(surface()))return enter()
    const data=selected()
    if(enabled)stop()
    detail.hidden=true
    render()
    monitor()
    asDraft(pageText(data))
  })
  return {
    area,enter,close,suspend,resume,
    get sharing(){return enabled},
    get canRecord(){return !requested&&!review.waiting&&!review.running&&confirm.hidden&&detail.hidden},
    get showDocument(){
      // This separate, human-only command ends page sharing before sending
      // the saved file. It is never a capability of the shared screen.
      return !!owner&&confirm.hidden&&!requested&&!switching()&&!paused
    },
    get mayAttach(){return this.showDocument&&!review.running&&!review.waiting},
    beforeCover(){if(owner&&!frozen()&&(enabled||!detail.hidden))capture()},
    refresh(){if(owner&&(enabled||!detail.hidden))capture()},
    revalidate(waiting){
      revalidating=waiting
      clearLive()
      review.forget()
      if(!waiting&&enabled){
        capture()
        if(!sent)publish()
      }
    },
    capabilities(values){
      if(!values?.length)revalidating=false
      const before=[tools,screenSupport,flowSupport].join()
      supported=Array.isArray(values)&&values.includes('page-context-v1')
      tools=supported&&values.includes('page-tools-v1')
      screenSupport=tools&&values.includes('page-screen-v1')
      documentSupport=tools&&values.includes('document-v1')
      flowSupport=screenSupport&&values.includes('page-flow-v1')
      compactChat=flowSupport&&values.includes('compact-ui-v1')
      if(before!==[tools,screenSupport,flowSupport].join()||!supported){
        if(enabled)stop()
        resetPermissions()
        confirm.hidden=true
        modes()
        arrange()
      }
      if(!detail.hidden)capture()
      if(watchFile())monitor()
      render()
    },
    receive(data){
      if(data.type==='bee-flow:page-action'||data.type==='bee-flow:page-cancel'){
        if(!tools)return
        review.receive(data)
        if(review.waiting&&!detail.hidden){detail.hidden=true;monitor()}
        render()
        return
      }
      if(data.type==='bee-flow:context-remove'){
        // Clear queued scroll updates too, even during an app transition.
        const wasEnabled=enabled
        stop()
        if(!wasEnabled)send({type:'onespace:context',id:requestId(),context:null})
        resetPermissions()
        if(!detail.hidden)draw()
        return
      }
      if(data.type!=='bee-flow:context-result'||data.id!==nextId||!nextId)return
      nextId=null
      clearTimeout(timeout)
      if(data.status!=='accepted')return stop(t('Deze pagina kon niet worden gedeeld.'))
      if(requested&&!detail.hidden){
        detail.hidden=true
        monitor();schedule()
        render()
        toggle.focus({preventScroll:true})
      }
      requested=false
      render()
    },
  }
}
