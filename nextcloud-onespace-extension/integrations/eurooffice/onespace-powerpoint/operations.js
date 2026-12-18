// SPDX-License-Identifier: AGPL-3.0-or-later
// Inputs are data for a small, fixed set of native presentation operations.
// Check decoded strings as well, including compatibility forms and JSON escapes.
const unsafe=/(?:[<>@]|\/\/|\\\\|\b(?:https?:|ftp:|www\.|mailto:|data:|javascript:|vbscript:|blob:|file:|tel:)|[\p{C}\u2028\u2029]|\b(?:password|wachtwoord|bearer|api[ _-]?key|token|secret|authorization|access[ _-]?key|private[ _-]?key)\b|\b(?:sk[-_]|ghp_|AKIA)[a-zA-Z0-9_-]{12}|[A-Za-z0-9_-]{48})/iu
export function safeText(value,max=500){
  if(typeof value!=='string'||value.length>max||value.length>8192)return false
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- Fixed-width token checks on at most 8192 code units after normalization.
  const normalized=value.normalize('NFKC')
  return normalized.length<=max&&normalized.length<=8192&&!unsafe.test(normalized)
}
const text=(s,n)=>safeText(s,n)&&!!s.trim()
const multiline=s=>typeof s==='string'&&s.length<=500&&s.split('\n').length<=16&&text(s.replaceAll('\n',' '))
const color=s=>typeof s==='string'&&/^#[a-f0-9]{6}$/i.test(s)
const number=n=>Number.isFinite(n)&&Math.abs(n)<=1e12
const id=n=>Number.isSafeInteger(n)&&n>=1&&n<=9999999
const fields=['x','y','w','h']
const styles=['bold','italic','size','color','fill','align']
const shapes=['text','rect','roundRect','ellipse','rightArrow','triangle','diamond']
const charts=['bar','column','line','pie']
const alignment=['left','center','right','top','middle','bottom','distributeX','distributeY']

function box(d,optional){
  const coords=optional?{x:8,y:22,w:84,h:66}:{}
  for(const key of fields)if(key in d)coords[key]=d[key]
  const {x,y,w,h}=coords
  return fields.every(key=>Number.isFinite(coords[key]))&&x>=0&&y>=0&&w>=1&&h>=1&&
    x+w<=100&&y+h<=100?coords:null
}

function style(d){
  return (d.bold===undefined||typeof d.bold==='boolean')&&(d.italic===undefined||typeof d.italic==='boolean')&&
    (d.size===undefined||Number.isInteger(d.size)&&d.size>=8&&d.size<=96)&&
    (d.color===undefined||color(d.color))&&(d.fill===undefined||color(d.fill))&&
    (d.align===undefined||['left','center','right'].includes(d.align))
}

function inspect(d,only){
  if(d.start!==undefined&&!id(d.start)||d.slide!==undefined&&!id(d.slide)||d.object!==undefined&&!id(d.object))return false
  switch(d.mode){
    case 'slides':return only('mode','start')
    case 'find':return only('mode','start','query','object')&&text(d.query,100)
    case 'objects':return only('mode','start','slide')
    case 'text':return only('mode','start','slide','object','offset')&&
      (d.offset===undefined||d.object&&Number.isSafeInteger(d.offset)&&d.offset>=0&&d.offset<=8192)
    default:return false
  }
}

// A chart embeds a local workbook. Treat labels as literal text, never
// spreadsheet formulas, external data sources or arbitrary chart settings.
const label=s=>text(s,80)&&!/^\s*[=+\-@]/.test(s.normalize('NFKC'))
function chart(d){
  return charts.includes(d.type)&&Array.isArray(d.values)&&d.values.length>=2&&d.values.length<=24&&
    d.values.every(number)&&(d.type!=='pie'||d.values.every(n=>n>=0)&&d.values.some(n=>n>0))&&
    Array.isArray(d.labels)&&d.labels.length===d.values.length&&d.labels.every(label)&&
    (d.title===undefined||label(d.title))
}
function table(rows){
  return Array.isArray(rows)&&rows.length>=1&&rows.length<=12&&Array.isArray(rows[0])&&
    rows[0].length>=1&&rows[0].length<=8&&rows.every(row=>Array.isArray(row)&&row.length===rows[0].length&&
      row.every(v=>number(v)||safeText(v,100)))&&rows.some(row=>row.some(v=>String(v).trim()))
}

export function parseEdit(kind,input){
  if(typeof input!=='string'||input.length>500)return null
  let d
  try{d=JSON.parse(input)}catch{return null}
  if(!d||typeof d!=='object'||Array.isArray(d))return null
  const only=(...keys)=>Object.keys(d).every(k=>keys.includes(k))
  let ok=false,bounds
  switch(kind){
    case 'inspect':ok=inspect(d,only);break
    case 'select':ok=only('slide','object')&&id(d.slide)&&(d.object===undefined||id(d.object));break
    case 'selection':ok=only('text')&&text(d.text);break
    case 'text':ok=only('object','text')&&id(d.object)&&multiline(d.text);break
    case 'replace':
      ok=only('object','find','replace')&&id(d.object)&&text(d.find)&&safeText(d.replace)&&d.find!==d.replace
      break
    case 'style':ok=only('object',...styles)&&id(d.object)&&styles.some(k=>k in d)&&style(d);break
    case 'position':ok=only('object',...fields)&&id(d.object)&&box(d);break
    case 'shape':
      ok=only('type','text',...fields,...styles)&&shapes.includes(d.type)&&box(d)&&style(d)&&
        (d.text===undefined?d.type!=='text'&&styles.every(k=>k==='fill'||!(k in d)):multiline(d.text))
      break
    case 'chart':
      bounds=box(d,true)
      ok=only('type','labels','values','title',...fields)&&bounds&&bounds.w>=10&&bounds.h>=8&&chart(d)
      break
    case 'table':
      bounds=box(d,true)
      ok=only('rows',...fields)&&bounds&&table(d.rows)&&bounds.w>=5*d.rows[0].length&&bounds.h>=3*d.rows.length
      if(ok)d.rows=d.rows.map(row=>row.map(String))
      break
    case 'arrange':
      ok=only('objects','align')&&alignment.includes(d.align)&&Array.isArray(d.objects)&&
        d.objects.length>=(d.align.startsWith('distribute')?3:2)&&d.objects.length<=24&&
        d.objects.every(id)&&new Set(d.objects).size===d.objects.length
      break
    case 'cells':
      ok=only('object','row','column','rows')&&id(d.object)&&id(d.row)&&id(d.column)&&table(d.rows)
      if(ok)d.rows=d.rows.map(row=>row.map(String))
      break
    case 'background':ok=only('color')&&color(d.color);break
    case 'add':
      ok=only('title','body','background')&&(d.title===undefined||text(d.title,120))&&
        (d.body===undefined||multiline(d.body))&&(d.background===undefined||color(d.background))
      break
  }
  return ok?{kind,...d,...bounds}:null
}
