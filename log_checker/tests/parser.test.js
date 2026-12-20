'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  EVENT_TYPES,
  parseLine,
  parseText,
  createStreamParser,
  mergeParsedDatasets,
} = require('../public/parser');

test('parses Windows ping log format lines accurately', () => {
  const reply = parseLine(
    '18-Dec-26 14:51:46.77 - Reply from 192.168.1.1: bytes=32 time=5ms TTL=64\r',
    1
  );
  assert.ok(reply);
  assert.equal(reply.type, EVENT_TYPES.REPLY);
  assert.equal(reply.host, '192.168.1.1');
  assert.equal(reply.bytes, 32);
  assert.equal(reply.latencyMs, 5);
  assert.equal(reply.isSubMs, false);
  assert.equal(reply.ttl, 64);
  const dt = new Date(reply.timestampMs);
  assert.equal(dt.getFullYear(), 2026);
  assert.equal(dt.getMonth(), 11);
  assert.equal(dt.getDate(), 18);
  assert.equal(dt.getHours(), 14);
  assert.equal(dt.getMinutes(), 51);
  assert.equal(dt.getSeconds(), 46);
  assert.equal(dt.getMilliseconds(), 770);

  const fail = parseLine('18-Dec-26 14:54:06.70 - General failure.', 25);
  assert.equal(fail.type, EVENT_TYPES.GENERAL_FAILURE);
  assert.equal(fail.latencyMs, null);

  const timeout = parseLine('18-Dec-26 14:54:39.50 - Request timed out.', 53);
  assert.equal(timeout.type, EVENT_TYPES.TIMEOUT);
  assert.equal(timeout.latencyMs, null);
});

test('handles sub-ms replies, embedded unreachable errors, IPv6, and UTF-8 BOM', () => {
  const subMs = parseLine(
    '\uFEFF18-Dec-26 14:51:46.05 - Reply from 192.168.1.1: bytes=32 time<1ms TTL=64',
    1
  );
  assert.equal(subMs.type, EVENT_TYPES.REPLY);
  assert.equal(subMs.latencyMs, 0);
  assert.equal(subMs.isSubMs, true);

  const unreach = parseLine(
    '18-Dec-26 14:52:00.10 - Reply from 192.168.1.1: Destination host unreachable.',
    2
  );
  assert.equal(unreach.type, EVENT_TYPES.UNREACHABLE);
  assert.equal(unreach.host, '192.168.1.1');
  assert.equal(unreach.latencyMs, null);

  const ipv6 = parseLine('18-Dec-26 14:52:01.00 - Reply from ::1: time<1ms', 3);
  assert.equal(ipv6.type, EVENT_TYPES.REPLY);
  assert.equal(ipv6.host, '::1');
  assert.equal(ipv6.isSubMs, true);
  assert.equal(ipv6.bytes, null);
});

test('rejects invalid calendar dates and captures unparsed lines separately', () => {
  assert.equal(parseLine('31-Feb-26 10:00:00.00 - General failure.', 1), null);

  const ds = parseText(
    [
      'Pinging 192.168.1.1 with 32 bytes of data:',
      '',
      '18-Dec-26 14:51:46.77 - Reply from 192.168.1.1: bytes=32 time=5ms TTL=64',
      '31-Feb-26 10:00:00.00 - General failure.',
    ].join('\n')
  );

  assert.equal(ds.parsedCount, 1);
  assert.equal(ds.ignoredBlankLines, 1);
  assert.equal(ds.unparsedCount, 2);
  assert.equal(ds.unparsedSamples.length, 2);
});

test('stream parser handles arbitrary chunk splits identically to full text parse', () => {
  const sample = [
    '18-Dec-26 14:51:46.77 - Reply from 192.168.1.1: bytes=32 time=5ms TTL=64',
    '18-Dec-26 14:54:06.70 - General failure.',
    '18-Dec-26 14:54:39.50 - Request timed out.',
  ].join('\r\n');

  const full = parseText(sample);
  const stream = createStreamParser({ fileName: 'chunked.txt' });
  for (let i = 0; i < sample.length; i += 7) {
    stream.pushChunk(sample.slice(i, i + 7));
  }
  const streamed = stream.finish();

  assert.equal(streamed.parsedCount, full.parsedCount);
  assert.deepEqual(
    streamed.entries.map((e) => ({ lineNo: e.lineNo, type: e.type, ts: e.timestampMs })),
    full.entries.map((e) => ({ lineNo: e.lineNo, type: e.type, ts: e.timestampMs }))
  );
});

