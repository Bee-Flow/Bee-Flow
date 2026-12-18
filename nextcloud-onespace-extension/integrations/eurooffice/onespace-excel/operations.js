// SPDX-License-Identifier: AGPL-3.0-or-later
// Local cell notation. No external references, JavaScript, URLs or editor method names.
const coordinate=/^([A-Z]{1,3})([1-9]\d{0,6})$/
function point(ref){
  const match=coordinate.exec(ref)
  if(!match)return null
  let col=0
  for(const letter of match[1])col=col*26+letter.charCodeAt(0)-64
  const row=Number(match[2])
  return row<=1048576&&col<=16384?{row,col}:null
}
export function rectangle(ref){
  if(typeof ref!=='string'||ref.length>24)return null
  const parts=ref.trim().toUpperCase().split(':')
  if(parts.length>2)return null
  const from=point(parts[0]),to=point(parts[1]??parts[0])
  if(!from||!to||from.row>to.row||from.col>to.col)return null
  const rows=to.row-from.row+1,cols=to.col-from.col+1
  return {ref:rows*cols===1?parts[0]:parts.join(':'),rows,cols,from,to}
}

export function columnName(col){
  if(!Number.isInteger(col)||col<1||col>16384)return ''
  let name=''
  while(col){col--;name=String.fromCharCode(65+col%26)+name;col=Math.floor(col/26)}
  return name
}

const functions=new Map(Object.entries({
  SUM:'SUM',SOM:'SUM',AVERAGE:'AVERAGE',GEMIDDELDE:'AVERAGE',MIN:'MIN',MAX:'MAX',
  COUNT:'COUNT',AANTAL:'COUNT',COUNTA:'COUNTA','AANTALARG':'COUNTA',
  ROUND:'ROUND',AFRONDEN:'ROUND',ABS:'ABS',PRODUCT:'PRODUCT',MEDIAN:'MEDIAN',MEDIAAN:'MEDIAN',
  ROUNDUP:'ROUNDUP',ROUNDDOWN:'ROUNDDOWN',SQRT:'SQRT',POWER:'POWER',INT:'INT',MOD:'MOD',
  IF:'IF',ALS:'IF',IFERROR:'IFERROR',SUMIF:'SUMIF',COUNTIF:'COUNTIF',AVERAGEIF:'AVERAGEIF',
  SUMIFS:'SUMIFS',COUNTIFS:'COUNTIFS',AVERAGEIFS:'AVERAGEIFS',SUMPRODUCT:'SUMPRODUCT',
  DATE:'DATE',YEAR:'YEAR',MONTH:'MONTH',DAY:'DAY',JAAR:'YEAR',MAAND:'MONTH',DAG:'DAY',
  AND:'AND',OR:'OR',NOT:'NOT',LEN:'LEN',TRIM:'TRIM',UPPER:'UPPER',LOWER:'LOWER',
  VLOOKUP:'VLOOKUP',HLOOKUP:'HLOOKUP',INDEX:'INDEX',MATCH:'MATCH',EXACT:'EXACT',
  'VERT.ZOEKEN':'VLOOKUP','HORIZ.ZOEKEN':'HLOOKUP',VERGELIJKEN:'MATCH','ALS.FOUT':'IFERROR',
  'SOM.ALS':'SUMIF','AANTAL.ALS':'COUNTIF','GEMIDDELDE.ALS':'AVERAGEIF','SOMMEN.ALS':'SUMIFS',
  EN:'AND',OF:'OR',NIET:'NOT',DATUM:'DATE',LENGTE:'LEN',LINKS:'LEFT',RECHTS:'RIGHT',
  SUMSQ:'SUMSQ',STDEV:'STDEV',VAR:'VAR',LARGE:'LARGE',SMALL:'SMALL',RANK:'RANK',SUBTOTAL:'SUBTOTAL',
  CONCATENATE:'CONCATENATE',LEFT:'LEFT',RIGHT:'RIGHT',MID:'MID',
}))

