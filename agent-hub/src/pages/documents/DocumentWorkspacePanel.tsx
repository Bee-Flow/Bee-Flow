import React, { useEffect, useEffectEvent, useState, useRef, useImperativeHandle, forwardRef } from 'react';
import { Plus, Trash2, Loader2 } from 'lucide-react';
import { documentRequest, getHouseStyle } from './documentsApi';
import useTranslation from '../../hooks/useTranslation';
import Modal from '../../components/shared/Modal';
import DeckLookFields from './DeckLookFields';
import type { StudioDocument } from './documentQueries';
import type { MegaItem } from '../../components/admin/product-website/blockEditors/HeaderEditor.types';
import type { FeatureOption } from '../../shared/featureCatalog';
import { logger } from '../../utils/logger';
import { contractSavable, keyProblems, ruleIncomplete, type KeyProblem } from './editor/contractCheck';
import DocumentFillPanel from '@/components/documents/fill/DocumentFillPanel';
import { adoptFillState } from './editor/fillState';
import type { PanelPlacement } from './editor/ui';
import ImageFieldInput from '@/components/shared/ImageFieldInput';

const input = 'w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-2 py-1.5 text-sm';
const button = 'rounded border border-[var(--border-subtle)] px-2.5 py-1.5 text-sm hover:bg-[var(--bg-tertiary)] disabled:opacity-50';
const field = (label: string | number, child: React.JSX.Element) => <label key={label} className="block space-y-1 text-xs font-medium">{label}{child}</label>;
// `image`: a picture embedded in the document (server/core/documents/documentContract.js); never inside a list.
const TYPES = ['text','number','boolean','date','choice','list','image'];
type ParamValue = string | number | boolean | readonly string[] | undefined;
type ListRows = Record<string, AnyValue>[];
type AnyValue = ParamValue | ListRows;
interface ParameterDef {
    key: string;
    type: string;
    label?: string;
    summary?: string;
    instructions?: string;
    required?: boolean;
    options?: string[];
    example?: string | Record<string, unknown>;
    default?: string | number | boolean;
    fields?: ParameterDef[];
    /** Worked out by the document (a total): kept as it is, never typed. */
    calculate?: { op: string; list: string; field: string };
}
interface Condition {
    all?: Condition[];
    any?: Condition[];
    parameter?: string;
    operator?: string;
    value?: AnyValue;
}
interface SectionDef {
    id: string;
    title: string;
    summary?: string;
    condition?: Condition | null;
    source?: { versionId: string };
}
interface Contract {
    instructions?: string;
    parameters?: ParameterDef[];
    sections?: SectionDef[];
}
interface DocSettings {
    contract: Contract;
    design?: Record<string, string | number | boolean>;
    deck?: Record<string, string>;
    sampleValues?: Record<string, AnyValue>;
    sectionOverrides?: Record<string, string>;
}
interface DraftState { settings: DocSettings; kind: string; visibility: string; versionId?: string; bodyHtml?: string; css?: string }
interface WorkspaceResult {
    message?: string;
    valid?: boolean;
    issues?: { message: string }[];
    sections?: { id: string; title: string; state: string; reason?: string }[];
    html?: string;
}
interface Proposal {
    html?: string;
    previewOnly?: boolean;
    validation?: WorkspaceResult;
    explanation?: string;
    suggestions?: { sectionId: string; choice: string; reason?: string }[];
    patch?: { settings?: DocSettings } & Record<string, unknown>;
    expectedVersionId?: string;
}
interface LibraryEntry { id: string; name: string }
interface UpdateEntry { sectionId?: string; name: string }
interface HistoryEntry { role: string; content: string | undefined }
const PRESETS: Record<string, Record<string, string | number>> = {neutral:{accent:'#334155',ink:'#172033',font:'sans',fontSize:11,lineHeight:1.5,margin:18},branded:{accent:'#d97706',ink:'#172033',font:'sans',fontSize:11,lineHeight:1.6,margin:18},formal:{accent:'#1e3a5f',ink:'#172033',font:'serif',fontSize:12,lineHeight:1.6,margin:22}};
/** A `#abc` colour as `#aabbcc`: what a colour input takes. */
const longHex = (v: string) => /^#[\da-f]{3}$/i.test(v) ? '#' + v.slice(1).split('').map(c => c + c).join('') : v;
/**
 * The value the Design tab shows: the document's own choice, else what the document gets without one
 * (the house style, or the base sheet). Mirrors designCss on the server: a neutral value under the
 * neutral preset is what older clients stored with every edit, not a choice.
 */
function designValue(design: DocSettings['design'], key: string, fallback: string | number) {
    const v = design?.[key];
    const preset = design?.preset && design.preset !== 'neutral';
    if (v === undefined || v === '' || (!preset && v === PRESETS.neutral[key])) return fallback;
    return v as string | number;
}
interface HouseLook { enabled?: boolean; accent?: string; ink?: string; font?: string; logoWidthMm?: number }
function readDraft(id: string): DraftState | null {
    try { return JSON.parse(sessionStorage.getItem(`document-settings-draft:${id}`) || 'null'); }
    catch { return null; }
}
interface ParameterProps {
    parameter: ParameterDef;
    problem?: KeyProblem | null;
    onChange: (next: ParameterDef) => void;
    onInsert?: (p: ParameterDef) => unknown;
    onDelete: React.MouseEventHandler<HTMLButtonElement>;
    nested?: boolean;
}

