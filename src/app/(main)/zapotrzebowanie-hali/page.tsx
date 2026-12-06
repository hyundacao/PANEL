'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, ChevronDown, ClipboardList, Factory, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useUiStore } from '@/lib/store/ui';
import { canSeeTab } from '@/lib/auth/access';
import { getWarsawProductionPlanDate } from '@/lib/utils/productionPlanDate';
import type { DispatcherPlan, ShiftRow, StationJob } from '@/lib/planowanie-zapotrzebowania/shiftDemand';
import { useShiftNotebook } from '@/lib/planowanie-zapotrzebowania/useShiftNotebook';
import { SHIFT_NOTE_TTL } from '@/lib/planowanie-zapotrzebowania/shiftNotebook';

const number=new Intl.NumberFormat('pl-PL',{maximumFractionDigits:4});
const shifts=['I','II','III'];
const hallName=(h:string)=>h === 'hala-1' ? 'Hala 1' : h === 'hala-2' ? 'Hala 2' : h || 'Bez przypisanej hali';
const control='min-h-11 rounded-md border border-border bg-bg px-3 text-sm text-title';
const icon=control+' inline-flex min-w-11 items-center justify-center';
const command=control+' inline-flex items-center justify-center gap-2 font-semibold';
function currentShift(now:Date) {
  const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Warsaw',hour:'2-digit',hourCycle:'h23'}).format(now));
  const date=getWarsawProductionPlanDate(now);
  return { shift:hour<6 || hour>=22 ? 2 : hour<14 ? 0 : 1,
    date:hour<6 ? new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10) : date };
}

export default function Page() {
  const user=useUiStore(s=>s.user);
  if (!user) return null;
  if (!canSeeTab(user, 'ZAPOTRZEBOWANIE_HALI', 'zapotrzebowanie-hali')) return <p>Brak dostępu do widoku rozdzielcy.</p>;
  return <Dispatcher key={user.id} userId={user.id}/>;
}

