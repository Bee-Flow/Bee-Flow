// SPDX-License-Identifier: AGPL-3.0-or-later
import {rectangle,columnName} from './operations.js'

// Generate synthetic tables inside the editor. Only the requested template,
// count, language and optional anchor cross the action channel. The editor
// never uses existing contacts, copies real rows or sends email addresses.
const fields={
  id:['ID','ID',14],company:['Bedrijf','Company',23],name:['Naam','Name',21],
  email:['E-mail','Email',32],city:['Plaats','City',17],stage:['Fase','Stage',17],
  value:['Waarde (€)','Value (€)',16],owner:['Beheerder','Owner',15],date:['Datum','Date',16],
  product:['Product','Product',21],units:['Aantal','Quantity',12],price:['Prijs (€)','Price (€)',14],
  stock:['Voorraad','Stock',12],department:['Afdeling','Department',18],hours:['Uren per week','Weekly hours',17],
}
const tables={
  crm:['id','company','name','email','city','stage','value','owner','date'],
  sales:['id','date','company','product','units','price','value','city'],
  products:['id','product','price','stock','value'],
  team:['id','name','department','email','city','hours'],
}
const first=['Mila','Amir','Lars','Noor','Mart','Aisha','Jules','Romy','Iris','Sara','Lina','Oscar','Sam','Bo','Mats','Yara','Joris','Rayan','Lin']
const last=['Vos','Kaya','Visser','Chen','Van Dijk','De Vries','Verbeek','Bakker','Jacobs','Smit','El Amrani','Jansen','Vermeer']
const brands=['Kompas','Noordlicht','Zilver','Polder','Duin','Haven','Helder','Linde','Atlas','Einder','Kern','Brug','Rivier']
const sectors=['Studio','Advies','Logistiek','Techniek','Digital','Groep','Media','Partners','Retail','Design','Zorg']
const places=['Rotterdam','Haarlem','Zwolle','Groningen','Utrecht','Amersfoort','Leiden','Delft','Eindhoven','Breda','Amsterdam']
const stages=[['Nieuw','In gesprek','Voorstel','Gewonnen','Verloren'],['New','Contacted','Proposal','Won','Lost']]
const teams=[['Verkoop','Product','Klantcontact','Financiën'],['Sales','Product','Support','Finance']]
const goods=[['Bureaulamp','Monitorarm','Notitieboek','Laptoptas','Toetsenbord'],['Desk lamp','Monitor arm','Notebook','Laptop bag','Keyboard']]

export function sampleRows(data,used){
  const {template,count,language='nl',anchor='A'+(used.rows+1)}=data
  if(typeof template!=='string'||!Object.hasOwn(tables,template)||!Number.isInteger(count)||count<1||count>2000||
    !['nl','en'].includes(language)||typeof anchor!=='string'||anchor.includes(':'))return null
  const start=rectangle(anchor),columns=tables[template],lang=Number(language==='en')
  if(!start||start.from.row+count>1048576)return null
  const {row,col}=start.from
  const end=columnName(col+columns.length-1)
  if(!end)return null
  const value=[columns.map(field=>fields[field][lang])]
  const today=new Date()
  const day=Date.UTC(today.getFullYear(),today.getMonth(),today.getDate())
  for(let i=0;i<count;i++){
    const n=i+row
    const code=String(n).padStart(4,'0')
    const units=1+n*13%25,price=15+n*23%185,stock=n*53%200
    const record={
      id:template.slice(0,3).toUpperCase()+'-'+code,
      company:brands[n%brands.length]+' '+sectors[n%sectors.length],
      name:first[n%first.length]+' '+last[n%last.length],
      email:'demo'+code+'@example.invalid',city:places[n%places.length],
      stage:stages[lang][n*7%5],owner:first[n%4],department:teams[lang][n%4],
      date:new Date(day-n*37%91*86400000).toISOString().slice(0,10),
      value:template==='crm'?500+n*157%493*50:price*(template==='sales'?units:stock),
      product:goods[lang][n%5]+' '+brands[n%brands.length],units,price,stock,hours:[24,32,36,40][n%4],
    }
    value.push(columns.map(k=>String(record[k])))
  }
  // Size the new part of the table even when there was a title in A1.
  // Preserve the layout of any columns already in use.
  const widths=columns.map((field,i)=>col+i>used.cols?fields[field][2]:0)
  return {kind:'write',ref:start.ref+':'+end+(row+count),onlyEmpty:true,value,
    sample:{header:start.ref+':'+end+row,columns,widths}}
}