/** What is wrong with a field's key, in plain words; nothing when it is fine. */
function KeyHint({ problem }: { problem?: KeyProblem | null }) {
    const { t } = useTranslation();
    if (!problem) return null;
    const text = {
        missing: t('doc_editor.key_missing', 'Give it a key: the short name used in the document, like customer_name.'),
        unsafe: t('doc_editor.key_unsafe', 'Use only letters, digits, _ . and -, and start with a letter, a digit or _.'),
        duplicate: t('doc_editor.key_duplicate', 'Another item already uses this key. Choose a different one.'),
    }[problem];
    return <span role="alert" className="block text-xs font-normal text-[var(--error)]">{text}</span>;
}

function Parameter({ parameter:p, problem, onChange, onDelete, onInsert, nested=false }: ParameterProps) {
    const { t } = useTranslation(); const set = (key: string,value: unknown)=>onChange({...p,[key]:value});
    const fieldProblems = keyProblems(p.fields || []);
    return <details className="rounded-lg border border-[var(--border-subtle)] p-3" open={!p.key || !!problem}>
        <summary className="cursor-pointer text-sm font-medium">{p.label || p.key || t('documents.workspace.new_parameter', 'New parameter')} {p.required?'*':''}<span className="block text-xs font-normal text-[var(--text-muted)]">{p.summary || p.key}</span>{p.calculate && <span className="block text-xs font-normal text-[var(--text-muted)]">{t('doc_members.calculated_from', 'Worked out from {list}', { list: p.calculate.list })}</span>}{!p.instructions && !p.summary && <span className="block text-xs font-normal text-[var(--warning-ink)]">{t('documents.workspace.instructions_need_review', 'Instructions need review')}</span>}</summary>
        <div className="space-y-3 mt-3">
            {field(t('documents.workspace.parameter_key', 'Parameter key'),<input className={input} value={p.key} aria-invalid={!!problem} onChange={e=>set('key',e.target.value)}/>)}<KeyHint problem={problem}/>
            {field(t('documents.workspace.label', 'Label'),<input className={input} value={p.label || ''} onChange={e=>set('label',e.target.value)}/>)}
            {field(t('documents.workspace.type', 'Type'),<select className={input} value={p.type} disabled={!!p.calculate} onChange={e=>onChange({...p,type:e.target.value,...(e.target.value==='choice'?{options:['Option 1']}:{}),...(e.target.value==='list'?{fields:[]}: {})})}>{TYPES.filter(t=>!nested || (t!=='list' && t!=='image')).map(t=><option key={t}>{t}</option>)}</select>)}
            <label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={!!p.required} onChange={e=>set('required',e.target.checked)}/>{t('documents.workspace.required_when_applicable', 'Required when applicable')}</label>
            {field(t('documents.workspace.short_explanation', 'Short explanation'),<input className={input} value={p.summary || ''} onChange={e=>set('summary',e.target.value)}/>)}
            {field(t('documents.workspace.instructions_for_people_and_ai', 'Instructions for people and AI'),<textarea className={input} rows={3} value={p.instructions || ''} onChange={e=>set('instructions',e.target.value)}/>)}
            {p.type==='choice' && field(t('documents.workspace.choices_one_per_line', 'Choices (one per line)'),<textarea className={input} value={(p.options || []).join('\n')} onChange={e=>set('options',e.target.value.split('\n'))}/>)}
            {field(t('documents.workspace.example', 'Example'),<input className={input} value={typeof p.example==='object'?JSON.stringify(p.example):p.example ?? ''} onChange={e=>set('example',e.target.value)}/>)}
            {p.type!=='list' && p.type!=='image' && field(t('documents.workspace.default_optional', 'Default (optional)'),p.type==='boolean'?<select className={input} value={p.default===undefined?'':String(p.default)} onChange={e=>set('default',e.target.value===''?undefined:e.target.value==='true')}><option value="">—</option><option value="true">{t('documents.workspace.yes', 'Yes')}</option><option value="false">{t('documents.workspace.no', 'No')}</option></select>:<input className={input} type={p.type==='number'?'number':p.type==='date'?'date':'text'} value={(p.default ?? '') as string | number} onChange={e=>set('default',e.target.value===''?undefined:p.type==='number'?Number(e.target.value):e.target.value)}/>)}
            {p.type==='list' && <div className="space-y-2">{(p.fields || []).map((f,i)=><Parameter key={i} nested parameter={f} problem={fieldProblems[i]}onChange={next=>set('fields',p.fields?.map((x,j)=>j===i?next:x))} onDelete={()=>set('fields',p.fields?.filter((_,j)=>i!==j))}/>)}<button className={button} onClick={()=>set('fields',[...(p.fields || []),{key:'',type:'text',label:'',required:false}])}>{t('documents.workspace.add_list_field', 'Add list field')}</button></div>}
            <div className="flex gap-2">{onInsert && <button className={button} disabled={!p.key} onClick={()=>onInsert(p)}>{t('documents.workspace.insert_into_document', 'Insert into document')}</button>}<button className={button} onClick={onDelete} aria-label={t('documents.workspace.remove_parameter', 'Remove parameter')}><Trash2 size={14}/></button></div>
        </div>
    </details>;
}
interface RuleProps {
    rule: Condition | null | undefined;
    onChange: (next: Condition | null) => void;
    parameters: ParameterDef[];
    depth?: number;
}

