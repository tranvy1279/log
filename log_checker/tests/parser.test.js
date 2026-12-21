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

test('parses JSON Lines with pino numeric and string levels', () => {
  const pino = parseLine(
    '{"time":1797750000000,"level":50,"msg":"db down","logger":"api"}', 1);
  assert.equal(pino.format, 'json');
  assert.equal(pino.type, EVENT_TYPES.ERROR);
  assert.equal(pino.level, 'error');
  assert.equal(pino.source, 'api');
  assert.equal(pino.timestampMs, 1797750000000);
  assert.equal(pino.message, 'db down');

  const ecs = parseLine(
    '{"@timestamp":"2026-12-20T15:04:05.123Z","level":"warn","message":"slow","service":"web"}', 2);
  assert.equal(ecs.type, EVENT_TYPES.WARNING);
  assert.equal(ecs.source, 'web');
  assert.equal(ecs.timestampMs, Date.parse('2026-12-20T15:04:05.123Z'));

  const epochSec = parseLine('{"ts":1797750000,"lvl":30,"msg":"ok"}', 3);
  assert.equal(epochSec.type, EVENT_TYPES.INFO);
  assert.equal(epochSec.timestampMs, 1797750000000);
});

test('parses logfmt key=value lines', () => {
  const e = parseLine(
    'level=error ts=1797750000 msg="disk full" app=worker code=42', 1);
  assert.equal(e.format, 'logfmt');
  assert.equal(e.type, EVENT_TYPES.ERROR);
  assert.equal(e.source, 'worker');
  assert.equal(e.timestampMs, 1797750000000);
  assert.match(e.message, /disk full/);
  assert.match(e.message, /code=42/);
});

test('parses syslog RFC3164 and RFC5424 with severity from PRI', () => {
  const rfc3164 = parseLine(
    'Dec 20 15:04:05 myhost sshd[123]: Accepted password for vy', 1);
  assert.equal(rfc3164.format, 'syslog');
  assert.equal(rfc3164.host, 'myhost');
  assert.equal(rfc3164.source, 'sshd');
  assert.equal(rfc3164.type, EVENT_TYPES.INFO);
  const dt = new Date(rfc3164.timestampMs);
  assert.equal(dt.getMonth(), 11);
  assert.equal(dt.getDate(), 20);
  assert.equal(dt.getHours(), 15);

  // PRI 131 = facility 16, severity 3 (error); PRI 134 = severity 6 (info)
  const rfc5424 = parseLine(
    '<131>1 2026-12-20T15:04:05.123Z myhost myapp 123 ID1 - connection failed', 2);
  assert.equal(rfc5424.format, 'syslog');
  assert.equal(rfc5424.type, EVENT_TYPES.ERROR);
  assert.equal(rfc5424.level, 'error');
  assert.equal(rfc5424.host, 'myhost');
  assert.equal(rfc5424.source, 'myapp');

  const info = parseLine(
    '<134>1 2026-12-20T15:04:05Z myhost myapp 123 ID2 - started', 3);
  assert.equal(info.type, EVENT_TYPES.INFO);
});

test('parses Apache combined access log, type by status code', () => {
  const e = parseLine(
    '172.17.50.10 - vy [20/Dec/2026:15:04:05 +0700] "GET /index.html HTTP/1.1" 503 1234 "-" "Mozilla"', 1);
  assert.equal(e.format, 'apache-access');
  assert.equal(e.type, EVENT_TYPES.ERROR);
  assert.equal(e.host, '172.17.50.10');
  assert.match(e.message, /GET \/index\.html 503/);
  assert.equal(e.timestampMs, Date.parse('2026-12-20T15:04:05+07:00'));

  const notFound = parseLine(
    '10.0.0.1 - - [20/Dec/2026:15:04:05 +0700] "POST /login HTTP/1.1" 404 512', 2);
  assert.equal(notFound.type, EVENT_TYPES.WARNING);
  const ok = parseLine(
    '10.0.0.1 - - [20/Dec/2026:15:04:05 +0700] "GET / HTTP/1.1" 200 512', 3);
  assert.equal(ok.type, EVENT_TYPES.INFO);
});

