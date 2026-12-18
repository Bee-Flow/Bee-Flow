// SPDX-License-Identifier: AGPL-3.0-or-later
import {button,node} from '../shell-dom'
import {t} from '../i18n.js'

const paths={
  record:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  pause:'M8 5v14 M16 5v14',
  resume:'M6 4l13 8L6 20Z',
  check:'m4 12 5 5L20 6',
  close:'m6 6 12 12M6 18 18 6',
  remove:'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 10v7 M14 10v7',
  back:'M20 12H4m7-7-7 7 7 7',
  arrow:'M4 12h16m-7-7 7 7-7 7',
}
function glyph(key){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  const path=document.createElementNS(svg.namespaceURI,'path')
  path.setAttribute('d',paths[key])
  const attrs={viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':key==='pause'?3:1.9,
    'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}
  for(const [name,value] of Object.entries(attrs))svg.setAttribute(name,value)
  svg.append(path)
  return svg
}
function control(label,symbol,cls,compact=false){
  const el=button(null,null,'wp-cw-'+cls,label)
  if(symbol)el.append(glyph(symbol))
  if(!compact)el.append(node('span','',label))
  return el
}
const count=n=>n===1?t('1 stap'):t('{n} stappen',{n})

// This is a separate surface from chat. Keep its controls mounted so that
// arriving steps never steal keyboard focus or move a button under a click.
export function coworkView(){
  const entry=control(t('Stappen opnemen met Cowork'),'record','entry',true)
  entry.append(node('span','',t('Opnemen')))
  entry.setAttribute('aria-controls','wp-cowork')
  entry.hidden=true
  const area=node('section','wp-cw')
  area.id='wp-cowork'
  area.dataset.wpCowork=''
  area.setAttribute('aria-labelledby','wp-cw-title')
  area.hidden=true

  const head=node('header','wp-cw-head')
  const back=control(t('Terug naar de chat'),'back','back',true)
  const name=node('strong','','Cowork')
  const cancel=control(t('Opname verwijderen'),'close','cancel',true)
  head.append(back,name,cancel)
  const main=node('div','wp-cw-main')
  const title=node('h2','wp-cw-title')
  title.id='wp-cw-title'
  title.tabIndex=-1
  const description=node('p','wp-cw-description')
  const privacy=node('p','wp-cw-privacy',t('Je handelingen zijn echt. Video, toetsaanslagen en ingevulde waarden worden niet opgenomen.'))
  const sharing=node('p','wp-cw-sharing',t('Zodra je begint, stopt het delen met de chat.'))
  const intro=node('ol','wp-cw-guide')
  for(const line of [
    t('Doe je werk voor in OneSpace.'),
    t('Controleer welke stappen meegaan.'),
    t('Kies wanneer de taak mag draaien.'),
  ])intro.append(node('li','',line))

  const bar=node('div','wp-cw-bar')
  const badge=node('div','wp-cw-state')
  const state=node('strong')
  const summary=node('span')
  badge.append(state,summary)
  const pause=control(t('Pauzeren'),'pause','pause')
  const resume=control(t('Doorgaan'),'resume','resume')
  const finish=control(t('Klaar'),'check','finish')
  bar.append(badge,pause,resume,finish)
  const empty=node('p','wp-cw-empty',t('Open bijvoorbeeld Mijn taken of kies een kaart in Planner. Je eerste stap verschijnt hier.'))
  const list=node('ol','wp-cw-steps')
  list.setAttribute('aria-label',t('Opgenomen stappen'))
  const goal=node('div','wp-cw-goal')
  const label=node('label','',t('Doel'))
  const intent=node('select')
  label.htmlFor=intent.id='wp-cw-goal'
  for(const [key,text] of [['steps',t('Mijn stappen gebruiken')],['summary',t('Samenvatting maken')],['changes',t('Wijzigingen controleren')]]){
    const option=node('option','',text)
    option.value=key
    intent.append(option)
  }
  goal.append(label,intent)
  const skips=node('p','wp-cw-skipped',t('Sommige handelingen zijn overgeslagen. Alleen de getoonde stappen gaan mee.'))
  const notice=node('p','wp-cw-notice')
  notice.setAttribute('role','status')
  const live=node('span','wp-cw-live')
  live.setAttribute('role','status')
  live.setAttribute('aria-atomic','true')
  const undo=control(t('Verwijdering ongedaan maken'),null,'undo')
  const feedback=node('div','wp-cw-feedback')
  feedback.append(notice,undo)
  main.append(title,description,sharing,intro,privacy,empty,goal,list,skips)
  const foot=node('div','wp-cw-foot')
  const start=control(t('Opname starten'),'record','start')
  const more=control(t('Meer opnemen'),'resume','more')
  const create=control(t('Concept maken'),null,'create')
  create.append(glyph('arrow'))
  const keep=control(t('Bewaren'),null,'keep')
  const discard=control(t('Opname verwijderen'),null,'discard')
  foot.append(start,more,create,keep,discard)
  area.append(head,bar,main,feedback,foot,live)
  const controls={entry,back,cancel,pause,resume,finish,start,more,create,keep,discard,undo}
  for(const [key,el] of Object.entries(controls))el.dataset.cw=key

  function showSteps(rows,review){
    const follow=main.scrollTop+main.clientHeight>=main.scrollHeight-60
    const entries=rows.map(({label,index},number)=>{
      const row=node('li')
      row.append(node('span','wp-cw-label',label))
      if(review){
        const remove=control(t('Stap {n} verwijderen',{n:number+1}),'remove','remove',true)
        remove.dataset.remove=String(index)
        row.append(remove)
      }
      return row
    })
    list.replaceChildren(...entries)
    if(!review&&follow)main.scrollTop=main.scrollHeight
  }
  function draw({phase,rows,skipped,limited,removed,shareActive,message,discarding}){
    const recording=phase==='recording'
    const watching=phase==='paused'||recording
    const review=phase==='review'
    const joining=phase==='sending'
    const introMode=phase==='intro'
    area.hidden=phase==='idle'||(phase==='wizard'&&!discarding)
    entry.setAttribute('aria-expanded',String(phase!=='idle'))
    const lastPhase=area.dataset.phase
    area.dataset.phase=discarding?'discard':phase
    area.setAttribute('aria-busy',String(joining))
    back.hidden=!introMode
    cancel.hidden=introMode||discarding
    bar.hidden=!watching||discarding
    pause.hidden=!recording
    resume.hidden=recording
    state.textContent=recording?t('Opname loopt'):t('Gepauzeerd')
    summary.textContent=skipped&&!rows.length?t('Stap overgeslagen'):count(rows.length)
    finish.disabled=!rows.length
    empty.hidden=!watching||!!rows.length||discarding
    goal.hidden=discarding||!review
    intro.hidden=!introMode
    privacy.hidden=!introMode
    sharing.hidden=!introMode||!shareActive
    list.hidden=discarding||!rows.length
    skips.hidden=discarding||!skipped
    feedback.hidden=discarding||!message&&(!removed||!review)
    notice.hidden=!message||discarding
    notice.textContent=message
    undo.hidden=discarding||!review||!removed
    start.hidden=!introMode
    more.hidden=discarding||!review||limited
    create.hidden=discarding||(!review&&!joining)
    create.disabled=joining||!rows.length
    create.querySelector('span').textContent=joining?t('Bezig…'):t('Concept maken')
    foot.hidden=!discarding&&watching
    keep.hidden=discard.hidden=!discarding
    if(discarding){
      title.textContent=t('Opname verwijderen?')
      description.textContent=t('Je kunt deze stappen daarna niet terughalen. Je wijzigingen in OneSpace blijven staan.')
    }else if(introMode){
      title.textContent=t('Doe een taak voor')
      description.textContent=t('Cowork maakt een taak voor je gekoppelde apps. Het gebruikt de namen van je stappen en speelt geen klikken na.')
    }else if(watching){
      title.textContent=t('Stappen in OneSpace')
      description.textContent=t('Alleen hier bewaard. Je kunt straks stappen weghalen.')
    }else{
      title.textContent=t('Controleer je stappen')
      description.textContent=t('Stuur je doel en deze stappen naar Cowork. Je controleert het voorstel voordat de taak kan draaien.')
    }
    showSteps(rows,review)
    if(lastPhase!==area.dataset.phase&&!watching)main.scrollTop=0
    live.textContent=watching&&!discarding?[state.textContent,summary.textContent,rows.at(-1)?.label].filter(Boolean).join(' · '):''
  }
  return {entry,area,controls,draw,title,list,intent}
}