test('merges multiple days/files in chronological order', () => {
  const day2 = parseText(
    '19-Dec-26 08:00:00.00 - Reply from 8.8.8.8: bytes=32 time=20ms TTL=118',
    { fileName: 'day2.txt' }
  );
  const day1 = parseText(
    '18-Dec-26 23:59:59.50 - Reply from 192.168.1.1: bytes=32 time=4ms TTL=64',
    { fileName: 'day1.txt' }
  );
  const merged = mergeParsedDatasets([day2, day1]);

  assert.equal(merged.parsedCount, 2);
  assert.equal(merged.entries[0].host, '192.168.1.1');
  assert.equal(merged.entries[1].host, '8.8.8.8');
  assert.deepEqual(merged.days, ['2026-12-18', '2026-12-19']);
  assert.deepEqual(merged.hosts, ['192.168.1.1', '8.8.8.8']);
});

test('parses Vietnamese Windows locale format (DD/MM/YYYY, comma fraction)', () => {
  // Real lines from the Mosaiq ping logs in "log test/": day/month/year,
  // space-padded single-digit hour, comma before hundredths of a second.
  const reply = parseLine(
    '19/12/2026  9:18:05,06 - Reply from 172.17.50.213: bytes=32 time<1ms TTL=128',
    1
  );
  assert.ok(reply);
  assert.equal(reply.type, EVENT_TYPES.REPLY);
  assert.equal(reply.host, '172.17.50.213');
  assert.equal(reply.isSubMs, true);
  assert.equal(reply.ttl, 128);
  const dt = new Date(reply.timestampMs);
  assert.equal(dt.getFullYear(), 2026);
  assert.equal(dt.getMonth(), 11); // December: 19/12 is day/month, not month/day
  assert.equal(dt.getDate(), 19);
  assert.equal(dt.getHours(), 9);
  assert.equal(dt.getMinutes(), 18);
  assert.equal(dt.getSeconds(), 5);
  assert.equal(dt.getMilliseconds(), 60);

  const timeout = parseLine('19/12/2026 10:07:45,69 - Request timed out.', 2);
  assert.equal(timeout.type, EVENT_TYPES.TIMEOUT);

  const unreach = parseLine(
    '19/12/2026 10:09:04,51 - Reply from 172.17.50.42: Destination host unreachable.',
    3
  );
  assert.equal(unreach.type, EVENT_TYPES.UNREACHABLE);
  assert.equal(unreach.host, '172.17.50.42');

  // Invalid calendar dates in slash format are still rejected.
  assert.equal(parseLine('31/02/2026 10:00:00,00 - General failure.', 4), null);
  assert.equal(parseLine('19/13/2026 10:00:00,00 - General failure.', 5), null);
});

test('parses every line of the bundled Mosaiq ping logs', () => {
  const logDir = path.join(__dirname, '..', 'log test');
  if (!fs.existsSync(logDir)) return;
  const files = fs.readdirSync(logDir).filter((f) => f.endsWith('.txt')).sort();
  assert.ok(files.length > 0);
  for (const file of files) {
    const content = fs.readFileSync(path.join(logDir, file), 'utf8');
    const parsed = parseText(content, { fileName: file });
    assert.equal(parsed.unparsedCount, 0, `${file} should parse fully`);
    assert.equal(parsed.parsedCount, parsed.totalLines, file);
    assert.deepEqual(parsed.days, ['2026-12-19', '2026-12-20'], file);
  }
});

test('parses the user reference file if accessible', () => {
  const refPath = 'c:\\Users\\ThinkPad\\Downloads\\Test ping\\ping_test_router.txt';
  if (!fs.existsSync(refPath)) return;
  const content = fs.readFileSync(refPath, 'utf8');
  const parsed = parseText(content, { fileName: path.basename(refPath) });
  assert.equal(parsed.parsedCount, 58);
  assert.equal(parsed.unparsedCount, 0);
});