// Parse arithmetic, local A1 references and a bounded set of numeric functions.
// An unknown Excel function, defined name or link can never be sent as a formula.
export function formula(value,target,options){
  if(typeof value!=='string')return
  const s=value.trim().replace(/^=/,'').trim()
  if(!s||s.length>450)return
  let pos=0,work=0,depth=0
  function match(pattern){
    const token=pattern.exec(s.slice(pos).trimStart())
    if(!token)return ''
    pos=s.length-s.slice(pos).trimStart().length+token[0].length
    return token[0]
  }
  function term(allowRange){
    if(++depth>24)throw Error()
    let result=match(/^[+-]/)
    const prefix=match(/^(?:'(?:[^']|'')+'|[\p{L}_][\p{L}\d_.]*)!/u)
    const whole=options&&allowRange&&match(/^\$?[A-Z]{1,3}:\$?[A-Z]{1,3}(?![a-z0-9$])/i).toUpperCase()
    const cell=whole||match(/^\$?[A-Z]{1,3}\$?[1-9]\d*/i).toUpperCase()
    if(prefix&&!cell)throw Error()
    const num=cell?'':match(/^(?:\d+(?:\.\d*)?|\.\d+)/)
    const literal=cell||num?'':match(/^"(?:[^"\p{C}<>@]|"")*"/u)||match(/^"(?:<>|[<>]=?)[+-]?\d+(?:\.\d+)?"/)
    const bool=cell||num||literal?'':match(/^(?:TRUE|FALSE|WAAR|ONWAAR)\b/i)
    if(cell){
      const end=!whole&&allowRange&&match(/^:/)
      const ref=cell+(end?':'+match(/^\$?[A-Z]{1,3}\$?[1-9]\d*/i).toUpperCase():'')
      // Keep native whole-column semantics, including rows appended later.
      // The privacy check must cover that entire column, not just used cells.
      const bounds=ref.replaceAll('$','')
      const area=rectangle(whole?bounds.replace(':','1:')+'1048576':bounds)
      const sheet=prefix.slice(0,-1).replace(/^'|'$/g,'').replaceAll("''","'")
      if(!area||(work+=area.rows*area.cols)>(options?2000000:10000)||prefix&&!options?.sheets?.includes(sheet))throw Error()
      if((!sheet||sheet===options?.sheet)&&area.from.row<=target.row&&area.to.row>=target.row&&
        area.from.col<=target.col&&area.to.col>=target.col)throw Error()
      if(options){
        const height=options.fillRows||1,ends=ref.split(':')
        const last=area.to.row+(whole||/\$\d+$/.test(ends.at(-1))?0:height-1)
        const first=area.from.row+(whole||/\$\d+$/.test(ends[0])?0:height-1)
        if(first>last||last>1048576||work*height>4000000)throw Error()
        options.sources.push({sheet:sheet||options.sheet,ref:columnName(area.from.col)+area.from.row+':'+columnName(area.to.col)+last})
      }
      if(prefix)result+="'"+sheet.replaceAll("'","''")+"'!"
      result+=ref
    }else if(num)result+=num
    else if(literal)result+=literal
    else if(bool)result+=/^(TRUE|WAAR)$/i.test(bool)?'TRUE':'FALSE'
    else{
      const name=match(/^[A-Z.]+/i).toUpperCase()
      const fn=name&&functions.get(name)
      if(name&&!fn||!match(/^\(/))throw Error()
      const args=[expression(!!fn)]
      while(fn&&match(/^[,;]/))args.push(expression(true))
      if(!match(/^\)/)||fn==='ROUND'&&args.length!==2||fn==='ABS'&&args.length!==1)throw Error()
      result+=fn+'('+args.join(',')+')'
    }
    depth--
    return result+match(/^%/)
  }
  function expression(allowRange){
    let result=term(allowRange),op
    while((op=match(/^(?:<>|<=|>=|[+*/^=<>&-])/)))result+=op+term(false)
    return result
  }
  try{
    const body=expression(false)
    if(!s.slice(pos).trim())return '='+body
  }catch{return}
}

