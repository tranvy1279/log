'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { parseText } = require('../public/parser');
const {
  filterEntries,
  computeStats,
  detectIncidents,
  exportToTxt,
  exportToCsv,
} = require('../public/analytics');

const FIXTURE_LOG = [
  '18-Dec-26 14:51:46.77 - Reply from 192.168.1.1: bytes=32 time=5ms TTL=64',
  '18-Dec-26 14:51:47.85 - Reply from 192.168.1.1: bytes=32 time=15ms TTL=64',
  '18-Dec-26 14:51:48.95 - Reply from 192.168.1.1: bytes=32 time=8ms TTL=64',
  // ~1m54s gap here
  '18-Dec-26 14:53:50.01 - Reply from 192.168.1.1: bytes=32 time=4ms TTL=64',
  '18-Dec-26 14:53:51.12 - Reply from 192.168.1.1: bytes=32 time=3ms TTL=64',
  // Outage burst: General failure + Request timed out
  '18-Dec-26 14:54:06.70 - General failure.',
  '18-Dec-26 14:54:07.89 - General failure.',
  '18-Dec-26 14:54:10.90 - Request timed out.',
  '18-Dec-26 14:54:13.90 - Request timed out.',
  // Recovery on next day
  '19-Dec-26 09:00:00.10 - Reply from 192.168.1.1: bytes=32 time<1ms TTL=64',
].join('\r\n');

test('filters by date/time range and event types accurately', () => {
  const ds = parseText(FIXTURE_LOG);
  const startMs = new Date(2026, 11, 18, 14, 53, 50, 0).getTime();
  const endMs = new Date(2026, 11, 18, 14, 54, 15, 999).getTime();

  const res = filterEntries(ds.entries, {
    startMs,
    endMs,
    types: ['general_failure', 'timeout'],
  });

  assert.equal(res.timeSlice.length, 6);
  assert.equal(res.timeWindowCounts.reply, 2);
  assert.equal(res.timeWindowCounts.general_failure, 2);
  assert.equal(res.timeWindowCounts.timeout, 2);
  assert.equal(res.entries.length, 4);
  assert.equal(res.entries[0].lineNo, 6);
  assert.equal(res.entries[3].lineNo, 9);
});

test('filters by latency bounds, search regex, and transition-only mode', () => {
  const ds = parseText(FIXTURE_LOG);

  const highLat = filterEntries(ds.entries, { minLatencyMs: 10 });
  assert.equal(highLat.entries.length, 1);
  assert.equal(highLat.entries[0].latencyMs, 15);

  const regexRes = filterEntries(ds.entries, { search: '/timed\\s+out/i' });
  assert.equal(regexRes.entries.length, 2);

  const transitions = filterEntries(ds.entries, {
    onlyTransitions: true,
    gapThresholdMs: 10000,
  });
  const lineNos = transitions.entries.map((e) => e.lineNo);
  // First row (1), before gap (3), after gap (4), before outage (5),
  // start/end of general_failure (6,7), start/end of timeout (8,9), recovery next day (10)
  assert.deepEqual(lineNos, [1, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test('computes KPI stats and detects outages and logging gaps', () => {
  const ds = parseText(FIXTURE_LOG);
  const stats = computeStats(ds.entries);

  assert.equal(stats.counts.total, 10);
  assert.equal(stats.counts.reply, 6);
  assert.equal(stats.counts.errorTotal, 4);
  assert.equal(stats.availabilityPct, 60);
  assert.equal(stats.lossPct, 40);
  assert.equal(stats.minLatencyMs, 0);
  assert.equal(stats.maxLatencyMs, 15);
  assert.equal(stats.subMsCount, 1);

  const inc = detectIncidents(ds.entries);
  assert.equal(inc.outages.length, 1);
  assert.equal(inc.outages[0].count, 4);
  assert.equal(inc.outages[0].breakdown.general_failure, 2);
  assert.equal(inc.outages[0].breakdown.timeout, 2);

  // Two logging gaps: 14:51:48 -> 14:53:50 (~121s) and 14:54:13 -> 19-Dec 09:00:00 (~18h)
  // Crucially, 14:54:07 -> 14:54:10 (3.01s) and 14:53:51 -> 14:54:06 (15.58s)
  assert.ok(inc.gaps.length >= 2);
  assert.equal(inc.gaps[0].startLineNo, 3);
  assert.equal(inc.gaps[0].endLineNo, 4);
});

test('exports filtered logs cleanly to TXT and CSV', () => {
  const ds = parseText(FIXTURE_LOG);
  const slice = ds.entries.slice(0, 2);
  const txt = exportToTxt(slice);
  assert.equal(txt.split('\r\n').length, 2);

  const csv = exportToCsv(slice);
  assert.ok(csv.startsWith('\uFEFFLine,Timestamp,EventType,Level,Source,Format,Host,LatencyMs,Bytes,TTL,Message'));
  assert.match(csv, /192\.168\.1\.1/);
});

test('search exclusion syntax and generic severity error counting', () => {
  const ds = parseText([
    '2026-12-20 15:04:05 INFO healthcheck ok',
    '2026-12-20 15:04:06 ERROR database timeout',
    '2026-12-20 15:04:07 ERROR healthcheck failed',
    '2026-12-20 15:04:08 FATAL out of memory',
    '2026-12-20 15:04:09 WARN slow query',
    '2026-12-20 15:04:10 INFO recovered',
  ].join('\n'));

  const excluded = filterEntries(ds.entries, { search: 'error -healthcheck' });
  assert.equal(excluded.entries.length, 1);
  assert.match(excluded.entries[0].message, /database timeout/);

  const onlyExclude = filterEntries(ds.entries, { search: '-healthcheck' });
  assert.equal(onlyExclude.entries.length, 4);

  const stats = computeStats(ds.entries);
  assert.equal(stats.counts.error, 2);
  assert.equal(stats.counts.fatal, 1);
  assert.equal(stats.counts.warning, 1);
  assert.equal(stats.counts.errorTotal, 3);
  assert.equal(stats.availabilityPct, null);

  const inc = detectIncidents(ds.entries);
  assert.equal(inc.outages.length, 1);
  assert.equal(inc.outages[0].count, 3);
  assert.equal(inc.outages[0].breakdown.error, 2);
  assert.equal(inc.outages[0].breakdown.fatal, 1);
  assert.ok(inc.outages[0].recoveredAtMs !== null);
});

test('host filter matches source and bookmark filter keeps marked lines', () => {
  const ds = parseText([
    '{"time":1797750000000,"level":"info","msg":"a","service":"api"}',
    '{"time":1797750001000,"level":"error","msg":"b","service":"worker"}',
    '{"time":1797750002000,"level":"info","msg":"c","service":"api"}',
  ].join('\n'), { fileName: 'app.jsonl' });

  const bySource = filterEntries(ds.entries, { host: 'api' });
  assert.equal(bySource.entries.length, 2);

  const key = `app.jsonl:2:${ds.entries[1].timestampMs}`;
  const bookmarked = filterEntries(ds.entries, {
    onlyBookmarks: true,
    bookmarkedKeys: new Set([key]),
  });
  assert.equal(bookmarked.entries.length, 1);
  assert.equal(bookmarked.entries[0].message, 'b');
});