function Dispatcher({userId}:{userId:string}) {
  const [initial]=useState(()=>currentShift(new Date()));
  const [date,setDate]=useState(initial.date);
  const [shift,setShift]=useState(initial.shift);
  const [source,setSource]=useState('');
  const [hall,setHall]=useState('');
  const [tab,setTab]=useState<'plan'|'notes'>('plan');
  const [attempt,refresh]=useState(0);
  const [data,setData]=useState<DispatcherPlan|null>(null);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState('');
  const [custom,setCustom]=useState('');
  const {book,change,volatile}=useShiftNotebook(userId);
  useEffect(()=>{
    const controller=new AbortController();
    setBusy(true); setError('');
    const params=new URLSearchParams({date}); if(source) params.set('source',source);
    (async()=>{
      try {
        const response=await fetch('/api/zapotrzebowanie-hali?'+params,{signal:controller.signal,cache:'no-store'});
        if(!response.ok) {
          if ([401,403].includes(response.status)) setData(null);
          throw new Error(response.status===403 ? 'Brak dostępu.' : response.status===401 ? 'Sesja wygasła.' : 'Nie udało się odczytać planu.');
        }
        const result:DispatcherPlan=await response.json();
        if(result.userId!==userId) throw new Error('Zmieniono użytkownika. Otwórz widok ponownie.');
        if(!controller.signal.aborted) setData(result);
      } catch(e) { if(!controller.signal.aborted) setError(e instanceof TypeError ? 'Brak połączenia z serwerem.' : (e as Error).message); }
      finally { if(!controller.signal.aborted) setBusy(false); }
    })();
    return ()=>controller.abort();
  },[date,source,attempt,userId]);
  const notes=book?.notes ?? [];
  const jobs=data?.jobs ?? [];
  const halls=[...new Set(jobs.map(j=>j.hall))];
  const activeHall=halls.includes(hall) ? hall : halls[0];
  const visible=jobs.filter(j=>j.hall===activeHall && (j.output[shift]>0 || !!j.warning));
  const stations=[...new Set(visible.map(j=>j.station))];
  const noteId=(j:StationJob,r:ShiftRow)=>JSON.stringify([date,data?.source,shift,j.hall,j.station,j.id,r.code,r.name,r.unit]);
  const add=(id:string,name:string,place:string)=>change(rows=>rows.some(r=>r.id===id) ? rows : [...rows,{id,name,place,detail:'',done:false}]);
  return <main className="mx-auto w-full max-w-4xl space-y-4 pb-10">
    <Link href="/magazyny" className="inline-flex min-h-11 items-center gap-2 text-sm text-dim"><ArrowLeft size={16}/>Wybór modułu</Link>
    <header><p className="text-sm font-semibold text-[var(--brand)]">Rozdzielca zmianowy</p><h1 className="text-2xl font-bold text-title">Zapotrzebowanie hali</h1></header>
    <nav aria-label="Widok rozdzielcy" className="flex flex-wrap gap-2 border-b border-border pb-3">{(['plan','notes'] as const).map(t=><button type="button" key={t} aria-pressed={tab===t} className={command+(tab===t?' border-[var(--brand)]':'')} onClick={()=>setTab(t)}>{t==='plan'?<Factory size={17}/>:<ClipboardList size={17}/>} {t==='plan'?'Stanowiska':'Moja lista ('+notes.filter(n=>!n.done).length+')'}</button>)}</nav>
    {volatile && <p role="alert">Telefon nie pozwala zapisać listy. Jest dostępna tylko do zamknięcia tej strony.</p>}
    {tab==='notes' ? <section className="space-y-3">
      {book && <p className="text-sm text-dim">Lista wygasa o {new Date(book.started+SHIFT_NOTE_TTL).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})}.</p>}
      <form className="flex gap-2" onSubmit={e=>{e.preventDefault(); if(custom.trim()){add('note:'+Date.now(),custom.trim(),'Wpis własny'); setCustom('');}}}>
        <input aria-label="Własna pozycja" className={control+' min-w-0 flex-1'} placeholder="Własna pozycja, np. paleta EURO" maxLength={180} value={custom} onChange={e=>setCustom(e.target.value)}/>
        <button className={icon} type="submit" disabled={!custom.trim()} aria-label="Dodaj własną pozycję" title="Dodaj własną pozycję"><Plus size={19}/></button>
      </form>
      {!notes.length && <p className="py-4 text-dim">Lista jest pusta.</p>}
      <ul className="divide-y divide-border">{notes.map(n=><li key={n.id} className="py-3">
        <div className="flex items-start gap-2"><label className="flex min-h-11 min-w-0 flex-1 items-start gap-3"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={n.done} onChange={()=>change(rs=>rs.map(x=>x.id===n.id?{...x,done:!x.done}:x))}/><span className="min-w-0 break-words"><strong className={n.done?'text-dim line-through':'text-title'}>{n.name}</strong><small className="block text-dim">{n.place}</small></span></label>
        <button className={icon} aria-label={'Usuń: '+n.name} title="Usuń pozycję" onClick={()=>change(rs=>rs.filter(x=>x.id!==n.id))}><Trash2 size={16}/></button></div>
        <input className={control+' mt-1 w-full'} aria-label={'Ilość lub uwaga: '+n.name} maxLength={250} placeholder="Ilość do przywiezienia lub uwaga" value={n.detail} onChange={e=>{const detail=e.target.value;change(rs=>rs.map(x=>x.id===n.id?{...x,detail}:x));}}/>
      </li>)}</ul>
      {!!notes.length && <button className={command} onClick={()=>{if(window.confirm('Wyczyścić całą listę na tym telefonie?')) change(()=>[]);}}><Trash2 size={16}/>Wyczyść listę</button>}
    </section> : <section className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs text-dim">Data planu<input type="date" className={control} value={date} onChange={e=>{if(e.target.value){setDate(e.target.value);setSource('');setData(null);setBusy(true);}}}/></label>
        <fieldset><legend className="mb-1 text-xs text-dim">Zmiana</legend><div className="flex gap-1">{shifts.map((s,i)=><button key={s} aria-label={'Zmiana '+s} aria-pressed={shift===i} className={icon+(shift===i?' border-[var(--brand)] text-[var(--brand)]':'')} onClick={()=>setShift(i)}>{s}</button>)}</div></fieldset>
        <button className={icon} disabled={busy} onClick={()=>refresh(v=>v+1)} title="Odśwież plan" aria-label="Odśwież plan"><RefreshCw size={17}/></button>
      </div>
      {(data?.sources.length ?? 0)>1 && <label className="grid gap-1 text-xs text-dim">Plan produkcyjny<select className={control+' w-full'} value={data?.source||''} onChange={e=>{setSource(e.target.value);setData(null);setBusy(true);}}><option value="">Wybierz plan</option>{data?.sources.map(s=><option key={s.id} value={s.id}>{s.name} · {new Date(s.updated).toLocaleString('pl-PL')}</option>)}</select></label>}
      {busy && <p role="status">Wczytywanie planu…</p>}{error && <p role="alert">{error} {data?.source?'Pozostał ostatnio wczytany widok.':''}</p>}
      {!busy && data && !data.sources.length && <p>Brak zapisanego planu na ten dzień.</p>}
      {data?.source && <><label className="grid max-w-md gap-1 text-xs text-dim">Hala<select className={control} value={activeHall ?? ''} onChange={e=>setHall(e.target.value)}>{halls.map(h=><option key={h} value={h}>{hallName(h)}</option>)}</select></label>
      <p className="text-sm text-dim">Potrzeby według normy na zmianę, przed odjęciem tego, co już stoi na hali.</p>
      {!stations.length && <p>Brak pozycji na tę zmianę.</p>}
      <div className="divide-y divide-border border-y border-border">{stations.map(s=><details key={JSON.stringify([activeHall,s])} className="group py-1">
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 font-semibold"><Factory size={18} className="text-[var(--brand)]"/><span className="flex-1">{s}</span><ChevronDown size={18} className="group-open:rotate-180"/></summary>
        {visible.filter(j=>j.station===s).map(j=><article className="mb-4 border-l-2 border-border pl-3" key={j.id}>
          <h2 className="break-words font-bold text-title">{j.name}</h2><p className="break-words text-xs text-dim">{[j.code,j.label].filter(Boolean).join(' · ')}</p>
          {j.output[shift]>0 && <p className="mt-1 text-sm">Produkcja na zmianę: <strong>{number.format(j.output[shift])} szt.</strong></p>}
          {j.warning && <p className="my-2 text-sm text-amber-400">{j.warning}</p>}
          <ul className="divide-y divide-border">{j.materials.filter(r=>r.amounts[shift]>0).map(r=>{const id=noteId(j,r);const selected=notes.some(n=>n.id===id);return <li key={id} className="flex items-center gap-2 py-2">
            <div className="min-w-0 flex-1"><span className="block break-words font-semibold">{r.name}</span><small className="text-dim">{r.code}</small></div>
            <strong className="shrink-0 text-sm">{number.format(r.amounts[shift])} {r.unit}</strong>
            <button type="button" className={icon} disabled={selected} aria-label={(selected?'Na liście: ':'Dodaj do listy: ')+r.name} title={selected?'Na liście':'Dodaj do listy'} onClick={()=>add(id,r.name,hallName(j.hall)+' · '+s+' · '+j.name)}>{selected?<Check size={18}/>:<Plus size={18}/>}</button>
          </li>;})}</ul></article>)}</details>)}</div></>}
    </section>}
  </main>;
}
