import test from 'node:test';
import assert from 'node:assert/strict';
import { inventoryCalendar, readInventoryComparisons } from './originalInventoryReadWindow.ts';

test('local midnight bounds include the whole day on both Warsaw clock changes', () => {
  const cal = inventoryCalendar('Europe/Warsaw');
  for (const [day, start, end, hours] of [
    ['2026-03-29','2026-03-28T23:00:00.000Z','2026-03-29T22:00:00.000Z',23],
    ['2026-10-25','2026-10-24T22:00:00.000Z','2026-10-25T23:00:00.000Z',25],
    ['2026-12-01','2026-11-30T23:00:00.000Z','2026-12-01T23:00:00.000Z',24]
  ]) {
    assert.equal(cal.start(day), start);
    assert.equal(cal.start(cal.shift(day, 1)), end);
    assert.equal((Date.parse(end)-Date.parse(start))/3_600_000, hours);
    assert.equal(cal.key(Date.parse(end)-1), day);
    assert.notEqual(cal.key(end), day);
  }
  assert.equal(inventoryCalendar('America/New_York').start('2026-12-01'), '2026-12-01T05:00:00.000Z');
  assert.throws(() => cal.start('2026-02-31'));
});

const scope = { dateKey:'2026-12-01', timeZone:'Europe/Warsaw', keys:['karton'],
  siloNames:[['S','Karton']], siloEntryIds:[['generated','S']] };
const cutoff = '2026-10-01T00:00:00.000Z';
const makeRow = (day, qty, overrides = {}) => ({ at:day+'T06:00:00.000Z', name:'Karton',
  qty, unit:'szt.', source_id:null, id:'row', ...overrides });
const run = async (rows, limit, overrides = {}) => {
  const calls = [];
  const within = (lo, hi) => rows.filter(r => r.at >= lo && r.at < hi).sort((a,b) => b.at.localeCompare(a.at));
  const result = await readInventoryComparisons({ ...scope, ...overrides },limit,cutoff,
    async (lo,hi,offset,size) => { calls.push([lo,hi,offset]); return within(lo,hi).slice(offset,offset+size); },
    async (lo,hi) => within(lo,hi)[0]?.at ?? null,
    name => name.toLowerCase(), r => r.name === 'Old' ? 'Karton' : r.name);
  return { ...result, calls };
};
test('four matching dates, not four calendar dates: same sums as wide export with aliases, silos and zero', async () => {
  const rows = [
    makeRow('2026-11-30',100,{name:'Other'}),makeRow('2026-11-29',2,{name:'Old'}),
    makeRow('2026-11-29',5,{name:'Stored',source_id:'silo:S:29'}),makeRow('2026-11-25',0),
    makeRow('2026-11-18',1,{name:'Stored', id:'generated'}),makeRow('2026-11-04',7),
    makeRow('2026-10-10',10),makeRow('2026-12-01',123),makeRow('2026-09-10',321)
  ];
  const short = await run(rows,4), wide = await run(rows,60);
  assert.deepEqual(short.dates,['2026-11-29','2026-11-25','2026-11-18','2026-11-04']);
  assert.deepEqual(short.dates,wide.dates.slice(0,4));
  assert.deepEqual(short.totals[0][1].map(x => x.qty),[7,0,1,7]);
  assert.deepEqual(short.totals[0][1],wide.totals[0][1].slice(0,4));
  assert.deepEqual(wide.dates.slice(4),['2026-10-10']);
  assert.ok(short.calls.every(([from]) => from > '2026-10-10'));
});
test('ordinary four-day view uses one bounded read; all pages of a busy day count', async () => {
  const rows = [27,28,29,30].map(day => makeRow('2026-11-'+day,1));
  assert.equal((await run(rows,4)).calls.length,1);
  const padded = [...rows,...Array.from({length:1001},() => rows[3])];
  const result = await run(padded,4);
  assert.deepEqual(result.calls.map(([, ,offset]) => offset),[0,1000]);
  assert.equal(result.totals[0][1][0].qty,1002);
  assert.deepEqual((await run(rows,4,{keys:[]})).calls,[]);
});
test('no prior stocktakes, no matching names or a retention cutoff cannot manufacture a comparison', async () => {
  assert.deepEqual((await run([],4)).dates,[]);
  assert.deepEqual((await run([makeRow('2026-11-30',10,{name:'Other'})],4)).dates,[]);
  assert.deepEqual((await run([makeRow('2026-09-30',1)],4,{dateKey:'2026-10-02'})).dates,[]);
});
