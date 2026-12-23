// SPDX-License-Identifier: AGPL-3.0-or-later
import {t} from './i18n.js'

export const beeId='app_api_bee_flow_main'

// The AppAPI menu is account-specific. Do not infer this integration from a
// display name, stored pins, a Mail extension or the presence of AppAPI alone.
export function beeEntry(state){
  if(state?.panel?.provider!=='onespace_beeflow')return null
  if(state.panel.id==='beeflow_link'){
    const app=state.apps?.find(a=>a.id==='beeflow_link'&&a.app===a.id)
    if(!app?.href||app.href!==state.links?.beeflow_link||!state.panel.icon)return null
    try{
      const url=new URL(app.href,location.href),icon=new URL(state.panel.icon,location.href)
      if([url,icon].some(u=>u.origin!==location.origin||u.username||u.password||u.hash)||
          url.search||!/\/apps\/beeflow_link\/?$/.test(url.pathname))return null
      return {...app,name:'Bee Flow',href:url.href,icon:icon.href}
    }catch{return null}
  }
  if(state.panel.id!==beeId)return null
  const app=state.apps?.find(a=>a.id===beeId&&a.app==='app_api')
  if(!app?.href||app.href!==state.links?.[beeId])return null
  try{
    const url=new URL(app.href,location.href)
    if(url.origin!==location.origin||url.search||url.hash||url.username||url.password||
        !/\/apps\/app_api\/embedded\/bee_flow\/main\/?$/.test(url.pathname))return null
    // AppAPI knows the correct subdirectory, index.php mode and theme variant.
    // Never use a third-party image URL for a workspace action.
    const expected=new URL(url.href.replace(/embedded\/bee_flow\/main\/?$/,'proxy/bee_flow/img/app.svg'))
    let icon
    try {icon=new URL(app.icon,location.href)}catch{}
    if(!icon||icon.origin!==url.origin||icon.username||icon.password||
        !/\/apps\/app_api\/proxy\/bee_flow\/img\/app(?:-dark)?\.svg$/.test(icon.pathname))icon=expected
    return {...app,name:'Bee Flow',href:url.href,icon:icon.href}
  }catch{return null}
}

// Include only a short label and, when available, a local internal reference.
// Never read a file, message body, participant list, access token or chat log.
export function beeDraft(context){
  const title=String(context.title||'').replace(/[\r\n\t]+/g,' ').trim().slice(0,420)
  const quoted=title?'“'+title+'”':''
  let text=''
  switch(context.kind){
    case 'file':
      text=t('Vat de belangrijkste punten uit {item} samen en benoem de openstaande acties.',{item:quoted||t('dit bestand')})
      break
    case 'mail':
      text=t('Help me met een kort antwoord op de e-mail met het onderwerp {item}. Vraag me eerst naar de informatie die je nog nodig hebt.',{item:quoted||t('zonder onderwerp')})
      break
    case 'card':
      text=t('Werk de Planner-kaart {item} uit in concrete stappen en toetsbare acceptatiecriteria.',{item:quoted})
      break
    case 'task':
      text=t('Splits de taak {item} op in kleine stappen en geef aan welke ik als eerste kan doen.',{item:quoted})
      break
    case 'calendar':
      text=t('Maak een korte agenda met doelen en beslispunten voor mijn volgende vergadering.')
      break
    case 'spreed':
      text=title?t('Help me een bericht voor het gesprek {item} op te stellen.',{item:quoted}):t('Help me een kort bericht voor mijn team op te stellen.')
      break
    default:return ''
  }
  if(context.href&&['file','card'].includes(context.kind)){
    try {
      const url=new URL(context.href,location.href)
      const isFile=context.kind==='file'&&/\/f\/\d+\/?$/.test(url.pathname)&&!url.hash
      const isCard=context.kind==='card'&&/\/apps\/onespace\/?$/.test(url.pathname)&&/^#\/planner\/[\w-]+\/kaart\/[\w-]+$/.test(url.hash)
      if(url.origin===location.origin&&!url.username&&!url.password&&!url.search&&(isFile||isCard))text+='\n'+url.href
    }catch{ /* A title by itself is sufficient. */ }
  }
  return text
}

// A suggested question only creates a reviewable draft. No permission to
// read an additional field or to submit a message is implied by these hints.
export function pageSuggestion(app,actions=false,title=''){
  if(actions){
    if(app==='circles')return t('Welke teams zie je en wat kun je hier voor me doen?')
    if(app==='spreed'||app==='talk')return title?t('Lees de laatste berichten en stel een kort antwoord voor.'):t('Welke gesprekken kan ik hier openen en wat kun je daar voor me doen?')
    if(app==='planner')return t('Welke kaart kan ik als eerste oppakken? Stel een concrete vervolgstap voor.')
    if(app==='tasks')return t('Zoek mijn openstaande taken en zet de belangrijkste bovenaan je antwoord.')
    return t('Wat kun je op deze pagina voor me doen?')
  }
  switch(app){
    case 'home':return t('Welke bestanden zie je op mijn startpagina en waar staan ze?')
    case 'files':case 'office':case 'photos':return t('Wat kun je me vertellen over de zichtbare bestanden?')
    case 'tasks':return t('Welke taken verdienen vandaag mijn aandacht en waarom?')
    case 'planner':return t('Welke kaarten vragen als eerste aandacht? Licht je keuze toe.')
    case 'mail':return t('Vat de zichtbare e-mail samen en benoem de open vragen.')
    case 'calendar':return t('Welke afspraken zie je en waar overlappen ze?')
    case 'bookings':return t('Maak een kort voorstel voor een afspraak op basis van de zichtbare tijden.')
    case 'spreed':return t('Welke afspraken en open vragen zie je in dit gesprek?')
    case 'notes':return t('Vat de zichtbare notities samen in een paar punten.')
    default:return t('Wat zie je op deze pagina?')
  }
}
