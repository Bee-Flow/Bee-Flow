// SPDX-License-Identifier: AGPL-3.0-or-later
// Only the four visible date/time inputs of Calendar's new-event popover.
// Never touch the calendar selector, all-day setting, attendees or save button.
const clockPattern=/^\d{4}-\d{2}-\d{2} [0-2]\d:[0-5]\d$/
const months={
  nl:'jan. feb. mrt. apr. mei jun. jul. aug. sep. okt. nov. dec.'.split(' '),
  en:'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' '),
}
const labels={
  nl:['Startdatum','Aanvangstijd','Eind datum','Eind tijd'],
  en:['Start date','Start time','End date','End time'],
}
const pad=n=>String(n).padStart(2,'0')
const pending=new WeakSet()
const blocked=[
  '[hidden]','[inert]','[aria-hidden=true]','[aria-disabled=true]','[aria-readonly=true]','[aria-busy=true]',
  '[data-sensitive]','[data-secret]','[data-private]','[data-no-share]','[data-lpignore]','[contenteditable]',
  'form','[role=form]','[form]','[href]','[formaction]','[onclick]','[onchange]','[oninput]','[onkeydown]',
  '[readonly]',':disabled','[aria-invalid=true]','[list]','[data-action]','[data-command]',
].join(',')

function visible(el){
  if(!el?.isConnected||el.closest(blocked)||el.scrollWidth>el.clientWidth+1)return false
  const doc=el.ownerDocument,win=doc.defaultView,box=el.getBoundingClientRect()
  if(box.width<8||box.height<8||box.left<0||box.top<0||box.right>win.innerWidth||box.bottom>win.innerHeight)return false
  for(let n=el;n;n=n.parentElement){
    const style=win.getComputedStyle(n)
    if(style.visibility!=='visible'||style.display==='none'||style.clip!=='auto'||style.clipPath!=='none'||
      style.contentVisibility==='hidden'||Number(style.opacity)<.15)return false
  }
  const x=box.x+box.width/2,y=box.y+box.height/2
  if(!el.contains(doc.elementFromPoint(x,y)))return false
  if(win===win.top)return true
  const frame=win.frameElement
  if(!frame?.matches('#wp-stage > iframe.wp-app-pane.wp-shown[data-wp-pane]')||frame.closest(blocked))return false
  const rect=frame.getBoundingClientRect()
  return frame.ownerDocument.elementFromPoint(rect.x+frame.clientLeft+x,rect.y+frame.clientTop+y)===frame
}

function controls(root){
  if(!root?.isConnected||!root.matches('div.event-popover[role=dialog][aria-modal=true]'))return null
  const doc=root.ownerDocument
  if(doc.hidden||document.hidden||doc.location.origin!==location.origin||document.body.matches('.wp-assistant-cover,.wp-switching')||
    !/\/apps\/calendar\/[\w-]+\/[\w:-]+\/new\/popover\/[01]\/\d+\/\d+\/?$/.test(doc.location.pathname)||
    !doc.querySelector('#content-vue.app-calendar')||root.querySelector('form,.dp__menu,input[type=password],[contenteditable]'))return null
  for(const other of doc.querySelectorAll('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]')){
    if(other!==root&&other.getClientRects().length&&doc.defaultView.getComputedStyle(other).visibility!=='hidden')return null
  }
  const content=root.querySelector(':scope > .event-popover__inner.edit-simple > .event-popover__content')
  const check=content?.querySelectorAll(':is(.event-popover__date-options,.event-popover__all-day) input[type=checkbox]')
  const rows=content?.querySelectorAll('.property-title-time-picker .property-title-time-picker__time-pickers__inner')
  if(check?.length!==1||check[0].checked||check[0].indeterminate||rows?.length!==1)return null
  const row=rows[0],fields=[...row.querySelectorAll('input')]
  const zones=row.querySelectorAll(':scope > button.button-vue')
  const lang=fields[0]?.getAttribute('aria-label')==='Startdatum'?'nl':'en'
  if(fields.length!==4||zones.length!==1||!visible(zones[0]))return null
  const zone=zones[0].innerText.trim(),hint=zones[0].getAttribute('aria-label')
  if(!/^(?:UTC|GMT|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){1,2})$/.test(zone)||
    // Calendar 6.6 uses the visible zone as the accessible name. In 6.7
    // the translated aria-label must also confirm the displayed zone.
    !(hint===null&&zones[0].matches('button.button-vue--tertiary[type=button]')||
      ['Tijdzone wijzigen (huidig: '+zone+')','Change timezone (current: '+zone+')','Change time zone (current: '+zone+')'].includes(hint)))return null
  for(const [i,el] of fields.entries()){
    const side=i<2?'from':'to'
    if(!el.matches('.property-title-time-picker__time-pickers-'+side+'-inner .date-time-picker .dp__input_wrap > input.dp__input[data-test-id=dp-input]')||
      el.type!=='text'||el.form||el.autocomplete!=='off'||el.getAttribute('aria-label')!==labels[lang][i]||!visible(el))return null
  }
  return {row,fields,zone,lang,check:check[0],button:zones[0]}
}