function Rule({rule,onChange,parameters,depth=0}: RuleProps) {
    const { t } = useTranslation();
    const first = parameters[0];
    const newRule = () => ({parameter:first?.key || '',operator:'equals',value:first?.type==='boolean'?true:first?.type==='number'?0:''});
    if (!rule) return <div className="space-y-1">
        <button className={button} disabled={!first} onClick={()=>onChange({all:[newRule()]})}>{t('documents.workspace.add_condition', 'Add condition')}</button>
        {!first && <p className="text-xs text-[var(--text-muted)]">{t('doc_editor.condition_needs_value', 'A condition checks a value that gets filled in. Add one on the Parameters tab first.')}</p>}
    </div>;
    if (rule.all || rule.any) {
        const key = rule.all?'all':'any'; const rows = rule[key]; if (!rows) return null;
        return <div className="border-l-2 border-[var(--border-subtle)] pl-2 space-y-2">
            <select aria-label={t('documents.workspace.condition_group', 'Condition group')} className={input} value={key} onChange={e=>onChange({[e.target.value]:rows})}><option value="all">{t('documents.workspace.all_conditions', 'All conditions')}</option><option value="any">{t('documents.workspace.any_condition', 'Any condition')}</option></select>
            {rows.map((r,i)=><div key={i} className="space-y-1"><Rule rule={r} depth={depth+1} parameters={parameters} onChange={next=>{const changed=rows.flatMap((x,j)=>j===i?(next?[next]:[]):[x]);onChange(changed.length?{[key]:changed}:null);}}/><button className="text-xs underline" onClick={()=>onChange(rows.length===1?null:{[key]:rows.filter((_,j)=>i!==j)})}>{t('documents.workspace.remove_condition', 'Remove condition')}</button></div>)}
            <div className="flex gap-1"><button className={button} onClick={()=>onChange({[key]:[...rows,newRule()]})}>+ {t('documents.workspace.rule', 'Rule')}</button>{depth<4 && <button className={button} onClick={()=>onChange({[key]:[...rows,{all:[newRule()]}]})}>+ {t('documents.workspace.group', 'Group')}</button>}</div>
        </div>;
    }
    const p = parameters.find(x=>x.key===rule.parameter);
    return <div className="space-y-1"><select aria-label={t('documents.workspace.condition_parameter', 'Condition parameter')} className={input} value={rule.parameter} onChange={e=>{const next=parameters.find(x=>x.key===e.target.value);onChange({...rule,parameter:e.target.value,value:next?.type==='boolean'?true:next?.type==='number'?0:''});}}><option value="">{t('documents.workspace.choose_parameter', 'Choose parameter')}</option>{parameters.map(p=><option key={p.key} value={p.key}>{p.label || p.key}</option>)}</select><select aria-label={t('documents.workspace.comparison', 'Comparison')} className={input} value={rule.operator} onChange={e=>onChange({...rule,operator:e.target.value})}>{[['equals',t('documents.workspace.equals', 'Equals')],['not_equals',t('documents.workspace.does_not_equal', 'Does not equal')],['contains',t('documents.workspace.contains', 'Contains')],['greater_than',t('documents.workspace.greater_than', 'Greater than')],['less_than',t('documents.workspace.less_than', 'Less than')],['is_set',t('documents.workspace.is_set', 'Is set')]].map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>{rule.operator!=='is_set' && <ValueInput parameter={p || {type:'text'}} value={rule.value} onChange={value=>onChange({...rule,value})}/>}{ruleIncomplete(rule) && <p role="alert" className="text-xs text-[var(--error)]">{t('doc_editor.condition_pick_value', 'Choose what this condition checks.')}</p>}</div>;
}
interface ValueInputProps {
    parameter: Partial<ParameterDef>;
    onChange: (value: AnyValue) => void;
    value: AnyValue;
}

function ValueInput({parameter:p,value,onChange}: ValueInputProps) {
    const { t } = useTranslation();
    if (p.type==='boolean' || p.type==='choice') return <select className={input} value={value===undefined?'':String(value)} onChange={e=>onChange(e.target.value===''?undefined:p.type==='boolean'?e.target.value==='true':e.target.value)}><option value="">—</option>{(p.type==='boolean'?['true','false']:p.options || []).map(v=><option key={v} value={v}>{v==='true'?t('documents.workspace.yes', 'Yes'):v==='false'?t('documents.workspace.no', 'No'):v}</option>)}</select>;
    if (p.type==='image') return <ImageFieldInput value={value} onChange={v=>onChange(v)}/>;
    if (p.type==='list') {
        const items=Array.isArray(value)?value:[];
        return <div className="space-y-2">{items.map((item,i)=><div key={i} className="border rounded p-2 space-y-2">{(p.fields || []).map(f=>field(f.label || f.key,<ValueInput key={f.key} parameter={f} value={item[f.key]} onChange={v=>onChange(items.map((x,j)=>i===j?{...x,[f.key]:v}:x))}/>))}<button className={button} onClick={()=>onChange(items.filter((_,j)=>j!==i))}>{t('documents.workspace.remove_row', 'Remove row')}</button></div>)}<button className={button} onClick={()=>onChange([...items,{}])}>+ {t('documents.workspace.row', 'Row')}</button></div>;
    }
    return <input className={input} type={p.type==='number'?'number':p.type==='date'?'date':'text'} value={(value ?? '') as string | number} onChange={e=>onChange(e.target.value===''?undefined:p.type==='number'?Number(e.target.value):e.target.value)}/>;
}
/**
 * The Look tab of a presentation: the deck overrides on `settings.deck`, on
 * the shared form, with the house style fetched for fallbacks and the option
 * catalog. Every change is handed up as a draft so the canvas redraws the
 * slides live; the panel's Save button persists it like any other setting.
 */
const NO_DECK = Object.freeze({});
interface DeckLookTabProps {
    settings: DocSettings;
    setSettings: React.Dispatch<React.SetStateAction<DocSettings>>;
    onPreviewDraft?: (draft: { settings: { deck: Record<string, string> } }) => void;
    disabled: boolean;
}

function DeckLookTab({ settings, setSettings, onPreviewDraft, disabled }: DeckLookTabProps) {
    const { t } = useTranslation();
        const [house, setHouse] = useState<{ style: {}; deck: { presets: MegaItem[]; fonts: string[]; coverStyles: FeatureOption[]; tableStyles: FeatureOption[]; logoPlacements: FeatureOption[] } | null } | null>(null);
    const first = useRef(true);
    useEffect(() => {
        let alive = true;
        getHouseStyle().then((body) => { if (alive) setHouse(body); }).catch(() => { if (alive) setHouse({ style: {}, deck: null }); });
        return () => { alive = false; };
    }, []);
    // A stable empty object: a fresh `{}` per render would re-fire the effect
    // below on every render and redraw the slides for nothing.
    const deck = settings.deck || NO_DECK;
    const previewDeck = useEffectEvent(() => onPreviewDraft?.({ settings: { deck } }));
    useEffect(() => {
        // The stored look is already on screen; only a change redraws.
        if (first.current) { first.current = false; return; }
        previewDeck();
    }, [deck]);
    const setDeck = (key: string|number, value: unknown) => setSettings((s) => {
        const next = { ...(s.deck || {}) };
        if (value === undefined || value === null || value === '') delete next[key];
        else next[key] = value as string;
        return { ...s, deck: next };
    });
    return (
        <>
            <p className="text-xs text-[var(--text-muted)]">{t('documents.workspace.every_choice_here_applies_to_this', 'Every choice here applies to this presentation only; anything left on “House style” follows the organisation’s style. The slides redraw as you choose.')}</p>
            <DeckLookFields deck={deck} setDeck={setDeck} style={(house && house.style) || {}} options={house && house.deck} disabled={disabled} t={t} mode="document" testPrefix="document-deck" />
        </>
    );
}

interface DocumentWorkspacePanelProps {
    doc: StudioDocument;
    onSave: (patch: Record<string, unknown>) => Promise<unknown>;
    onInsert: (key: ParameterDef) => void;
    onSection: (id: string) => void;
    onBeforeAction: () => Promise<unknown> | void;
    onPreviewDraft?: (draft: { settings: { deck: Record<string, string> } }) => void;
    tab: string;
    onRefresh: () => void;
    /** The fill-in form saved through its own route: the editor takes the document as it is now. */
    onFillSynced?: (out: { versionId?: string | null }) => void;
    /** The passage of the document the person is filling in: the preview next to the form shows it. */
    onFillSpot?: (text: string) => void;
    /** More room for the form, where the screen has it. */
    wide?: boolean;
    /** Beside the document (default), over it (beside a chat), or over it on a small screen only. */
    placement?: PanelPlacement;
    /** The person fills the document in and did not open the template's tools: the form alone. */
    fillOnly?: boolean;
}

const DocumentWorkspacePanel = forwardRef(function DocumentWorkspacePanel({doc,tab,onSave,onInsert,onSection,onRefresh,onBeforeAction,onPreviewDraft,onFillSynced,onFillSpot,wide=false,placement='beside',fillOnly=false}: DocumentWorkspacePanelProps,ref) {
    const { t } = useTranslation();
    const isDeck = doc.docType === 'presentation';
    const currentSettings=()=>({...doc.settings,contract:doc.contract || doc.settings?.contract || {parameters:[],sections:[],instructions:''}});
    const [recovered,setRecovered]=useState<DraftState | null>(()=>readDraft(doc.id));
    const openedVersion=useRef(doc.versionId);
    const [settings,setSettings]=useState<DocSettings>(()=>recovered?.settings || currentSettings());
    const [busy,setBusy]=useState(false); const [error,setError]=useState('');
    const [history,setHistory]=useState<HistoryEntry[]>([]);
    const [result,setResult]=useState<WorkspaceResult | null>(null); const [message,setMessage]=useState(''); const [mode,setMode]=useState('design'); const [proposal,setProposal]=useState<Proposal | null>(null);
    const [library,setLibrary]=useState<LibraryEntry[]>([]); const [updates,setUpdates]=useState<UpdateEntry[]>([]); const [kind,setKind]=useState(recovered?.kind || doc.kind || 'document'); const [visibility,setVisibility]=useState(recovered?.visibility || doc.visibility || 'private');
    const contract=settings.contract; const parameters=contract.parameters || []; const sections=contract.sections || [];
    const problems=keyProblems(parameters);
    const readOnly=doc.editable===false;
    // The library place (type, sharing) is the owner's: the server refuses it from a project editor or a share.
    const ownsDocument=doc.deletable!==false;
    const setContract=(next: Partial<Contract>)=>setSettings(s=>({...s,contract:{...s.contract,...next}}));
    const setDesign=(key: string | number,value: string | number | boolean)=>setSettings(s=>({...s,design:{...s.design,[key]:value}}));
    const [houseLook,setHouseLook]=useState<HouseLook | null>(null);
    useEffect(()=>{
        if(tab!=='design' || isDeck) return;
        let alive=true;
        getHouseStyle().then((body: { style?: HouseLook })=>{if(alive) setHouseLook(body.style || {});}).catch(()=>{if(alive) setHouseLook({});});
        return ()=>{alive=false;};
    },[tab,isDeck]);
    // What the document looks like without a choice of its own: the house style, unless it opted out.
    const houseOn=!!houseLook?.enabled && (settings as { houseStyle?: boolean }).houseStyle!==false;
    const effective: Record<string, string | number>={accent:houseOn&&houseLook?.accent?longHex(houseLook.accent):'#1f2937',ink:houseOn&&houseLook?.ink?longHex(houseLook.ink):'#1a1d21',font:houseOn&&houseLook?.font||'sans',logoWidth:houseOn&&houseLook?.logoWidthMm||24};
    const action=async (fn: () => Promise<unknown>)=>{setBusy(true);setError('');try{await fn();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
    const savedState=useRef(JSON.stringify({settings:currentSettings(),kind:doc.kind || 'document',visibility:doc.visibility || 'private'}));
    const latestState=useRef<DraftState | null>(null);latestState.current={settings,kind,visibility};
    const saving=useRef<Promise<unknown> | null>(null);
    const acceptSettings=(next: DocSettings)=>{
        latestState.current={settings:next,kind,visibility};
        savedState.current=JSON.stringify({settings:next,kind,visibility});setSettings(next);setRecovered(null);
        try{sessionStorage.removeItem(`document-settings-draft:${doc.id}`);}catch (err) { logger.debug('memory copy remains', err); }
    };
    const save=async()=>{
        if(saving.current) await saving.current;
        const run=async()=>{
            let result;
            let expectedVersionId=recovered && recovered.versionId!==openedVersion.current ? recovered.versionId : undefined;
            while(JSON.stringify(latestState.current)!==savedState.current) {
                const snapshot=latestState.current;
                // The server refuses a field without a usable key or a rule that checks nothing: never send one.
                if(snapshot && !contractSavable(snapshot.settings.contract)) throw new Error(t('doc_editor.fix_marked_fields', 'Not saved yet: fix the fields marked in red first.'));
                result=await onSave({...snapshot,...(expectedVersionId?{expectedVersionId}:{})});
                savedState.current=JSON.stringify(snapshot);expectedVersionId=undefined;setRecovered(null);
            }
            try {sessionStorage.removeItem(`document-settings-draft:${doc.id}`);}catch (err) { logger.debug('memory draft remains', err); }
            return result;
        };
        saving.current=run();
        try{return await saving.current;}finally{saving.current=null;}
    };
    useImperativeHandle(ref,()=>({flush:save}));
    // Before the server works from the stored document (a copy, the library, a check, an update): the settings AND the typed text.
    const saveAll=async()=>{await save();await onBeforeAction();};
    const copyAsTemplate=<button className={button} onClick={()=>action(async()=>{if(!readOnly)await saveAll();const r=await documentRequest(`/${doc.id}/duplicate`,{kind:'template'});setResult({message:t('documents.workspace.template_saved', 'Template saved')+': '+r.document.name});})}>{t('documents.workspace.save_a_copy_as_template', 'Save a copy as template')}</button>;
    useEffect(()=>{
        if (JSON.stringify({settings,kind,visibility})!==savedState.current) {
            try {sessionStorage.setItem(`document-settings-draft:${doc.id}`,JSON.stringify({settings,kind,visibility,versionId:recovered?.versionId || doc.versionId,bodyHtml:doc.bodyHtml,css:doc.css}));}catch (err) { logger.debug('memory draft remains', err); }
        }
        const warn=(e: BeforeUnloadEvent)=>{if(JSON.stringify({settings,kind,visibility})!==savedState.current){e.preventDefault();e.returnValue='';}};
        window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn);
    },[settings,kind,visibility,doc.id,doc.bodyHtml,doc.css,doc.versionId,recovered?.versionId]);
    // What the fill-in form wrote (values, who filled what, requests, notes, the check) is the document's now:
    // this panel's copy of the settings takes it as saved, so its next save cannot put older values back.
    // AFTER the draft effect above, on purpose: in the commit that brings the new document that effect still
    // compares the old copy with the old baseline (equal: no draft is kept); then both move on together here.
    const fillSettings=doc.kind==='document'?doc.settings:undefined;
    useEffect(()=>{
        if(!fillSettings) return;
        const saved=JSON.parse(savedState.current) as DraftState;
        savedState.current=JSON.stringify({...saved,settings:adoptFillState(saved.settings,fillSettings)});
        setSettings(s=>adoptFillState(s,fillSettings));
    },[fillSettings]);
    useEffect(()=>{if(tab==='sections') {documentRequest('?kind=section&limit=200').then(r=>setLibrary(r.documents)).catch(e=>setError(e.message));documentRequest(`/${doc.id}/updates`).then(r=>setUpdates(r.updates || [])).catch(e=>setError(e.message));}},[tab,doc.id]);
    // A document's own form saves as it is typed and has the preview next to it: with no section to
    // switch on or off there is nothing left on this tab to save or to validate by hand.
    // Filling in (fillOnly: the person did not open the template's tools) is the form alone too: the sections follow their rules.
    const formOnly=tab==='preview' && doc.kind==='document' && (sections.length===0 || fillOnly);
    const frame=placement==='over'?'absolute inset-y-0 right-0 z-20 w-full max-w-80 shadow-xl':`w-full ${wide?'sm:w-80 lg:w-[26rem]':'sm:w-80'} shrink-0${placement==='over-narrow'?' max-sm:absolute max-sm:inset-0 max-sm:z-20':''}`;
    return <aside className={`${frame} min-h-0 overflow-y-auto border-l border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-4 space-y-4 text-[var(--text-primary)]`}>
        <h2 className="font-semibold">{({parameters:t('documents.workspace.parameters', 'Parameters'),sections:t('documents.workspace.sections', 'Sections'),design:isDeck?t('documents.workspace.look', 'Look'):t('documents.workspace.design', 'Design'),assistant:t('documents.workspace.ai_assistant', 'AI assistant'),preview:t('doc_editor.tab_fill_in', 'Fill in & preview')})[tab]}</h2>
        {error && <p role="alert" className="text-sm bg-red-500/10 p-2 rounded">{error}</p>}
        {recovered && <div className="text-xs bg-[var(--warning)]/10 p-3 rounded space-y-2"><p>{t('documents.workspace.unsaved_settings_recovered_review', 'Unsaved settings recovered. Review them before saving.')}</p>
            <button className={button} onClick={()=>action(async()=>{const r=await documentRequest('',{name:t('doc_editor.recovered_name', '{name} (recovered)', {name:doc.name}),kind:'document',docType:doc.docType,bodyHtml:recovered.bodyHtml || doc.bodyHtml,css:recovered.css || doc.css,settings});setResult({message:t('documents.workspace.recovered_copy_saved', 'Recovered copy saved')+': '+r.document.name});})}>{t('documents.workspace.save_recovered_copy', 'Save recovered copy')}</button>
            <button className={button} onClick={()=>{const next=currentSettings();setSettings(next);setKind(doc.kind || 'document');setVisibility(doc.visibility || 'private');savedState.current=JSON.stringify({settings:next,kind:doc.kind || 'document',visibility:doc.visibility || 'private'});setRecovered(null);try{sessionStorage.removeItem(`document-settings-draft:${doc.id}`);}catch (err) { logger.debug('unavailable', err); }}}>{t('documents.workspace.discard_recovered_changes', 'Discard recovered changes')}</button>
        </div>}
        <fieldset disabled={busy || readOnly} className="space-y-4 min-w-0">
        {tab==='parameters' && <>
            {field(t('documents.workspace.document_instructions', 'Document instructions'),<textarea className={input} rows={4} value={contract.instructions || ''} onChange={e=>setContract({instructions:e.target.value})}/>)}
            {parameters.map((p,i)=><Parameter key={i} parameter={p} problem={problems[i]} onChange={next=>setContract({parameters:parameters.map((x,j)=>j===i?next:x)})} onDelete={()=>setContract({parameters:parameters.filter((_,j)=>i!==j)})} onInsert={isDeck?undefined:key=>action(async()=>{await save();onInsert(key);})}/>)}
            <button className={button} onClick={()=>setContract({parameters:[...parameters,{key:'',type:'text',label:'',summary:'',instructions:'',required:false}]})}><Plus size={14} className="inline"/> {t('documents.workspace.add_parameter', 'Add parameter')}</button>
            {ownsDocument && field(t('documents.workspace.library_type', 'Library type'),<select className={input} value={kind} onChange={e=>{setKind(e.target.value);if(e.target.value==='document')setVisibility('private');}}><option value="document">{isDeck?t('documents.workspace.presentation', 'Presentation'):t('documents.workspace.document', 'Document')}</option><option value="template">{t('documents.workspace.template', 'Template')}</option>{!isDeck && <option value="section">{t('documents.workspace.reusable_section', 'Reusable section')}</option>}</select>)}
            {ownsDocument && kind!=='document' && field(t('documents.workspace.visibility', 'Visibility'),<select className={input} value={visibility} onChange={e=>setVisibility(e.target.value)}><option value="private">{t('documents.workspace.private', 'Private')}</option><option value="team">{t('documents.workspace.team_library', 'Team library')}</option></select>)}
            {!readOnly && copyAsTemplate}
        </>}
        {tab==='sections' && <>
            <p className="text-xs text-[var(--text-muted)]">{t('documents.workspace.choose_when_each_section_applies', 'Choose when each section applies. Unknown customer data needs input before a final PDF.')}</p>
            {sections.map((s,i)=><details key={s.id} className="border rounded-lg p-3"><summary className="cursor-pointer text-sm font-medium">{s.title}</summary><div className="space-y-3 mt-3"><button className={button} onClick={()=>onSection(s.id)}>{t('documents.workspace.find_in_document', 'Find in document')}</button>{field(t('documents.workspace.title', 'Title'),<input className={input} value={s.title} onChange={e=>setContract({sections:sections.map((x,j)=>i===j?{...x,title:e.target.value}:x)})}/>)}{field(t('documents.workspace.summary', 'Summary'),<textarea className={input} value={s.summary || ''} onChange={e=>setContract({sections:sections.map((x,j)=>i===j?{...x,summary:e.target.value}:x)})}/>)}<Rule rule={s.condition} parameters={parameters} onChange={condition=>setContract({sections:sections.map((x,j)=>i===j?{...x,condition}:x)})}/><button className={button} onClick={()=>action(async()=>{await saveAll();await documentRequest(`/${doc.id}/sections/${s.id}/save`,{});setResult({message:t('documents.workspace.section_saved_to_your_library', 'Section saved to your library')});})}>{t('documents.workspace.save_to_section_library', 'Save to section library')}</button>{s.source && <p className="text-xs">{t('documents.workspace.linked_revision', 'Linked revision')}: {s.source.versionId.slice(0,8)}</p>}</div></details>)}
            <button className={button} onClick={()=>action(async()=>{await onBeforeAction();const current=(await documentRequest(`/${doc.id}`)).document;const id='section-'+crypto.randomUUID();const next={...settings,contract:{...contract,sections:[...sections,{id,title:t('documents.workspace.new_section', 'New section'),summary:'',condition:null}]}};await onSave({settings:next,bodyHtml:current.bodyHtml+`<section data-doc-section="${id}"><h2>${t('documents.workspace.new_section', 'New section')}</h2><p>${t('documents.workspace.write_your_content_here', 'Write your content here.')}</p></section>`});acceptSettings(next);})}>{t('documents.workspace.add_section', 'Add section')}</button>
            {field(t('documents.workspace.insert_reusable_content', 'Insert reusable content'),<select className={input} value="" onChange={e=>{const sourceId=e.target.value;if(sourceId)action(async()=>{await save();await onBeforeAction();const latest=await documentRequest(`/${doc.id}`);const out=await documentRequest(`/${doc.id}/insert-section`,{sourceId,expectedVersionId:latest.document.versionId});acceptSettings({...out.document.settings,contract:out.document.contract || out.document.settings.contract});onRefresh();});}}><option value="">{t('documents.workspace.choose_section', 'Choose section…')}</option>{library.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>)}
            {updates.map(u=><div className="rounded border p-3 space-y-2" key={u.sectionId || 'template'}><p className="text-sm">{t('documents.workspace.update_available', 'Update available')}: {u.name}</p><button className={button} onClick={()=>action(async()=>{await saveAll();const r=await documentRequest(`/${doc.id}/review-update`,{sectionId:u.sectionId});setProposal(r);})}>{t('documents.workspace.review_changes', 'Review changes')}</button></div>)}
        </>}
        {tab==='design' && isDeck && <DeckLookTab settings={settings} setSettings={setSettings} onPreviewDraft={onPreviewDraft} disabled={busy || doc.editable===false}/>}
        {tab==='design' && !isDeck && <>
            {field(t('documents.workspace.preset', 'Preset'),<select className={input} value={(settings.design?.preset || 'neutral') as string} onChange={e=>setSettings(s=>({...s,design:e.target.value==='neutral'?{preset:'neutral'}:{...PRESETS[e.target.value],preset:e.target.value}}))}>{Object.keys(PRESETS).map(k=><option key={k}>{k}</option>)}</select>)}
            {['accent','ink'].map(k=>field(k==='accent'?t('documents.workspace.accent_color', 'Accent color'):t('documents.workspace.text_color', 'Text color'),<input key={k} className={input+' h-10'} type="color" value={longHex(String(designValue(settings.design,k,effective[k])))} onChange={e=>setDesign(k,e.target.value)}/>))}
            {field(t('documents.workspace.font', 'Font'),<select className={input} value={designValue(settings.design,'font',effective.font)} onChange={e=>setDesign('font',e.target.value)}><option value="sans">{t('documents.workspace.font_sans', 'Sans serif')}</option><option value="serif">{t('documents.workspace.font_serif', 'Serif')}</option><option value="mono">{t('documents.workspace.font_mono', 'Monospace')}</option></select>)}
            {[['fontSize',t('documents.workspace.font_size', 'Font size'),8,24,1,11],['lineHeight',t('documents.workspace.line_spacing', 'Line spacing'),1,2.5,0.1,1.5],['margin',t('documents.workspace.page_margins_mm', 'Page margins (mm)'),0,40,1,18],['logoWidth',t('documents.workspace.logo_width_mm', 'Logo width (mm)'),10,80,1,24]].map(([key,label,min,max,step,fallback])=>field(label,<input key={key} className={input} type="number" min={min} max={max} step={step} value={key==='logoWidth'?designValue(settings.design,key,effective.logoWidth):(settings.design?.[key] ?? fallback) as string | number} onChange={e=>setDesign(key,Number(e.target.value))}/>))}
            {field(t('documents.workspace.paper_size', 'Paper size'),<select className={input} value={(settings.design?.pageSize || 'A4') as string} onChange={e=>setDesign('pageSize',e.target.value)}><option>A4</option><option>Letter</option></select>)}
            {field(t('documents.workspace.logo_position', 'Logo position'),<select className={input} value={(settings.design?.logoPosition || 'left') as string} onChange={e=>setDesign('logoPosition',e.target.value)}>{['left','center','right'].map(x=><option key={x}>{x}</option>)}</select>)}
            {['showHeader','showFooter'].map(key=><label className="flex gap-2 text-sm" key={key}><input type="checkbox" checked={(settings.design?.[key] as boolean | undefined)!==false} onChange={e=>setDesign(key,e.target.checked)}/>{key==='showHeader'?t('documents.workspace.show_header', 'Show header'):t('documents.workspace.show_footer', 'Show footer')}</label>)}
            <button className={button} onClick={()=>action(async()=>{await onBeforeAction();setProposal(await documentRequest(`/${doc.id}/preview-changes`,{design:settings.design}));})}>{t('documents.workspace.preview_design_changes', 'Preview design changes')}</button>
            <p className="text-xs text-[var(--text-muted)]">{t('documents.workspace.for_custom_layouts_ask_the_ai', 'For custom layouts, ask the AI assistant to convert the stylesheet to these controls. Review the preview before applying.')}</p>
        </>}
        {tab==='preview' && <>
            {doc.kind!=='document' && <p className="text-xs">{t('documents.workspace.sample_data_is_used_only_for_this', 'Sample data is used only for this preview and is never saved to a shared template.')}</p>}
            {/* A document is filled in with the form every place shows (the chat, a project's team chat, here): saved as it is typed, checked by the assistant, and in a project filled in together. A template only takes sample data for its preview. */}
            {doc.kind==='document'
                ? <DocumentFillPanel documentId={doc.id} place="editor" onSynced={onFillSynced} onSpot={onFillSpot}/>
                : parameters.filter(p=>!p.calculate).map(p=><div key={p.key}>{field((p.label || p.key)+(p.required?' *':''),<ValueInput parameter={p} value={settings.sampleValues?.[p.key]} onChange={v=>setSettings(s=>({...s,sampleValues:{...s.sampleValues,[p.key]:v}}))}/>)}<p className="text-xs text-[var(--text-muted)] mt-1">{p.summary}</p>{p.instructions && <details className="text-xs mt-1"><summary>{t('documents.workspace.instructions', 'Instructions')}</summary>{p.instructions}</details>}</div>)}
            {!formOnly && sections.map(s=>field(s.title,<select key={s.id} className={input} value={settings.sectionOverrides?.[s.id] || 'automatic'} onChange={e=>setSettings(x=>({...x,sectionOverrides:{...x.sectionOverrides,[s.id]:e.target.value}}))}><option value="automatic">{t('documents.workspace.automatic_rules', 'Automatic (rules)')}</option><option value="include">{t('documents.workspace.include', 'Include')}</option><option value="exclude">{t('documents.workspace.exclude', 'Exclude')}</option></select>))}
            {!formOnly && <button className={button} onClick={()=>action(async()=>{await saveAll();setResult(await documentRequest(`/${doc.id}/validate`,{values:settings.sampleValues,sectionOverrides:settings.sectionOverrides}));})}>{t('documents.workspace.validate_preview', 'Validate & preview')}</button>}
        </>}
        {tab==='assistant' && <>
            {history.map((m,i)=><p key={i} className={'text-sm p-2 rounded '+(m.role==='user'?'bg-[var(--bg-tertiary)]':'')}>{m.content}</p>)}
            {field(t('documents.workspace.what_would_you_like_to_change', 'What would you like to change?'),<textarea className={input} rows={5} value={message} onChange={e=>setMessage(e.target.value)} placeholder={t('documents.workspace.make_this_more_professional_with_a', 'Make this more professional, with a clear cover and compact tables…')}/>)}
            <select className={input} value={mode} onChange={e=>setMode(e.target.value)} aria-label={t('documents.workspace.assistant_mode', 'Assistant mode')}><option value="design">{isDeck?t('documents.workspace.look_only', 'Look only'):t('documents.workspace.design_only', 'Design only')}</option><option value="content">{isDeck?t('documents.workspace.slides_and_outline', 'Slides and outline'):t('documents.workspace.content_and_template', 'Content and template')}</option>{!isDeck && <option value="applicability">{t('documents.workspace.suggest_applicable_sections', 'Suggest applicable sections')}</option>}</select>
            <button className={button} disabled={!message.trim() || busy} onClick={()=>action(async()=>{await save();await onBeforeAction();const next=await documentRequest(`/${doc.id}/ai-proposal`,{message,mode,values:settings.sampleValues,history});setProposal(next);setHistory(h=>[...h,{role:'user',content:message},{role:'assistant',content:next.explanation}]);setMessage('');})}>{t('documents.workspace.prepare_a_proposal', 'Prepare a proposal')}</button>
        </>}
        {tab!=='assistant' && !formOnly && <button className={button+' w-full font-semibold'} onClick={()=>action(save)}>{busy?<Loader2 size={15} className="animate-spin mx-auto"/>:t('documents.workspace.save_changes', 'Save changes')}</button>}
        </fieldset>
        {/* Copying is open to everyone who may read the document, so a reader keeps this one action. */}
        {readOnly && tab==='parameters' && <fieldset disabled={busy}>{copyAsTemplate}</fieldset>}
        {result &&<div className="space-y-2"><p role="status" className="text-sm font-medium">{result.message || (result.valid?t('documents.workspace.ready_to_generate', 'Ready to generate'):t('documents.workspace.draft_input_required', 'Draft — input required'))}</p>{result.issues?.map((issue,i)=><p key={i} className="text-xs text-red-600">{issue.message}</p>)}{result.sections?.map(s=><p key={s.id} className="text-xs"><strong>{s.title}: {({included:t('documents.workspace.included', 'Included'),excluded:t('documents.workspace.excluded', 'Excluded'),unresolved:t('documents.workspace.needs_input', 'Needs input')})[s.state]}</strong><br/>{s.reason}</p>)}{result.html && <button className={button} onClick={()=>setProposal({html:result.html,previewOnly:true,validation:result,explanation:result.valid?t('documents.workspace.customer_preview', 'Customer preview'):t('documents.workspace.draft_input_required', 'Draft — input required')})}>{t('documents.workspace.open_preview', 'Open preview')}</button>}</div>}
        {proposal && <Modal open onClose={()=>setProposal(null)} title={t('documents.workspace.review_proposal', 'Review proposal')} size="xl"><div className="space-y-3"><p className="font-medium">{proposal.explanation}</p>{proposal.html && <iframe title={t('documents.workspace.proposed_document', 'Proposed document')} sandbox={isDeck?'allow-scripts':''} srcDoc={proposal.html} className="w-full h-[55vh] border rounded"/>}{proposal.suggestions?.map(s=><p key={s.sectionId} className="text-sm">{s.sectionId}: {s.choice} — {s.reason}</p>)}{proposal.validation?.issues?.map((i,n)=><p className="text-xs text-red-600" key={n}>{i.message}</p>)}<div className="flex gap-2"><button className={button} onClick={()=>setProposal(null)}>{t('documents.workspace.close', 'Close')}</button>{!proposal.previewOnly && <button className={button} disabled={busy} onClick={()=>action(async()=>{const patch={...proposal.patch};if(proposal.suggestions?.length)patch.settings={...(patch.settings || settings),sectionOverrides:{...settings.sectionOverrides,...Object.fromEntries(proposal.suggestions.map(s=>[s.sectionId,s.choice]))}};await onSave({...patch,expectedVersionId:proposal.expectedVersionId,summary:'Applied reviewed proposal'});if(patch.settings)acceptSettings(patch.settings);setProposal(null);setUpdates([]);})}>{t('documents.workspace.apply_reviewed_changes', 'Apply reviewed changes')}</button>}</div></div></Modal>}
    </aside>;
});
export default DocumentWorkspacePanel;
