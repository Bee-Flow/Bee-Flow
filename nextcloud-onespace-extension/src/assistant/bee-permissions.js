// SPDX-License-Identifier: AGPL-3.0-or-later
import {node} from '../shell-dom'
import {t} from '../i18n.js'

const paths={
  always:'M12 3 4 6v5c0 5 3.8 8.6 8 10 4.2-1.4 8-5 8-10V6Z M8.7 11.6l2.4 2.4 4.5-4.8',
  all:'M13.5 2 4 14h7l-.5 8L20 10h-7Z',
  read:'M2 12s3.7-7 10-7 10 7 10 7-3.7 7-10 7S2 12 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  apps:'M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z M14 3h7v7h-7Z M3 14h7v7H3Z M14 14h7v7h-7Z',
  screen:'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 21h8M12 18v3',
  stop:'M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0 M10 10h4v4h-4Z',
}
export function lineIcon(key){
  const ns='http://www.w3.org/2000/svg'
  const svg=document.createElementNS(ns,'svg')
  const path=document.createElementNS(ns,'path')
  path.setAttribute('d',paths[key])
  for(const [attr,value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
    'stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))svg.setAttribute(attr,value)
  svg.append(path)
  return svg
}

export function permissionOptions(onChange){
  const group=node('div','wp-share-options')
  group.setAttribute('role','radiogroup')
  group.setAttribute('aria-label',t('Toestemming'))
  const radios=new Map()
  let current
  // Browsing the choices must not change live permissions. Arrow keys move
  // focus, Space/click use native activation. Enter also works in the picker.
  group.addEventListener('keydown',event=>{
    const radio=event.target
    if(!event.isTrusted||radio.disabled||radio!==radios.get(radio.value)||
       event.altKey||event.metaKey||event.ctrlKey)return
    if(event.key==='Enter'){
      event.preventDefault()
      if(!event.repeat&&radio.value!==current)onChange(event,radio.value)
      return
    }
    const items=[...radios.values()].filter(item=>!item.disabled)
    const index=items.indexOf(radio)
    const rtl=getComputedStyle(group).direction==='rtl'
    let next
    switch(event.key){
      case 'ArrowDown': next=index+1;break
      case 'ArrowUp': next=index-1;break
      case 'ArrowRight': next=rtl?index-1:index+1;break
      case 'ArrowLeft': next=rtl?index+1:index-1;break
      case 'Home': next=0;break
      case 'End': next=items.length-1;break
      default: return
    }
    event.preventDefault()
    items[(next+items.length)%items.length].focus()
  })
  for(const [key,name,hint] of [
    ['read',t('Alleen lezen'),t('Bee Flow leest de gedeelde inhoud.')],
    ['always',t('Elke wijziging goedkeuren'),t('Jij beslist over elke wijziging.')],
    ['all',t('Volledige toegang'),t('Bee Flow voert wijzigingen uit en vraagt bij twijfel.')],
  ]){
    const row=node('label','wp-share-choice')
    const radio=node('input')
    radio.name='wp-bee-permission'
    radio.type='radio'
    radio.value=key
    const caption=node('span')
    const label=node('strong','',name)
    const details=node('small','',hint)
    label.id='wp-share-'+key+'-name'
    details.id='wp-share-'+key+'-hint'
    radio.setAttribute('aria-labelledby',label.id)
    radio.setAttribute('aria-describedby',details.id)
    caption.append(label,details)
    row.append(lineIcon(key),caption,radio)
    group.append(row)
    radios.set(key,radio)
    radio.addEventListener('change',event=>{
      if(event.isTrusted&&radio.checked)onChange(event,key)
    })
  }
  return {
    group,
    update(enabled,value,disabled){
      current=value
      group.hidden=!enabled
      for(const [key,radio] of radios){
        radio.checked=key===value
        radio.disabled=disabled||!enabled
      }
    },
    focus(key){radios.get(key)?.focus({preventScroll:true})},
  }
}