test('parses generic timestamped lines: ISO, Log4j, DD-MM-YYYY, epoch', () => {
  const log4j = parseLine(
    '2026-12-20 15:04:05,123 INFO [main] com.example.App - started', 1);
  assert.equal(log4j.format, 'generic');
  assert.equal(log4j.type, EVENT_TYPES.INFO);
  assert.equal(log4j.source, 'com.example.App');
  assert.equal(log4j.message, 'started');
  assert.equal(new Date(log4j.timestampMs).getMilliseconds(), 123);

  const bracket = parseLine('2026-12-20T15:04:06Z [ERROR] database timeout', 2);
  assert.equal(bracket.type, EVENT_TYPES.ERROR);
  assert.equal(bracket.timestampMs, Date.parse('2026-12-20T15:04:06Z'));

  const dmy = parseLine('20-12-2026 15:04:07 WARNING: low disk', 3);
  assert.equal(dmy.type, EVENT_TYPES.WARNING);
  assert.equal(new Date(dmy.timestampMs).getDate(), 20);

  // MM/DD/YYYY only when unambiguous (second part > 12)
  const mdy = parseLine('12/20/2026 15:04:08 ERROR us format', 4);
  assert.equal(mdy.type, EVENT_TYPES.ERROR);
  assert.equal(new Date(mdy.timestampMs).getMonth(), 11);
  assert.equal(new Date(mdy.timestampMs).getDate(), 20);

  const epoch = parseLine('1797750000 INFO epoch seconds', 5);
  assert.equal(epoch.type, EVENT_TYPES.INFO);
  assert.equal(epoch.timestampMs, 1797750000000);

  const fatal = parseLine('2026-12-20 15:04:09 FATAL out of memory', 6);
  assert.equal(fatal.type, EVENT_TYPES.FATAL);
  const debug = parseLine('2026-12-20 15:04:10 DEBUG cache miss', 7);
  assert.equal(debug.type, EVENT_TYPES.DEBUG);
});

test('plain severity lines and multiline stack-trace continuation', () => {
  const ds = parseText([
    '2026-12-20 15:04:05 ERROR boom',
    'java.lang.Exception: something failed',
    '\tat com.example.App.main(App.java:10)',
    'WARN disk almost full',
    '2026-12-20 15:04:06 INFO recovered',
  ].join('\n'));
  assert.equal(ds.parsedCount, 3);
  assert.equal(ds.unparsedCount, 0);
  assert.equal(ds.continuationLines, 2);
  assert.equal(ds.entries[0].continuationCount, 2);
  assert.match(ds.entries[0].message, /java\.lang\.Exception/);
  assert.match(ds.entries[0].raw, /App\.java:10/);
  // Plain severity line inherits the previous timestamp.
  assert.equal(ds.entries[1].type, EVENT_TYPES.WARNING);
  assert.equal(ds.entries[1].format, 'plain');
  assert.equal(ds.entries[1].timestampInherited, true);
  assert.equal(ds.entries[1].timestampMs, ds.entries[0].timestampMs);
  assert.deepEqual(ds.formats, { generic: 2, plain: 1 });
  assert.ok(ds.types.includes('error'));
  assert.ok(ds.types.includes('warning'));
  assert.ok(ds.types.includes('info'));
});

test('severity-only file without any timestamp still parses in order', () => {
  const ds = parseText(['ERROR first', 'INFO second', 'DEBUG third'].join('\n'));
  assert.equal(ds.parsedCount, 3);
  assert.equal(ds.unparsedCount, 0);
  assert.ok(ds.entries[0].timestampMs < ds.entries[1].timestampMs);
  assert.ok(ds.entries[1].timestampMs < ds.entries[2].timestampMs);
  assert.ok(ds.minTimestampMs !== null);
});
