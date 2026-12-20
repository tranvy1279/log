(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LogParser = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MONTHS = Object.freeze({
    jan: 0,
    feb: 1,
    mar: 2,
    apr: 3,
    may: 4,
    jun: 5,
    jul: 6,
    aug: 7,
    sep: 8,
    oct: 9,
    nov: 10,
    dec: 11,
  });

  const EVENT_TYPES = Object.freeze({
    REPLY: 'reply',
    GENERAL_FAILURE: 'general_failure',
    TIMEOUT: 'timeout',
    UNREACHABLE: 'unreachable',
    OTHER: 'other',
  });

  // Matches primary Windows log timestamp format:
  // "18-Dec-26 14:51:46.77 - Reply from 192.168.1.1: bytes=32 time=5ms TTL=64"
  const PRIMARY_LINE_RE =
    /^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})\s+(\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d+))?\s+-\s+(.*)$/;

  // Vietnamese Windows locale format (%date% %time% in batch scripts):
  // "19/12/2026  9:18:05,06 - Reply from 172.17.50.213: bytes=32 time<1ms TTL=128"
  // Day/month/year, hour may be space-padded to one digit, fractional
  // seconds use a comma. Day comes first: "19/12" cannot be month/day.
  const SLASH_LINE_RE =
    /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s+(\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d+))?\s+-\s+(.*)$/;

  // Fallback ISO timestamp format: "2026-12-18 14:51:46.770 - ..."
  const ISO_LINE_RE =
    /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d+))?\s+-\s+(.*)$/;

  const REPLY_RE = /^Reply from\s+(.+?):\s+(.*)$/i;
  const BYTES_RE = /\bbytes=(\d+)\b/i;
  const TIME_SUB_MS_RE = /\btime<(\d+(?:\.\d+)?)ms\b/i;
  const TIME_EQ_MS_RE = /\btime=(\d+(?:\.\d+)?)ms\b/i;
  const TTL_RE = /\bTTL=(\d+)\b/i;

  const UNREACHABLE_RE =
    /destination\s+(?:host|net|protocol|port)\s+unreachable|ttl\s+expired|hardware\s+error|transmit\s+failed|could\s+not\s+find\s+host|packet\s+needs\s+to\s+be\s+fragmented/i;

  function normalizeYear(rawYear) {
    const num = Number(rawYear);
    if (rawYear.length <= 2) {
      return num >= 70 ? 1900 + num : 2000 + num;
    }
    return num;
  }

  function normalizeMillis(rawFraction) {
    if (!rawFraction) return 0;
    return Number(rawFraction.padEnd(3, '0').slice(0, 3));
  }

  /**
   * Build local wall-clock epoch milliseconds while rejecting invalid calendar dates.
   */
  function buildLocalTimestamp(year, monthIndex, day, hour, minute, second, ms) {
    if (
      monthIndex < 0 ||
      monthIndex > 11 ||
      day < 1 ||
      day > 31 ||
      hour > 23 ||
      minute > 59 ||
      second > 59
    ) {
      return null;
    }
    const dt = new Date(year, monthIndex, day, hour, minute, second, ms);
    if (
      dt.getFullYear() !== year ||
      dt.getMonth() !== monthIndex ||
      dt.getDate() !== day
    ) {
      return null;
    }
    return dt.getTime();
  }

  /**
   * Classify and extract fields from the message segment after " - ".
   */
  function classifyMessage(message) {
    const trimmed = message.trim();

    if (/general\s+failure/i.test(trimmed)) {
      return {
        type: EVENT_TYPES.GENERAL_FAILURE,
        host: '',
        bytes: null,
        latencyMs: null,
        isSubMs: false,
        ttl: null,
      };
    }

    if (/request\s+timed\s+out/i.test(trimmed)) {
      return {
        type: EVENT_TYPES.TIMEOUT,
        host: '',
        bytes: null,
        latencyMs: null,
        isSubMs: false,
        ttl: null,
      };
    }

    const replyMatch = REPLY_RE.exec(trimmed);
    if (replyMatch) {
      const host = replyMatch[1].trim();
      const details = replyMatch[2];

      if (UNREACHABLE_RE.test(details)) {
        return {
          type: EVENT_TYPES.UNREACHABLE,
          host,
          bytes: null,
          latencyMs: null,
          isSubMs: false,
          ttl: null,
        };
      }

      const bytesMatch = BYTES_RE.exec(details);
      const subMsMatch = TIME_SUB_MS_RE.exec(details);
      const eqMsMatch = TIME_EQ_MS_RE.exec(details);
      const ttlMatch = TTL_RE.exec(details);

      let latencyMs = null;
      let isSubMs = false;
      if (subMsMatch) {
        latencyMs = 0;
        isSubMs = true;
      } else if (eqMsMatch) {
        latencyMs = Number(eqMsMatch[1]);
      }

      return {
        type: EVENT_TYPES.REPLY,
        host,
        bytes: bytesMatch ? Number(bytesMatch[1]) : null,
        latencyMs,
        isSubMs,
        ttl: ttlMatch ? Number(ttlMatch[1]) : null,
      };
    }

    if (UNREACHABLE_RE.test(trimmed)) {
      return {
        type: EVENT_TYPES.UNREACHABLE,
        host: '',
        bytes: null,
        latencyMs: null,
        isSubMs: false,
        ttl: null,
      };
    }

    return {
      type: EVENT_TYPES.OTHER,
      host: '',
      bytes: null,
      latencyMs: null,
      isSubMs: false,
      ttl: null,
    };
  }

  /**
   * Parse a single raw log line. Returns null if the line does not match a timestamped entry.
   */
  function parseLine(rawLine, lineNo, fileName) {
    const cleanLine = rawLine.replace(/^\uFEFF/, '').replace(/\r$/, '');
    let timestampMs = null;
    let message = '';
    let rawTimestamp = '';

    const primaryMatch = PRIMARY_LINE_RE.exec(cleanLine);
    if (primaryMatch) {
      const day = Number(primaryMatch[1]);
      const monthIdx = MONTHS[primaryMatch[2].toLowerCase()];
      const year = normalizeYear(primaryMatch[3]);
      const hour = Number(primaryMatch[4]);
      const minute = Number(primaryMatch[5]);
      const second = Number(primaryMatch[6]);
      const ms = normalizeMillis(primaryMatch[7]);

      if (monthIdx !== undefined) {
        timestampMs = buildLocalTimestamp(year, monthIdx, day, hour, minute, second, ms);
      }
      rawTimestamp = cleanLine.slice(0, cleanLine.indexOf(' - '));
      message = primaryMatch[8].trim();
    } else {
      const slashMatch = SLASH_LINE_RE.exec(cleanLine);
      if (slashMatch) {
        const day = Number(slashMatch[1]);
        const monthIdx = Number(slashMatch[2]) - 1;
        const year = normalizeYear(slashMatch[3]);
        const hour = Number(slashMatch[4]);
        const minute = Number(slashMatch[5]);
        const second = Number(slashMatch[6]);
        const ms = normalizeMillis(slashMatch[7]);
        timestampMs = buildLocalTimestamp(year, monthIdx, day, hour, minute, second, ms);
        rawTimestamp = cleanLine.slice(0, cleanLine.indexOf(' - '));
        message = slashMatch[8].trim();
      } else {
        const isoMatch = ISO_LINE_RE.exec(cleanLine);
        if (isoMatch) {
          const year = Number(isoMatch[1]);
          const monthIdx = Number(isoMatch[2]) - 1;
          const day = Number(isoMatch[3]);
          const hour = Number(isoMatch[4]);
          const minute = Number(isoMatch[5]);
          const second = Number(isoMatch[6]);
          const ms = normalizeMillis(isoMatch[7]);
          timestampMs = buildLocalTimestamp(year, monthIdx, day, hour, minute, second, ms);
          rawTimestamp = cleanLine.slice(0, cleanLine.indexOf(' - '));
          message = isoMatch[8].trim();
        }
      }
    }

    if (timestampMs === null) {
      return null;
    }

    const parsedMsg = classifyMessage(message);
    return {
      lineNo,
      fileName: fileName || '',
      timestampMs,
      rawTimestamp,
      type: parsedMsg.type,
      host: parsedMsg.host,
      bytes: parsedMsg.bytes,
      latencyMs: parsedMsg.latencyMs,
      isSubMs: parsedMsg.isSubMs,
      ttl: parsedMsg.ttl,
      message,
      raw: cleanLine,
    };
  }

  function formatDayKey(timestampMs) {
    const d = new Date(timestampMs);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  /**
   * Incremental line parser suitable for both full strings and chunked file streams.
   */
  function createStreamParser(options) {
    const fileName = (options && options.fileName) || '';
    const entries = [];
    const hostsSet = new Set();
    const daysSet = new Set();
    const unparsedSamples = [];

    let buffer = '';
    let lineNo = 0;
    let ignoredBlankLines = 0;
    let unparsedCount = 0;
    let minTimestampMs = Infinity;
    let maxTimestampMs = -Infinity;
    let isSorted = true;
    let lastTimestampMs = -Infinity;

    function processLine(line) {
      lineNo += 1;
      const trimmed = line.trim();
      if (!trimmed) {
        ignoredBlankLines += 1;
        return;
      }

      const entry = parseLine(line, lineNo, fileName);
      if (!entry) {
        unparsedCount += 1;
        if (unparsedSamples.length < 20) {
          unparsedSamples.push({ lineNo, text: line.replace(/\r$/, '') });
        }
        return;
      }

      if (entry.timestampMs < lastTimestampMs) {
        isSorted = false;
      }
      lastTimestampMs = entry.timestampMs;

      if (entry.timestampMs < minTimestampMs) minTimestampMs = entry.timestampMs;
      if (entry.timestampMs > maxTimestampMs) maxTimestampMs = entry.timestampMs;
      if (entry.host) hostsSet.add(entry.host);
      daysSet.add(formatDayKey(entry.timestampMs));

      entries.push(entry);
    }

    function pushChunk(chunkText) {
      if (!chunkText) return;
      buffer += chunkText;
      let start = 0;
      let idx = buffer.indexOf('\n', start);
      while (idx !== -1) {
        processLine(buffer.slice(start, idx));
        start = idx + 1;
        idx = buffer.indexOf('\n', start);
      }
      buffer = start < buffer.length ? buffer.slice(start) : '';
    }

    function finish() {
      if (buffer.length > 0) {
        processLine(buffer);
        buffer = '';
      }

      if (!isSorted && entries.length > 1) {
        entries.sort((a, b) => a.timestampMs - b.timestampMs || a.lineNo - b.lineNo);
      }

      return {
        entries,
        totalLines: lineNo,
        parsedCount: entries.length,
        ignoredBlankLines,
        unparsedCount,
        unparsedSamples,
        minTimestampMs: entries.length > 0 ? minTimestampMs : null,
        maxTimestampMs: entries.length > 0 ? maxTimestampMs : null,
        hosts: Array.from(hostsSet).sort(),
        days: Array.from(daysSet).sort(),
      };
    }

    return {
      pushChunk,
      finish,
    };
  }

  function parseText(text, options) {
    const parser = createStreamParser(options);
    parser.pushChunk(text || '');
    return parser.finish();
  }

  /**
   * Merge multiple parsed log files into a unified chronological dataset.
   */
  function mergeParsedDatasets(datasets) {
    const entries = [];
    const hostsSet = new Set();
    const daysSet = new Set();
    const unparsedSamples = [];
    let totalLines = 0;
    let ignoredBlankLines = 0;
    let unparsedCount = 0;
    let minTimestampMs = Infinity;
    let maxTimestampMs = -Infinity;

    for (const ds of datasets) {
      if (!ds) continue;
      totalLines += ds.totalLines || 0;
      ignoredBlankLines += ds.ignoredBlankLines || 0;
      unparsedCount += ds.unparsedCount || 0;
      for (const s of ds.unparsedSamples || []) {
        if (unparsedSamples.length < 20) unparsedSamples.push(s);
      }
      for (const h of ds.hosts || []) hostsSet.add(h);
      for (const d of ds.days || []) daysSet.add(d);
      if (ds.minTimestampMs !== null && ds.minTimestampMs < minTimestampMs) {
        minTimestampMs = ds.minTimestampMs;
      }
      if (ds.maxTimestampMs !== null && ds.maxTimestampMs > maxTimestampMs) {
        maxTimestampMs = ds.maxTimestampMs;
      }
      for (const e of ds.entries || []) {
        entries.push(e);
      }
    }

    entries.sort((a, b) => a.timestampMs - b.timestampMs || a.lineNo - b.lineNo);

    return {
      entries,
      totalLines,
      parsedCount: entries.length,
      ignoredBlankLines,
      unparsedCount,
      unparsedSamples,
      minTimestampMs: entries.length > 0 ? minTimestampMs : null,
      maxTimestampMs: entries.length > 0 ? maxTimestampMs : null,
      hosts: Array.from(hostsSet).sort(),
      days: Array.from(daysSet).sort(),
    };
  }

  return {
    EVENT_TYPES,
    parseLine,
    parseText,
    createStreamParser,
    mergeParsedDatasets,
    formatDayKey,
  };
});
