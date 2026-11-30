export function startPersonalTasksPolling(load: (quiet: boolean) => Promise<void>, busy: () => boolean,
  doc: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> = document,
  win: Pick<Window, 'setInterval' | 'clearInterval' | 'addEventListener' | 'removeEventListener'> = window) {
  let active = true;
  let first = true;
  let pending = false;
  const refresh = async () => {
    if (!active || pending || busy() || doc.visibilityState !== 'visible') return;
    pending = true;
    try { await load(!first); } finally { first = false; pending = false; }
  };
  void refresh();
  const timer = win.setInterval(refresh, 30_000);
  win.addEventListener('focus', refresh);
  doc.addEventListener('visibilitychange', refresh);
  return () => {
    active = false;
    win.clearInterval(timer);
    win.removeEventListener('focus', refresh);
    doc.removeEventListener('visibilitychange', refresh);
  };
}
