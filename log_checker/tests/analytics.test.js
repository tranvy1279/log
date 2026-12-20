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
  assert.ok(csv.startsWith('\uFEFFLine,Timestamp,EventType,Host,LatencyMs,Bytes,TTL,Message'));
  assert.match(csv, /192\.168\.1\.1/);
});