export function cellValue(raw,at,options){
  if(typeof raw==='boolean')return raw?'TRUE':'FALSE'
  if(typeof raw==='number'&&Number.isFinite(raw))return String(raw)
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- A single character class on at most 500 code units.
  if(typeof raw!=='string'||raw.length>500||/[\p{C}\u2028\u2029@]/u.test(raw))return
  const text=raw.trim()
  if(text.startsWith('='))return formula(text,at,options)
  if(/[<>]/.test(text))return
  // A phone number is text. It cannot contain an expression or a link.
  if(/^\+[0-9][0-9 ()-]{5,22}[0-9]$/.test(text))return text
  if(/^[+\-]/.test(text)&&!/^[-+]?\d+(?:[.,]\d+)?%?$/.test(text))return
  if(/^(?:https?:|www\.|file:|data:|javascript:|\/\/)/i.test(text))return
  return text
}

function style(value){
  const result={}
  for(const item of value.toLowerCase().split(',')){
    const key=item.trim()
    const rgb=/^(fill|text)\s+#([0-9a-f]{6})$/.exec(key)
    if(rgb)result[rgb[1]]=parseInt(rgb[2],16)
    else if(key==='bold'||key==='vet')result.bold=true
    else if(key==='italic'||key==='cursief')result.italic=true
    else if(key==='normal'||key==='normaal')result.bold=result.italic=false
    else if(key==='wrap')result.wrap=true
    else if(key==='percent')result.number='0.00%'
    else if(key==='number')result.number='#,##0.00'
    else if(key==='euro')result.number='"€" #,##0.00'
    else if(key==='date')result.number='yyyy-mm-dd'
    else return null
  }
  return result
}

export function parseEdit(kind,input,selection,options){
  if(typeof input!=='string'||!input.trim()||input.length>500||/[\p{C}\u2028\u2029<>@]/u.test(input))return null
  const text=input.trim()
  const at=text.indexOf('=')
  const target=rectangle(kind==='selection'?selection:at<0?text:text.slice(0,at))
  const limit=!options?500:kind==='style'||kind==='select'?1000000:100000
  if(!target||target.rows*target.cols>limit)return null
  const {ref,rows,cols,from}=target
  if(kind==='select'||kind==='clear')return at<0?{kind,ref}:null
  if(kind!=='selection'&&at<1)return null
  // If the model supplied an address with the selection command, never
  // paste "A1=..." into the cell or silently redirect to a different cell.
  const position=kind==='selection'&&at>0&&rectangle(text.slice(0,at))
  if(position&&position.ref!==ref)return null
  const right=kind==='selection'&&!position?text:text.slice(at+1).trim()
  if(!right)return null
  if(kind==='style'){
    const format=style(right)
    return format?{kind,ref,format}:null
  }
  if(kind==='formula'){
    const value=rows*cols===1&&formula(right,from,options)
    return value?{kind:'write',ref,value}:null
  }
  if(kind!=='write'&&kind!=='selection')return null
  if(right.startsWith('[')){
    let matrix
    try{matrix=JSON.parse(right)}catch{return null}
    if(!Array.isArray(matrix))return null
    if(!Array.isArray(matrix[0]))matrix=rows===1?[matrix]:matrix.map(item=>[item])
    if(matrix.length!==rows||matrix.some(row=>!Array.isArray(row)||row.length!==cols))return null
    const values=matrix.map((row,i)=>row.map((raw,j)=>cellValue(raw,{row:from.row+i,col:from.col+j},options)))
    if(values.some(row=>row.some(v=>v===undefined)))return null
    return {kind:'write',ref,value:rows*cols===1?values[0][0]:values}
  }
  const value=cellValue(right,from,options)
  if(!value||value.startsWith('=')&&rows*cols>1)return null
  return {kind:'write',ref,value}
}
