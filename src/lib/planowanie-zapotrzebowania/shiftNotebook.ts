export const SHIFT_NOTE_TTL = 8 * 60 * 60 * 1000;
export type ShiftNote = { id:string; place:string; name:string; detail:string; done:boolean };
export type Notebook = { started:number; notes:ShiftNote[] };
export const bookKey = (userId:string) => 'dispatcher:notes:v1:' + userId;
export function readBook(raw:string | null, now:number): Notebook | null {
  try {
    const b = JSON.parse(raw || 'null');
    if (!b || !Number.isFinite(b.started) || b.started > now || now >= b.started + SHIFT_NOTE_TTL || !Array.isArray(b.notes)) return null;
    if (!b.notes.every((v: ShiftNote) => v && typeof v.done === 'boolean' && [v.id,v.place,v.name,v.detail].every(s => typeof s === 'string'))) return null;
    return { started:b.started, notes:b.notes };
  } catch { return null; }
}
export function editBook(b:Notebook|null, now:number, change:(rows:ShiftNote[])=>ShiftNote[]): Notebook|null {
  const live = b && b.started <= now && now < b.started + SHIFT_NOTE_TTL ? b : null;
  const notes = change(live?.notes ?? []);
  return notes.length ? { started:live?.started ?? now, notes } : null;
}