// Use the date order and 12/24-hour convention of the actual controls.
// Calendar can use an English locale with either US or British order.
function dateText(date,style){
  const [year,month,day]=date.split('-')
  const name=months[style.lang][Number(month)-1]
  return style.us?name+' '+Number(day)+', '+year:Number(day)+' '+name+' '+year
}
function timeText(time,style){
  if(!style.twelve)return time
  const hour=Number(time.slice(0,2))
  return (hour%12||12)+time.slice(2)+(hour<12?' AM':' PM')
}
function dateTime(date,time,style){
  const match=style.us?/^([A-Z][a-z]+) (\d{1,2}), (\d{4})$/.exec(date):/^(\d{1,2}) ([A-Za-z]+\.?) (\d{4})$/.exec(date)
  const clock=/^(\d{1,2}):(\d{2})(?: (AM|PM))?$/.exec(time)
  if(!match||!clock)return null
  const month=months[style.lang].indexOf(match[style.us?1:2])+1
  const day=Number(match[style.us?2:1])
  const hour=Number(clock[1])
  const iso=match[3]+'-'+pad(month)+'-'+pad(day)
  const hm=pad(clock[3]?hour%12+(clock[3]==='PM'?12:0):hour)+':'+clock[2]
  return month&&dateText(iso,style)===date&&timeText(hm,style)===time?iso+' '+hm:null
}

// Resolve wall time in the displayed zone, not the browser's default zone.
// Missing spring times and ambiguous autumn times must never be guessed.
function zoneClock(zone){
  const formatter=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',
    day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  function local(ms){
    const f=Object.fromEntries(formatter.formatToParts(ms).map(p=>[p.type,p.value]))
    return f.year+'-'+f.month+'-'+f.day+' '+f.hour+':'+f.minute
  }
  const utc=text=>Date.parse(text.replace(' ','T')+':00Z')
  function instant(text){
    if(!text||!clockPattern.test(text))return null
    const wall=utc(text)
    if(!Number.isFinite(wall)||new Date(wall).toISOString().slice(0,16).replace('T',' ')!==text)return null
    const day=86400000
    const offsets=new Set([wall-day,wall+day].map(ms=>utc(local(ms))-ms))
    const candidates=[...offsets].map(offset=>wall-offset).filter(ms=>Number.isFinite(ms)&&local(ms)===text)
    return candidates.length===1?candidates[0]:null
  }
  return {local,instant}
}

function interval(start,end,clock){
  if(!start||!end||start>=end)return null
  const a=clock.instant(start),b=clock.instant(end)
  return a!==null&&b!==null&&b>a?{start,end,duration:b-a}:null
}

function read(state,clock){
  const {fields,lang}=state
  if(fields.some(el=>el.matches(':focus')||el.value!==el.getAttribute('value')))return null
  const [a,b,c,d]=fields.map(el=>el.value)
  const style={lang,us:lang==='en'&&a.includes(','),twelve:lang==='en'&&/ [AP]M$/.test(b)}
  const result=interval(dateTime(a,b,style),dateTime(c,d,style),clock)
  return result&&{...result,style}
}

export function calendarTimes(root){
  try{
    const state=controls(root)
    const result=state&&read(state,zoneClock(state.zone))
    return result?{start:result.start,end:result.end,zone:state.zone}:null
  }catch{return null}
}

