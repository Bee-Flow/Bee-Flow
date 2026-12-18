// SPDX-License-Identifier: AGPL-3.0-or-later
// Standalone DOM test for Calendar's date/time controls, no build, no network.
import {strict as assert} from 'node:assert'
import {readFileSync,existsSync} from 'node:fs'
import {chromium,firefox,webkit} from 'playwright'
const shell=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const kind=process.env.BROWSER||'chromium'
const executablePath=kind==='webkit'?process.env.WEBKIT_PATH:kind==='chromium'?(process.env.CHROMIUM_PATH||(existsSync(shell)?shell:undefined)):undefined
const browser=await ({chromium,firefox,webkit})[kind].launch({executablePath})
const path='/cloud/index.php/apps/calendar/dayGridMonth/now/new/popover/0/100/260'
const url='https://calendar.invalid'+path
try{
  const page=await browser.newPage({serviceWorkers:'block',timezoneId:'Europe/Amsterdam',viewport:{width:1250,height:840}})
  const errors=[],network=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>{
    const target=route.request().url()
    if(target===url)return route.fulfill({contentType:'text/html',body:'<!doctype html><style>body,input,button{font:16px sans-serif}button,input{width:205px;height:40px}</style><body></body>'})
    if(target==='https://calendar.invalid/bee-calendar-time.js')return route.fulfill({contentType:'text/javascript',body:readFileSync(new URL('../src/assistant/bee-calendar-time.js',import.meta.url))})
    network.push(target)
    return route.abort()
  })
  await page.goto(url)
  await page.evaluate(async()=>{
    const {calendarTimes,setCalendarTimes}=await import('/bee-calendar-time.js')
    const summary=window.summary={propagated:0,submitted:0,clicked:0}
    document.addEventListener('keydown',()=>summary.propagated++)
    document.addEventListener('click',()=>summary.clicked++)
    document.addEventListener('submit',e=>{summary.submitted++;e.preventDefault()})
    const path=location.pathname
    window.run=async(locale,scenario)=>{
      if(location.pathname!==path)history.replaceState(null,'',path)
      const us=locale==='en-US',nl=locale==='nl-NL'
      const zone=us?'America/New_York':'Europe/Amsterdam'
      const legend=nl?'Tijdzone wijzigen (huidig: '+zone+')':'Change time zone (current: '+zone+')'
      const day0=us?'Dec 15, 2026':nl?'15 dec. 2026':'15 Dec 2026'
      const day1=us?'Jan 3, 2027':nl?'3 jan. 2027':'3 Jan 2027'
      const names=nl?['Startdatum','Aanvangstijd','Eind datum','Eind tijd']:['Start date','Start time','End date','End time']
      const values=[day0,us?'9:00 AM':'09:00',day0,us?'10:00 AM':'10:00']
      const fields=i=>'<div class="date-time-picker"><div class="dp__input_wrap"><input class="dp__input" data-test-id="dp-input" autocomplete="off" aria-label="'+names[i]+'" value="'+values[i]+'"></div></div>'
      const sides=(name,i)=>'<div class="property-title-time-picker__time-pickers-'+name+'-inner">'+fields(i)+fields(i+1)+'</div>'
      document.body.innerHTML='<div id="content-vue" class="app-calendar"></div><div class="event-popover" role="dialog" aria-modal="true">'+
        '<div class="event-popover__inner edit-simple"><div class="event-popover__content">'+
        '<div class="property-title-time-picker"><div class="property-title-time-picker__time-pickers__inner">'+
        sides('from',0)+sides('to',2)+'<button type="button" class="button-vue" aria-label="'+legend+'">'+zone+'</button></div></div>'+
        '<div class="event-popover__date-options"><input type="checkbox"></div></div><button>Save</button></div></div>'
      const root=document.querySelector('[role=dialog]')
      const inputs=[...root.querySelectorAll('input.dp__input')]
      const controller=new AbortController()
      let enters=0,unexpected=0
      const wanted=scenario==='same'?values:[day1,us?'1:10 PM':'13:10',day1,us?'2:35 PM':'14:35']
      const display=(i,text)=>{inputs[i].value=text;inputs[i].setAttribute('value',text)}
      for(const [i,input] of inputs.entries()){
        input.addEventListener('keydown',e=>{
          enters++
          if(e.key!=='Enter'||e.bubbles||!e.defaultPrevented||document.activeElement!==input||input.value!==wanted[i])unexpected++
          if(scenario==='unresponsive')return
          queueMicrotask(()=>{
            display(i,input.value)
            if(i===0)display(2,day1)
            if(i===1&&scenario!=='same')display(3,us?'2:10 PM':'14:10')
            if(i===0&&scenario==='round')display(3,us?'9:59 AM':'09:59')
            if(i===0&&scenario==='wrong')display(3,us?'9:14 AM':'09:14')
            if(i===0&&scenario==='abort')controller.abort()
            if(i===0&&scenario==='replace')inputs[1].replaceWith(inputs[1].cloneNode(true))
          })
        })
      }
      if(scenario==='hidden')inputs[2].closest('.date-time-picker').hidden=true
      if(scenario==='allday')document.querySelector('[type=checkbox]').checked=true
      if(scenario==='profile')history.replaceState(null,'','/cloud/index.php/apps/calendar/dayGridMonth/now/edit/100')
      if(scenario==='aria')inputs[2].setAttribute('aria-label','Andere opdracht')
      if(scenario==='slot')inputs[1].value='11:11'
      if(scenario==='editing')inputs[2].focus()
      if(scenario==='disabled')inputs[0].disabled=true
      if(scenario==='form')root.insertAdjacentHTML('beforeend','<form></form>')
      if(scenario==='popup')root.insertAdjacentHTML('beforeend','<div class="dp__menu"></div>')
      if(scenario==='overlay')root.insertAdjacentHTML('beforeend','<div style="position:fixed;inset:0"></div>')
      if(scenario==='secret')inputs[1].setAttribute('data-secret','')
      if(scenario==='zone')root.querySelector('button').textContent='UTC'
      if(scenario==='denied')controller.abort()
      if(scenario==='during')inputs[0].addEventListener('focus',()=>controller.abort())
      const before=calendarTimes(root)
      const invalid={
        same:'2026-12-15 09:00 - 2026-12-15 10:00',
        malformed:'2027-01-03T13:10 - 2027-01-03T14:35',
        nonexistent:'2027-02-29 12:00 - 2027-02-29 13:00',
        gap:'2027-03-28 02:15 - 2027-03-28 03:15',
        ambiguous:'2027-10-31 02:30 - 2027-10-31 03:30',
        reverse:'2027-01-03 12:00 - 2027-01-03 11:59',
        equal:'2027-01-03 04:00 - 2027-01-03 04:00',
        invalidTime:'2027-12-19 24:00 - 2027-12-20 01:00',
      }
      const value=invalid[scenario]||'2027-01-03 13:10 - 2027-01-03 14:35'
      const ok=await setCalendarTimes(root,value,controller.signal,()=>scenario!=='invalid')
      const after=calendarTimes(root)
      return {before,ok,after,enters,unexpected,correct:inputs.every((v,i)=>v.value===wanted[i]&&v.getAttribute('value')===wanted[i])}
    }
  })
  const run=(locale,mode)=>page.evaluate(([locale,mode])=>window.run(locale,mode),[locale,mode])
  for(const locale of ['nl-NL','en-GB','en-US']){
    const zone=locale==='en-US'?'America/New_York':'Europe/Amsterdam'
    const same=await run(locale,'same')
    assert.deepEqual([same.ok,same.correct,same.enters,same.unexpected],[true,true,2,0])
    assert.deepEqual(same.after,same.before)
    for(const mode of ['initial','round']){
      const r=await run(locale,mode)
      assert.deepEqual(r.before,{start:'2026-12-15 09:00',end:'2026-12-15 10:00',zone})
      assert.equal(r.ok,true,locale+' '+mode)
      assert.deepEqual(r.after,{start:'2027-01-03 13:10',end:'2027-01-03 14:35',zone})
      assert.equal(r.enters,3)
      assert.equal(r.unexpected,0)
      assert.equal(r.correct,true)
    }
  }
  for(const mode of ['disabled','hidden','profile','allday','editing','aria','slot','secret','form','popup','overlay','zone']){
    const r=await run('en-US',mode)
    assert.equal(r.before,null,mode)
    assert.equal(r.ok,false,mode)
    assert.equal(r.enters,0,mode)
  }
  for(const mode of ['denied','during','invalid','malformed','nonexistent','gap','ambiguous','reverse','equal','invalidTime','abort','replace','wrong','unresponsive']){
    const r=await run('en-GB',mode)
    assert.equal(r.ok,false,mode)
    assert.equal(r.enters,['abort','replace','wrong','unresponsive'].includes(mode)?1:0,mode)
  }
  assert.deepEqual(await page.evaluate(()=>window.summary),{propagated:0,submitted:0,clicked:0})
  assert.deepEqual(network,[])
  assert.deepEqual(errors,[])
  console.log(kind,'NL, en-GB, en-US, 12/24 hours, zone, rounding, 26 veto cases, no submit or network')
}finally{await browser.close()}
