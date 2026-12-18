// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {chromium,firefox,webkit} from 'playwright'
import {createServer} from 'node:net'
import {once} from 'node:events'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {connectPanel,panelFrame} from './fixture/workspace-tools.js'

const engine=process.env.BROWSER||'chromium'
const fallback=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const executablePath=process.env[engine.toUpperCase()+'_PATH']||(engine==='chromium'&&existsSync(fallback)?fallback:undefined)
const layout=process.env.PANEL_LAYOUT||'wide'
assert.ok(['wide','compact','resize'].includes(layout))
const instance=process.argv[2]
assert.match(instance,/^[a-f0-9]{64}$/)
// Docker --network=none. Forward only this disposable server through docker
// exec. Neither published ports nor local Docker address pools are needed.
const relay=createServer(socket=>{
  const child=spawn('docker',['exec','-i','--user','www-data',instance,'php','-r',`
    $web=stream_socket_client("tcp://127.0.0.1:80");
    while (true) {
      $sources = [$web, STDIN];
      $w = $e = null;
      if (!stream_select($sources, $w, $e, 30)) break;
      foreach ($sources as $src) {
        $data = fread($src, 8192);
        if ($data === false || $data === '') exit;
        fwrite($src === STDIN ? $web : STDOUT, $data);
      }
    }`],{stdio:['pipe','pipe','inherit']})
  child.stdin.on('error',()=>socket.destroy())
  socket.on('error',()=>child.stdin.end())
  socket.on('close',()=>child.stdin.end())
  socket.pipe(child.stdin)
  child.stdout.pipe(socket)
})
relay.listen(0,'127.0.0.1')
await once(relay,'listening')
relay.unref()
const origin='http://127.0.0.1:'+relay.address().port
console.log('Nextcloud 35.0.3 · Calendar 6.7.1 · '+origin)
const output=process.env.SCREENSHOTS_DIR
if(output)await mkdir(output,{recursive:true})
const browser=await ({chromium,firefox,webkit})[engine].launch({executablePath,args:engine==='chromium'?[
  '--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
]:[]})
async function check(user,panel){
  const context=await browser.newContext({locale:'nl-NL',timezoneId:'Europe/Amsterdam',
    viewport:{width:1440,height:940},reducedMotion:'reduce',serviceWorkers:'block'})
  const external=[],connector=[],errors=[],scripts=[]
  await context.routeWebSocket('**/*',ws=>ws.close())
  await context.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin!==origin){
      external.push(url.origin)
      return route.abort()
    }
    // A static marker stands in for the menu icon. No request goes to an ExApp.
    if(/\/apps\/app_api\/proxy\/bee_flow\/img\/app(-dark)?\.svg$/.test(url.pathname))
      return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#ecac28"/></svg>'})
    const html=panel&&route.request().isNavigationRequest()&&route.request().method()==='GET'&&panelFrame(url.pathname)
    if(html)return route.fulfill({contentType:'text/html',body:html})
    if(/\/apps\/app_api\/(?:proxy|embedded)\//.test(url.pathname)){
      connector.push(url.pathname)
      return route.abort()
    }
    if(url.pathname.endsWith('/onespace_beeflow/js/assistant.js'))scripts.push(url.pathname)
    return route.continue()
  })
  const page=await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror',error=>errors.push(error.message))
  page.on('response',response=>{
    if(response.status()>=500)errors.push(response.status()+' '+new URL(response.url()).pathname)
  })
  const home=origin+'/index.php/apps/onespace/'
  const shot=async label=>{if(output)await page.screenshot({path:join(output,user+'-'+label+'.png'),animations:'disabled'})}
  const rail=page.locator('#wp-rail')
  const calendar=rail.locator('[data-app=calendar]')
  const grid=page.frameLocator('#wp-stage iframe.wp-shown')
  const booking=page.locator('#wp-bookings')
  async function header(active='calendar'){
    assert.equal(await calendar.count(),1)
    assert.equal(await rail.locator('[data-app=bookings]').count(),0)
    assert.equal(await rail.locator('[aria-current=page]').getAttribute('data-app'),active)
    const trigger=page.locator('#header .wp-bee-trigger')
    if(panel){
      await trigger.waitFor()
      assert.equal(await trigger.getAttribute('aria-expanded'),'false')
      assert.equal(await trigger.getAttribute('aria-label'),'Open Bee Flow')
    }
    assert.equal(await trigger.count(),Number(panel))
    if(panel)assert.ok(await trigger.evaluate(el=>{
      const r=el.getBoundingClientRect()
      return r.left>=0&&r.right<=innerWidth&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
    }),'Global trigger is obscured or offscreen')
    assert.equal(await page.locator('#wp-bee-panel iframe').count(),0)
    assert.equal(await page.evaluate(()=>window.oneSpaceHost.assistantReady),panel)
  }
  async function inAgenda(){
    await grid.locator('.wp-calendar-switch').waitFor()
    await grid.locator('.calendar-wrapper .fc-view').first().waitFor()
    assert.equal(await grid.locator('.wp-calendar-switch').count(),1)
    assert.equal(await grid.locator('.wp-calendar-switch [aria-current=page]').innerText(),'Agenda')
    assert.equal(await grid.locator('.wp-assistant-action,.wp-bee-trigger').count(),0)
    await header()
    assert.equal(new URL(page.url()).hash,'#/calendar')
  }
  async function inLinks(edit=false){
    if(edit)await booking.getByLabel('Naam van de afspraak',{exact:true}).waitFor()
    else await booking.locator('.bk-start .bk-primary:enabled').waitFor()
    assert.equal(await booking.locator('.wp-calendar-switch [aria-current=page]').innerText(),'Afspraaklinks')
    assert.equal(new URL(page.url()).hash,'#/calendar/bookings'+(edit?'/nieuw':''))
    await header()
  }
  async function checkEvent(step){
    const events=[]
    const created=response=>{
      const url=new URL(response.url())
      if(response.request().method()==='PUT'&&url.origin===origin&&url.pathname.endsWith('.ics')){
        events.push(response)
      }
    }
    const tomorrow=await page.evaluate(()=>{
      const now=new Date()
      now.setDate(now.getDate()+1)
      return new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit'}).format(now)
    })
    page.on('response',created)
    try{
      await step('calendar',/Formulier voor een nieuwe afspraak openen/)
      await step('calendar',/Afspraaktitel invullen/,'Testafspraak')
      await step('calendar',/Tijdvak invullen/,tomorrow+' 10:00 - '+tomorrow+' 10:15')
      await step('calendar',/Afspraaklocatie invullen/,'Spreekkamer')
      await step('calendar',/Afspraakomschrijving invullen/,'Proef van de agenda')
      await shot('calendar-draft')
      await step('calendar',/^Nieuwe afspraak opslaan/)
      assert.equal(events.length,1)
      assert.equal(events[0].status(),201)
      // Read back this user's saved test event from the disposable server.
      const saved=await context.request.get(events[0].url(),{maxRedirects:0})
      assert.equal(saved.status(),200)
      const ics=(await saved.text()).replace(/\r?\n /g,'')
      assert.match(ics,/^SUMMARY:Testafspraak$/m)
      assert.match(ics,/^LOCATION:Spreekkamer$/m)
      assert.match(ics,/^DESCRIPTION:Proef van de agenda$/m)
      assert.doesNotMatch(ics,/^ATTENDEE[;:]/m)
      const date=tomorrow.replaceAll('-','')
      assert.ok(ics.includes(':'+date+'T100000')&&ics.includes(':'+date+'T101500'))
      console.log('OK · CalDAV returned a single 15-minute appointment without attendees')
    }finally{
      page.off('response',created)
    }
  }
  async function checkPlanner(){
    const planner=page.locator('#wp-planner')
    await planner.getByRole('button',{name:'Bord maken',exact:true}).first().click()
    const editor=planner.locator('dialog[open]')
    await editor.getByPlaceholder('Bijvoorbeeld Project Atlas').fill('Project Atlas')
    await editor.getByRole('button',{name:'Bord maken',exact:true}).click()
    const create=planner.locator('.pl-lane-add')
    await create.first().waitFor()
    if(!panel){
      assert.equal(await create.evaluateAll(nodes=>nodes.some(node=>!!node.onespaceAction)),false)
      console.log('OK · Planner has no extension command for the excluded user')
      return
    }
    await page.waitForFunction(()=>typeof document.querySelector('#wp-planner .pl-lane-add')?.onespaceAction==='function')
    // Reload on the board to exercise a cold Calendar pane as well.
    if(layout==='compact'){
      await page.reload()
      await create.first().waitFor()
      await header('planner')
    }else await page.setViewportSize({width:1920,height:1040})
    const {step,shrinkCalendar}=await connectPanel(page)
    const previous=await step('planner','nav_calendar')
    if(layout==='resize')await shrinkCalendar(previous)
    await step('calendar','nav_bookings')
    const agenda=await step('bookings','nav_calendar')
    if(agenda.controls.some(c=>c.label==='Kalendernavigatie openen'))await step('calendar',/^Kalendernavigatie openen$/)
    await checkEvent(step)
    await step('calendar','nav_planner')
    await step('planner',/^Kaart maken in /,'Voorbeeldactie')
    await editor.locator('form.pl-card-editor').waitFor()
    await step('planner',/beschrijving invullen/,'Controleer de afspraaklink')
    await step('planner',/Stap toevoegen aan de checklist/,'Test de beschikbaarheid')
    await step('planner',/Story points instellen/,'3')
    await step('planner',/Deadline instellen/,'2027-01-21')
    await shot('planner-details')
    await step('planner',/Kaartwijzigingen opslaan/)
    await editor.waitFor({state:'hidden'})
    await page.reload()
    await planner.locator('.pl-card-title button').filter({hasText:'Voorbeeldactie'}).click()
    assert.equal(await editor.locator('[data-pl-field=points]').inputValue(),'3')
    assert.equal(await editor.locator('[data-pl-field=due]').inputValue(),'2027-01-21')
    assert.equal(await editor.locator('.pl-step input[type=text]').first().inputValue(),'Test de beschikbaarheid')
    assert.match(await editor.innerText(),/Controleer de afspraaklink/)
    await editor.getByRole('button',{name:'Sluiten',exact:true}).first().click()
    await editor.waitFor({state:'hidden'})
    console.log('OK · Planner create, description, checklist, points, due, save and persisted data after reload')
  }
  try{
    await page.goto(origin+'/index.php/login?redirect_url='+encodeURIComponent('/index.php/apps/onespace/'))
    await page.locator('input[name=user]').fill(user)
    const password=page.locator('input[name=password]')
    await password.fill(process.env.OC_PASS)
    await password.press('Enter')
    await page.locator('#body-user > #header').waitFor()
    if(!page.url().startsWith(home))await page.goto(home)
    await rail.waitFor()
    const nav=await page.evaluate(()=>window._nc_initial_state.get('#initial-state-onespace-navigation'))
    assert.equal(nav.user,user)
    assert.equal(nav.panel?.id??null,panel?'app_api_bee_flow_main':null)
    assert.ok(nav.links.app_api_bee_flow_main)
    await header('home')
    const launcher=page.locator('#wp-launcher')
    await rail.locator('.wp-all').click()
    await launcher.waitFor()
    assert.equal(await launcher.locator('[data-app=calendar]').count(),1)
    assert.equal(await launcher.locator('[data-app=bookings]').count(),0)
    assert.equal(await launcher.locator('[data-app=app_api_bee_flow_main]').count(),1)
    await launcher.getByRole('searchbox').fill('Afspraaklinks')
    assert.deepEqual(await launcher.locator('[data-app]').evaluateAll(apps=>apps.map(el=>el.dataset.app)),['calendar'])
    await page.keyboard.press('Escape')
    await launcher.waitFor({state:'hidden'})
    const start=await page.evaluate(()=>performance.timeOrigin)
    await calendar.click()
    await inAgenda()
    await shot('agenda')
    await grid.getByRole('button',{name:'Afspraaklinks',exact:true}).click()
    await inLinks()
    await shot('links')
    await booking.getByRole('button',{name:'Agenda',exact:true}).click()
    await inAgenda()
    await grid.getByRole('button',{name:'Afspraaklink maken',exact:true}).click()
    await inLinks(true)
    await shot('new')
    await rail.locator('[data-app=planner]').click()
    await page.locator('#wp-planner').getByRole('button',{name:'Bord maken',exact:true}).first().waitFor()
    await header('planner')
    await shot('planner')
    assert.equal(await page.evaluate(()=>performance.timeOrigin),start)
    await checkPlanner()
    for(const path of ['calendar/bookings','bookings','bookings/nieuw']){
      await page.goto('about:blank')
      await page.goto(home+'#/'+path)
      await inLinks(path.endsWith('/nieuw'))
    }
    // Open Calendar as the top-level app. In this direction OneSpace
    // provides the nested frame and the native app keeps its own URL.
    await page.setViewportSize({width:390,height:844})
    await page.goto(new URL(nav.links.calendar,origin).href)
    await page.locator('.app-calendar .fc-view').first().waitFor()
    const tabs=page.locator('.app-calendar .wp-calendar-switch')
    await tabs.waitFor()
    assert.equal(await page.locator('.app-calendar .wp-assistant-action').count(),0)
    await header()
    await shot('phone-calendar')
    await tabs.getByRole('button',{name:'Afspraaklinks',exact:true}).click()
    await grid.locator('#wp-bookings .bk-start .bk-primary:enabled').waitFor()
    assert.equal(new URL(page.url()).hash,'#onespace/calendar/bookings')
    await header()
    await shot('phone-links')
    await grid.getByRole('button',{name:'Agenda',exact:true}).click()
    await page.locator('body[data-wp-view=calendar]:not(.wp-overlaid)').waitFor()
    await header()
    await page.setViewportSize({width:320,height:680})
    await tabs.getByRole('button',{name:'Afspraaklink maken',exact:true}).click()
    await grid.getByLabel('Naam van de afspraak',{exact:true}).waitFor()
    assert.equal(new URL(page.url()).hash,'#onespace/calendar/bookings/nieuw')
    await header()
    await shot('phone-new')
    assert.equal(scripts.length>0,panel)
    assert.deepEqual(errors,[])
    assert.deepEqual(external,[])
    assert.deepEqual(connector,[])
    console.log('OK',user,'· global trigger',panel,'· calendar, links, calendar, plus, planner, launcher, canonical & legacy, native calendar 390/320px · external blocked',external.length,'· connector requests',connector.length)
  }catch(error){
    console.error(user,page.url(),{external,connector,errors,scripts})
    await shot('failed').catch(()=>{})
    throw error
  }finally{await context.close()}
}
try{
  await check('alice',true)
  await check('bob',false)
}finally{
  await browser.close()
  relay.close()
}
