'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { bookKey, editBook, readBook, SHIFT_NOTE_TTL, type Notebook, type ShiftNote } from './shiftNotebook';

export function useShiftNotebook(userId:string) {
  const key = bookKey(userId);
  const [book,setBook] = useState<Notebook|null>(null);
  const [volatile,setVolatile] = useState(false);
  const memory = useRef<Notebook|null>(null);
  const latest = useCallback(() => {
    const now = Date.now();
    try {
      const raw = localStorage.getItem(key);
      const b = readBook(raw,now);
      if (raw && !b) localStorage.removeItem(key);
      if (!volatile) return b;
    } catch { /* Continue in memory when the browser denies storage. */ }
    const b = memory.current;
    return b && now < b.started + SHIFT_NOTE_TTL ? b : null;
  },[key,volatile]);
  const sync = useCallback(() => { const b=latest(); memory.current=b; setBook(b); },[latest]);
  useEffect(() => {
    sync();
    const onStorage = (e:StorageEvent) => { if (!e.key || e.key===key) sync(); };
    window.addEventListener('focus',sync);
    window.addEventListener('storage',onStorage);
    document.addEventListener('visibilitychange',sync);
    return () => { window.removeEventListener('focus',sync); window.removeEventListener('storage',onStorage); document.removeEventListener('visibilitychange',sync); };
  },[key,sync]);
  useEffect(() => {
    if (!book) return;
    const t = window.setTimeout(sync,Math.max(0,book.started+SHIFT_NOTE_TTL-Date.now()));
    return () => window.clearTimeout(t);
  },[book,sync]);
  const change = (f:(notes:ShiftNote[])=>ShiftNote[]) => {
    const b = editBook(latest(),Date.now(),f);
    memory.current=b; setBook(b);
    try { if (b) localStorage.setItem(key,JSON.stringify(b)); else localStorage.removeItem(key); setVolatile(false); }
    catch { setVolatile(true); }
  };
  return {book,change,volatile};
}
