// SPDX-License-Identifier: AGPL-3.0-or-later
// Offline Chromium tests. Real layout, hit testing and clipping, fictional data.
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'
import {build} from 'vite'

const root=fileURLToPath(new URL('../',import.meta.url))
const [bundle]=await build({
  configFile:false,root,logLevel:'error',define:{'process.env.NODE_ENV':JSON.stringify('production')},
  build:{write:false,lib:{entry:'src/assistant/bee-native.js',name:'NativeFixture',formats:['iife']}},
})
const local=process.env.HOME+'/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||(existsSync(local)?local:undefined)})
try{
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width:1440,height:950}})
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  await page.route('**/*',route=>route.abort())
  await page.setContent('<!doctype html><html lang="nl"><body></body></html>')
  await page.addScriptTag({content:bundle.output[0].code})
  async function capture(app,markup){
    const value=await page.evaluate(({app,markup})=>{
      document.body.innerHTML=markup
      return NativeFixture.nativePage(app,document)
    },{app,markup})
    const encoded=JSON.stringify(value)
    assert.doesNotMatch(encoded,/unshared|@|https?:|example\.|<|>|hiddenword|do-not-send/i)
    assert.ok(encoded.length<=8000)
    for(const section of value.sections){
      assert.ok(section.items.length<=25)
      assert.ok(section.items.every(item=>item&&item.length<=400))
    }
    return value
  }
  const empty={sections:[]}
  const items=page=>page.sections.flatMap(section=>section.items)
  const file=name=>'<div class="files-list__row-name-text">'+name+'</div>'
  const list='<div class="app-files">'+file('<span>Quarterly report</span><span class="files-list__row-name-ext">.pdf</span>')+'</div>'
  assert.deepEqual(items(await capture('files',list)),['Quarterly report.pdf'])
  assert.deepEqual(await capture('unknown',list),empty)
  const hidden=[
    'hidden','aria-hidden="true"','inert','style="display:none"','style="visibility:hidden"',
    'style="opacity:0"','style="color:transparent"','style="filter:opacity(0)"','style="-webkit-text-fill-color:transparent"','style="clip-path:inset(100%)"',
    'style="position:absolute;left:2000px"','style="position:absolute;top:-50px"',
    'style="position:absolute;top:2000px"','contenteditable','role="textbox"',
  ].map(attr=>'<div '+attr+'>'+file('Unshared')+'</div>').join('')
  const secrets=[
    'https://example.net/private','person@example.test','www.example.org','mailto:unshared','example.tech/path','127.0.0.1:8123',
    '<span>Pass</span><strong>word: do-not-send</strong>','Ｔｏｋｅｎ: do-not-send',
    'Password: do-not-send','Token = do-not-send','api_key: do-not-send','pincode: 123456',
    'Bearer do-not-send','&lt;img src="unshared"&gt;','ghp_abcdefghijklmnopqrstuvwxyz',
  ].map(file).join('')
  const excluded=hidden+secrets+'<form>'+file('Unshared')+'</form><input type="password" value="Unshared"><textarea>Unshared</textarea>'
  assert.deepEqual(await capture('files','<div class="app-files">'+excluded+'</div>'),empty)
  const clipped='<div class="app-files" style="white-space:nowrap;overflow:hidden;width:8ch;font:20px monospace">'+file('Visible hiddenword')+'</div>'
  assert.deepEqual(items(await capture('files',clipped)),['Visible'])
  const passive=clipped.replace('overflow:hidden','pointer-events:none;overflow:hidden')
  assert.deepEqual(items(await capture('files',passive)),['Visible'])
  const multiline='<div class="app-files" style="overflow:hidden;height:24px;width:9ch;font:20px/24px monospace">'+file('Visible hiddenword')+'</div>'
  assert.deepEqual(items(await capture('files',multiline)),['Visible'])
  const cover='<div style="background:white;position:fixed;inset:0;z-index:10"></div>'
  assert.deepEqual(await capture('files',list+cover),empty)
  assert.deepEqual(await capture('files','<div class="app-files">'+file('Here <span hidden>Unshared</span><a href="/private">Unshared</a>')+'</div>'),{sections:[{label:'Bestanden',items:['Here']}]})

  const inbox='<div class="lijst"><div class="rij rij--open"><span class="rij__titel">Planning</span><span class="rij__van">Robin</span><span class="rij__voorbeeld">Preview</span></div></div>'
  const article=body=>'<div class="lees"><h2 class="lees__onderwerp">Planning</h2><article class="bk"><div class="bk__van"><strong>Robin</strong><span class="bk__adres">person@example.net</span></div>'+body+'</article></div>'
  const mail=body=>'<div id="beeflow-mail">'+inbox+body+'</div>'
  assert.deepEqual(items(await capture('mail',mail(''))),['Robin · Planning'])
  const message=await capture('mail',mail(article('<p class="bk__tekst">Visible body <span hidden>Unshared</span><a href="mailto:person@example.test">Unshared</a></p>')))
  assert.equal(message.title,'Planning')
  assert.deepEqual(items(message),['Robin','Visible body'])
  assert.deepEqual(items(await capture('beeflow_mail',mail(article('<iframe srcdoc="<p>Unshared</p>"></iframe>')))),['Robin','Preview'])
  assert.deepEqual(await capture('mail',mail('<button data-knop="concept-bewerken"></button>'+article(''))),empty)
  assert.deepEqual(await capture('mail',mail('<div class="maprij--actief"><span class="maprij__naam">Concepten</span></div>')),empty)
  const ncmail='<div class="app-mail"><div id="mail-message"><div id="mail-thread-header-fields"><h2>Review</h2></div><div class="envelope--expanded"><div class="sender">Taylor <button class="sender__email">person@example.org</button></div><div id="mail-content"><div>Revised figures</div></div></div></div></div>'
  assert.deepEqual(items(await capture('mail',ncmail)),['Taylor','Revised figures'])

  const agenda='<div class="schil__weergave--agenda"><div class="hoofd"><h2 class="balk__titel">March 2027</h2><div class="raster"><div class="raster__dagknop">Mon 8</div><div class="kolom"><div class="afspraak"><div class="afspraak__titel">Team meeting</div><div class="afspraak__tijd">09:00</div><div class="afspraak__plek">Unshared</div></div></div><div class="afspraak afspraak--spook"><div class="afspraak__titel">Unshared</div></div></div></div></div>'
  const calendar=await capture('calendar',mail(agenda))
  assert.equal(calendar.title,'March 2027')
  assert.deepEqual(items(calendar),['Mon 8','Mon 8 · 09:00 · Team meeting'])
  const ncCalendar='<div class="app-calendar"><div class="fc-view-harness"><div class="fc-daygrid-day"><a class="fc-daygrid-day-number">25</a><a class="fc-event"><span class="fc-event-title">Workshop</span></a></div></div></div>'
  assert.deepEqual(items(await capture('calendar',ncCalendar)),['25 · Workshop'])
  const talk='<div class="app-talk"><div class="conversation-header__text"><div class="title">Studio</div></div><div class="messages-list__scroller"><div class="message-main__text">Approved</div><div class="message-main__text system-message">Unshared</div><div class="message--pending"><div class="message-main__text">Unshared</div></div><div contenteditable>Unshared</div></div></div>'
  assert.deepEqual(await capture('spreed',talk),{title:'Studio',sections:[{label:'Berichten',items:['Approved']}]})
  const contacts='<div class="app-contacts"><div class="contact-header__infos-title"><span class="contact-title">Sam</span></div><div class="contact-details-wrapper-read-only"><div class="property-org"><span class="property__value">Museum</span></div><div class="property-note"><div class="property__value">Unshared</div></div></div></div>'
  assert.deepEqual(items(await capture('contacts',contacts)),['Museum'])
  const notes='<div class="app-notes"><div class="note-preview"><p>Published</p></div><div contenteditable><div class="note-preview"><p>Unshared</p></div></div></div>'
  assert.deepEqual(items(await capture('notes',notes)),['Published'])
  const viewer='<div id="viewer"><h2 class="modal-header__name">Memo.md</h2><div class="ProseMirror" contenteditable><p>Unshared</p></div><iframe srcdoc="<p>Unshared</p>"></iframe></div>'
  assert.deepEqual(await capture('files',list+viewer),{title:'Memo.md',sections:[]})
  assert.deepEqual(items(await capture('files',viewer.replace('contenteditable','contenteditable="false"').replace('Unshared','Saved'))),['Saved'])
  assert.deepEqual(await capture('office',viewer),{title:'Memo.md',sections:[]})

  const frameCoverage=await page.evaluate(async ({list,cover})=>{
    const frame=document.createElement('iframe')
    const ready=new Promise(resolve=>frame.onload=resolve)
    frame.srcdoc='<!doctype html>'+list
    document.body.replaceChildren(frame)
    await ready
    const before=NativeFixture.nativePage('files',frame.contentDocument)
    document.body.insertAdjacentHTML('beforeend',cover)
    const after=NativeFixture.nativePage('files',frame.contentDocument)
    return {before,after}
  },{list,cover})
  assert.deepEqual(items(frameCoverage.before),['Quarterly report.pdf'])
  assert.deepEqual(frameCoverage.after,empty)
  const many=Array.from({length:38},(_,i)=>file('File '+i)).join('')
  assert.equal(items(await capture('files','<div class="app-files">'+many+'</div>')).length,25)
  const lots=Array.from({length:25},(_,i)=>'<div class="message-main__text">Row '+i+' '+('word '.repeat(89))+'</div>').join('')
  const limited=await capture('spreed','<div class="app-talk"><div class="messages-list__scroller" style="font:5px monospace">'+lots+'</div></div>')
  assert.ok(JSON.stringify(limited).length>7000)
  assert.deepEqual(errors,[])
  console.log('OK native page fields, clipping, redaction, frames, drafts and size limits')
}finally{
  await browser.close()
}