// Calendar moves the end by the current duration whenever the start changes.
// Plan and validate every intermediate interval before touching an input.
function plan(initial,target,clock,written=new Set()){
  for(const order of [[0,1],[1,0]])for(const finish of [[2,3],[3,2]]){
    const steps=[]
    let current=initial
    for(const index of [...order,...finish]){
      const side=index<2?'start':'end',time=index%2
      const before=current[side].split(' '),wanted=target[side].split(' ')[time]
      // New events may retain the seconds from the instant the dialog
      // opened. HH:mm hides them. Commit both time pickers even when the
      // requested minute matches, without touching either input twice.
      if(before[time]===wanted&&(!time||written.has(index)))continue
      before[time]=wanted
      const edited=before.join(' '),ms=clock.instant(edited)
      if(ms===null){current=null;break}
      const next=index<2?interval(edited,clock.local(ms+current.duration),clock):interval(current.start,edited,clock)
      if(!next){current=null;break}
      const text=time?timeText(wanted,initial.style):dateText(wanted,initial.style)
      steps.push({index,text,before:current,after:next})
      current=next
    }
    if(current?.start===target.start&&current.end===target.end)return steps
  }
  return null
}

export async function setCalendarTimes(root,value,signal,valid){
  if(!root||typeof valid!=='function'||signal?.aborted!==false||pending.has(root)||typeof value!=='string'||
    !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} - \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value))return false
  const doc=root.ownerDocument,win=doc?.defaultView
  if(!win)return false
  const path=doc.location.href,watch=new AbortController()
  let interrupted=false
  pending.add(root)
  try{
    const state=controls(root)
    if(!state||!valid())return false
    const clock=zoneClock(state.zone),initial=read(state,clock)
    const [start,end]=value.split(' - ')
    const target=interval(start,end,clock)
    let steps=initial&&target&&plan(initial,target,clock)
    if(!steps)return false
    const ongoing=()=>{
      if(interrupted||signal.aborted||doc.location.href!==path||!valid())return false
      const now=controls(root)
      return now?.row===state.row&&now.check===state.check&&now.button===state.button&&now.zone===state.zone&&
        now.fields.every((el,i)=>el===state.fields[i])
    }
    const matches=expected=>{
      if(!ongoing())return false
      const now=read(state,clock)
      return now?.start===expected.start&&now.end===expected.end
    }
    for(const page of new Set([doc,document]))for(const event of ['pointerdown','keydown','input','change','paste']){
      page.addEventListener(event,e=>{if(e.isTrusted)interrupted=true},{capture:true,signal:watch.signal})
    }
    const setter=Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype,'value').set
    const written=new Set()
    while(steps.length){
      const {index,text,before,after}=steps.shift()
      if(written.has(index)||!matches(before))return false
      written.add(index)
      const el=state.fields[index],prior=state.fields.map(input=>input.value)
      el.focus({preventScroll:true})
      if(doc.activeElement!==el||!ongoing()||state.fields.some((input,i)=>input.value!==prior[i]))return false
      setter.call(el,text)
      el.dispatchEvent(new win.Event('input',{bubbles:true}))
      if(!ongoing()||doc.activeElement!==el||el.value!==text||el.form)return false
      // Only this standalone picker's own keydown handler can accept its
      // parsed date. No native default action, bubbling key or submit.
      const event=new win.KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:false,cancelable:true})
      event.preventDefault()
      el.dispatchEvent(event)
      if(interrupted||signal.aborted||doc.activeElement!==el)return false
      el.blur()
      // Verify Calendar's rendered value attributes, the actual input text,
      // and the independent end-time adjustment after the widget settles.
      await new Promise(resolve=>setTimeout(resolve,35))
      const now=ongoing()&&read(state,clock)
      if(!now||now.start!==after.start)return false
      if(now.end!==after.end){
        // Calendar sometimes rounds the automatically shifted end by a
        // minute. Re-plan only the remaining, as-yet untouched fields. An
        // explicitly entered end and the final two values must match exactly.
        if(index>=2||Math.abs(now.duration-after.duration)!==60000)return false
        steps=plan(now,target,clock,written)
        if(!steps)return false
      }
    }
    await new Promise(resolve=>setTimeout(resolve,45))
    return matches(target)
  }catch{return false}
  finally{watch.abort();pending.delete(root)}
}
