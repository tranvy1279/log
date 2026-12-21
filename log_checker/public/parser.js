(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LogParser = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MONTHS = Object.freeze({
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
  });

  const EVENT_TYPES = Object.freeze({
    REPLY: 'reply',
    GENERAL_FAILURE: 'general_failure',
    TIMEOUT: 'timeout',
    UNREACHABLE: 'unreachable',
    FATAL: 'fatal',
    ERROR: 'error',
    WARNING: 'warning',
    INFO: 'info',
    DEBUG: 'debug',
    OTHER: 'other',
  });

  // Severity keyword -> normalized level. Type is derived from level,
  // except TRACE keeps its own level name but maps to the debug type.
  const LEVEL_ALIASES = Object.freeze({
    fatal: 'fatal', critical: 'fatal', crit: 'fatal', emerg: 'fatal',
    emergency: 'fatal', alert: 'fatal', panic: 'fatal',
    error: 'error', err: 'error', severe: 'error',
    warn: 'warning', warning: 'warning',
    info: 'info', information: 'info', notice: 'info',
    debug: 'debug', trace: 'trace', verbose: 'trace',
  });

  const LEVEL_WORDS =
    'FATAL|CRITICAL|CRIT|EMERG(?:ENCY)?|ALERT|PANIC|ERROR|ERR|SEVERE|WARN(?:ING)?|INFO(?:RMATION)?|NOTICE|DEBUG|TRACE|VERBOSE';

  function normalizeLevel(raw) {
    if (raw === null || raw === undefined || raw === '') return '';
    if (typeof raw === 'number' || /^\d+$/.test(String(raw).trim())) {
      // pino / bunyan numeric levels: 10 trace .. 60 fatal.
      const n = Number(raw);
      if (n >= 60) return 'fatal';
      if (n >= 50) return 'error';
      if (n >= 40) return 'warning';
      if (n >= 30) return 'info';
      if (n >= 20) return 'debug';
      if (n >= 10) return 'trace';
      return '';
    }
    return LEVEL_ALIASES[String(raw).trim().toLowerCase()] || '';
  }

  function typeFromLevel(level) {
    if (!level) return EVENT_TYPES.OTHER;
    if (level === 'trace') return EVENT_TYPES.DEBUG;
    return level;
  }

  // Syslog PRI severity (PRI % 8): 0-2 fatal, 3 error, 4 warning, 5-6 info, 7 debug.
  function levelFromSyslogSeverity(sev) {
    if (sev <= 2) return 'fatal';
    if (sev === 3) return 'error';
    if (sev === 4) return 'warning';
    if (sev <= 6) return 'info';
    return 'debug';
  }

  const REPLY_RE = /^Reply from\s+(.+?):\s+(.*)$/i;
  const BYTES_RE = /\bbytes=(\d+)\b/i;
  const TIME_SUB_MS_RE = /\btime<(\d+(?:\.\d+)?)ms\b/i;
  const TIME_EQ_MS_RE = /\btime=(\d+(?:\.\d+)?)ms\b/i;
  const TTL_RE = /\bTTL=(\d+)\b/i;
  const UNREACHABLE_RE =
    /destination\s+(?:host|net|protocol|port)\s+unreachable|ttl\s+expired|hardware\s+error|transmit\s+failed|could\s+not\s+find\s+host|packet\s+needs\s+to\s+be\s+fragmented/i;

  function normalizeYear(rawYear) {
    const num = Number(rawYear);
    if (String(rawYear).length <= 2) {
      return num >= 70 ? 1900 + num : 2000 + num;
    }
    return num;
  }

  function normalizeMillis(rawFraction) {
    if (!rawFraction) return 0;
    return Number(String(rawFraction).padEnd(3, '0').slice(0, 3));
  }

  function buildLocalTimestamp(year, monthIndex, day, hour, minute, second, ms) {
    if (
      monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31 ||
      hour > 23 || minute > 59 || second > 59
    ) {
      return null;
    }
    const dt = new Date(year, monthIndex, day, hour, minute, second, ms);
    if (
      dt.getFullYear() !== year || dt.getMonth() !== monthIndex || dt.getDate() !== day
    ) {
      return null;
    }
    return dt.getTime();
  }

  // Epoch seconds (10 digits, optional fraction) or milliseconds (13 digits).
  function epochToMs(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return null;
    if (n >= 1e12) return Math.round(n); // milliseconds
    if (n >= 1e9) return Math.round(n * 1000); // seconds
    return null;
  }

  function parseTimestampValue(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number') return epochToMs(value);
    const str = String(value).trim();
    if (/^\d{10}(\.\d+)?$/.test(str) || /^\d{13}$/.test(str)) {
      return epochToMs(str);
    }
    const generic = matchGenericTimestamp(str);
    if (generic && generic.rest.trim() === '') return generic.timestampMs;
    const parsed = Date.parse(str);
    return Number.isNaN(parsed) ? null : parsed;
  }

  /**
   * Match a timestamp at the start of a line.
   * Returns { timestampMs, rawTimestamp, rest } or null.
   * Slash dates default to DD/MM/YYYY (Vietnamese locale); MM/DD/YYYY is
   * only used when the second part is > 12, i.e. it cannot be a month.
   */
  function matchGenericTimestamp(line) {
    let m;

    // ISO 8601 / YYYY-MM-DD HH:mm:ss(.|,fraction)(Z|±HH:MM)
    m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d+))?(Z|[+-]\d{2}:?\d{2})?/.exec(line);
    if (m) {
      let ts;
      if (m[8]) {
        const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4].padStart(2, '0')}:${m[5]}:${m[6]}.${String(normalizeMillis(m[7])).padStart(3, '0')}${m[8] === 'Z' ? 'Z' : m[8].replace(/([+-]\d{2})(\d{2})$/, '$1:$2')}`;
        ts = Date.parse(iso);
        if (Number.isNaN(ts)) return null;
      } else {
        ts = buildLocalTimestamp(Number(m[1]), Number(m[2]) - 1, Number(m[3]),
          Number(m[4]), Number(m[5]), Number(m[6]), normalizeMillis(m[7]));
        if (ts === null) return null;
      }
      return { timestampMs: ts, rawTimestamp: m[0], rest: line.slice(m[0].length) };
    }

    // YYYY/MM/DD HH:mm:ss
    m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})[ ](\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d+))?/.exec(line);
    if (m) {
      const ts = buildLocalTimestamp(Number(m[1]), Number(m[2]) - 1, Number(m[3]),
        Number(m[4]), Number(m[5]), Number(m[6]), normalizeMillis(m[7]));
      if (ts === null) return null;
      return { timestampMs: ts, rawTimestamp: m[0], rest: line.slice(m[0].length) };
    }

    // DD/MM/YYYY or MM/DD/YYYY (see note above), space-padded hour allowed.
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s+(\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d+))?/.exec(line);
    if (m) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      const day = a > 12 || b <= 12 ? a : b;
      const month = a > 12 || b <= 12 ? b : a;
      const ts = buildLocalTimestamp(normalizeYear(m[3]), month - 1, day,
        Number(m[4]), Number(m[5]), Number(m[6]), normalizeMillis(m[7]));
      if (ts === null) return null;
      return { timestampMs: ts, rawTimestamp: m[0], rest: line.slice(m[0].length) };
    }

    // DD-MM-YYYY HH:mm:ss
    m = /^(\d{1,2})-(\d{1,2})-(\d{2,4})[ ](\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d+))?/.exec(line);
    if (m) {
      const ts = buildLocalTimestamp(normalizeYear(m[3]), Number(m[2]) - 1, Number(m[1]),
        Number(m[4]), Number(m[5]), Number(m[6]), normalizeMillis(m[7]));
      if (ts === null) return null;
      return { timestampMs: ts, rawTimestamp: m[0], rest: line.slice(m[0].length) };
    }

    // DD-MMM-YY(YY) HH:mm:ss.cc (Windows ping log / generic)
    m = /^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})\s+(\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d+))?/.exec(line);
    if (m) {
      const monthIdx = MONTHS[m[2].toLowerCase()];
      if (monthIdx === undefined) return null;
      const ts = buildLocalTimestamp(normalizeYear(m[3]), monthIdx, Number(m[1]),
        Number(m[4]), Number(m[5]), Number(m[6]), normalizeMillis(m[7]));
      if (ts === null) return null;
      return { timestampMs: ts, rawTimestamp: m[0], rest: line.slice(m[0].length) };
    }

    // Epoch seconds / milliseconds at line start.
    m = /^(1\d{9}(?:\.\d+)?|1\d{12})(?=[\s,;|])/.exec(line);
    if (m) {
      const ts = epochToMs(m[1]);
      if (ts !== null) {
        return { timestampMs: ts, rawTimestamp: m[0], rest: line.slice(m[0].length) };
      }
    }

    // Time only HH:mm:ss(.fraction) — date assumed today (local).
    m = /^(\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d+))?(?=[\s\-|:])/.exec(line);
    if (m && Number(m[1]) <= 23) {
      const now = new Date();
      const ts = buildLocalTimestamp(now.getFullYear(), now.getMonth(), now.getDate(),
        Number(m[1]), Number(m[2]), Number(m[3]), normalizeMillis(m[4]));
      if (ts === null) return null;
      return { timestampMs: ts, rawTimestamp: m[0], rest: line.slice(m[0].length) };
    }

    return null;
  }

  // A line that starts like a timestamp but failed to parse must stay
  // "unparsed" instead of being glued onto the previous entry.
  const TIMESTAMP_LIKE_RE =
    /^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}[ T]\d{1,2}:\d{2}:\d{2}|^\d{1,2}-[A-Za-z]{3}-\d{2,4}\s+\d{1,2}:\d{2}:\d{2}/;

  /**
   * Classify a message body. Ping messages keep their dedicated types;
   * otherwise the severity level (if any) decides the type.
   */
  function classifyMessage(message, level) {
    const trimmed = message.trim();
    const base = { host: '', bytes: null, latencyMs: null, isSubMs: false, ttl: null };

    if (/^general\s+failure\.?$/i.test(trimmed)) {
      return { ...base, type: EVENT_TYPES.GENERAL_FAILURE };
    }
    if (/^request\s+timed\s+out\.?$/i.test(trimmed)) {
      return { ...base, type: EVENT_TYPES.TIMEOUT };
    }

    const replyMatch = REPLY_RE.exec(trimmed);
    if (replyMatch) {
      const host = replyMatch[1].trim();
      const details = replyMatch[2];
      if (UNREACHABLE_RE.test(details)) {
        return { ...base, type: EVENT_TYPES.UNREACHABLE, host };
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

    if (UNREACHABLE_RE.test(trimmed) && trimmed.length < 120) {
      return { ...base, type: EVENT_TYPES.UNREACHABLE };
    }

    return { ...base, type: typeFromLevel(level) };
  }

  const PING_TYPES = new Set([
    EVENT_TYPES.REPLY, EVENT_TYPES.GENERAL_FAILURE,
    EVENT_TYPES.TIMEOUT, EVENT_TYPES.UNREACHABLE,
  ]);

  function makeEntry(fields) {
    const classified = classifyMessage(fields.message || '', fields.level || '');
    const type = fields.type || classified.type;
    const source = fields.source || '';
    return {
      lineNo: fields.lineNo,
      fileName: fields.fileName || '',
      timestampMs: fields.timestampMs,
      timestampInherited: Boolean(fields.timestampInherited),
      rawTimestamp: fields.rawTimestamp || '',
      type,
      level: fields.level || '',
      source,
      format: fields.format || 'generic',
      host: fields.host !== undefined ? fields.host : classified.host || source,
      bytes: classified.bytes,
      latencyMs: classified.latencyMs,
      isSubMs: classified.isSubMs,
      ttl: classified.ttl,
      message: fields.message || '',
      raw: fields.raw,
      continuationCount: 0,
    };
  }

  /**
   * Extract [level], LEVEL:, LEVEL, [thread] logger - , source: prefixes
   * from the text after a timestamp. Returns { level, source, message }.
   */
  function parseLevelAndSource(rest) {
    let text = rest.replace(/^[\s\-|:]+/, '');
    let level = '';
    let source = '';

    // Repeated bracket tokens: [ERROR] [main] [com.example.App] message
    let bracket;
    while ((bracket = /^\[([^\]]{1,80})\]\s*/.exec(text)) !== null) {
      const token = bracket[1].trim();
      const asLevel = normalizeLevel(token);
      if (asLevel && !level) {
        level = asLevel;
      } else if (!source && !/^\d+$/.test(token)) {
        // Keep the last non-level bracket as source (logger/app), thread
        // names like [main] are overwritten by a later logger bracket.
        source = token;
      }
      text = text.slice(bracket[0].length);
      if (level && source) break;
    }

    if (!level) {
      const levelMatch = new RegExp(
        `^\\(?(${LEVEL_WORDS})\\)?(?=[:\\s\\-|]|$)\\s*[:\\-|]?\\s*`, 'i'
      ).exec(text);
      if (levelMatch) {
        level = normalizeLevel(levelMatch[1]);
        text = text.slice(levelMatch[0].length);
      }
    }

    // Log4j style after level: [thread] com.example.App - message
    let m = /^\[([^\]]{1,60})\]\s+(\S+)\s+-\s+(.*)$/.exec(text);
    if (m) {
      source = m[2];
      text = m[3];
    } else if (!source) {
      // logger.name - message  /  source: message
      m = /^([\w][\w.\-/]{1,80})\s+-\s+(.*)$/.exec(text);
      if (m && /[./]/.test(m[1])) {
        source = m[1];
        text = m[2];
      } else {
        m = /^([\w][\w.\-]{0,40}):\s+(.*)$/.exec(text);
        if (m && !/^(https?|ftp)$/i.test(m[1])) {
          source = m[1];
          text = m[2];
        }
      }
    } else {
      text = text.replace(/^-\s+/, '');
    }

    return { level, source, message: text.trim() };
  }

  function parseJsonLine(line, lineNo, fileName) {
    if (!line.startsWith('{')) return null;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch (_) {
      return null;
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

    const timeValue =
      obj.time ?? obj.timestamp ?? obj.ts ?? obj['@timestamp'] ?? obj.datetime ?? obj.date;
    const timestampMs = parseTimestampValue(timeValue);
    const level = normalizeLevel(obj.level ?? obj.severity ?? obj.lvl ?? obj.priority);
    let message =
      obj.msg ?? obj.message ?? obj['@m'] ?? obj.event ?? obj.error ?? '';
    if (typeof message !== 'string') message = JSON.stringify(message);
    if (!message) {
      const rest = { ...obj };
      for (const k of ['time', 'timestamp', 'ts', '@timestamp', 'level', 'severity', 'lvl']) {
        delete rest[k];
      }
      message = JSON.stringify(rest);
    }
    const source = String(
      obj.logger ?? obj.source ?? obj.app ?? obj.service ?? obj.component ?? obj.host ?? obj.hostname ?? ''
    );
    return makeEntry({
      lineNo, fileName, timestampMs,
      rawTimestamp: timeValue !== undefined ? String(timeValue) : '',
      level, source, format: 'json', message, raw: line,
    });
  }

  function parseLogfmtLine(line, lineNo, fileName) {
    // Must start with key=value so ping lines containing time=..ms are
    // not mistaken for logfmt.
    if (!/^[\w.\-]+=(?:"|\S)/.test(line)) return null;
    if (!/(?:^|\s)(level|msg|message|time|ts)=/.test(line)) return null;
    const pairs = {};
    const re = /([\w.\-]+)=("(?:[^"\\]|\\.)*"|\S+)/g;
    let m;
    let count = 0;
    while ((m = re.exec(line)) !== null) {
      let value = m[2];
      if (value.startsWith('"')) {
        try { value = JSON.parse(value); } catch (_) { value = value.slice(1, -1); }
      }
      pairs[m[1]] = value;
      count += 1;
    }
    if (count < 2) return null;
    const timeValue = pairs.time ?? pairs.ts ?? pairs.timestamp;
    const timestampMs = parseTimestampValue(timeValue);
    const level = normalizeLevel(pairs.level ?? pairs.severity ?? pairs.lvl);
    const source = pairs.logger || pairs.app || pairs.source || pairs.host || '';
    let message = pairs.msg || pairs.message || '';
    const extras = Object.entries(pairs)
      .filter(([k]) => !['time', 'ts', 'timestamp', 'level', 'severity', 'lvl', 'msg', 'message', 'logger', 'app', 'source'].includes(k))
      .map(([k, v]) => `${k}=${v}`);
    if (extras.length > 0) {
      message = message ? `${message} (${extras.join(' ')})` : extras.join(' ');
    }
    return makeEntry({
      lineNo, fileName, timestampMs,
      rawTimestamp: timeValue !== undefined ? String(timeValue) : '',
      level, source, format: 'logfmt', message, raw: line,
    });
  }

  function parseSyslog5424(line, lineNo, fileName) {
    const m = /^<(\d{1,3})>(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(?:-|\[[^\]]*\](?:\[[^\]]*\])*)\s+(.*)$/.exec(line);
    if (!m) return null;
    const pri = Number(m[1]);
    const level = levelFromSyslogSeverity(pri % 8);
    const timestampMs = m[3] === '-' ? null : parseTimestampValue(m[3]);
    const host = m[4] === '-' ? '' : m[4];
    const app = m[5] === '-' ? '' : m[5];
    return makeEntry({
      lineNo, fileName, timestampMs, rawTimestamp: m[3],
      level, source: app || host, host: host || app,
      format: 'syslog', message: m[8], raw: line,
    });
  }

  function parseSyslog3164(line, lineNo, fileName) {
    const m = /^([A-Za-z]{3})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(\S+)\s+([^:\s\[]+)(?:\[(\d+)\])?:\s*(.*)$/.exec(line);
    if (!m) return null;
    const monthIdx = MONTHS[m[1].toLowerCase()];
    if (monthIdx === undefined) return null;
    const now = new Date();
    let year = now.getFullYear();
    let ts = buildLocalTimestamp(year, monthIdx, Number(m[2]),
      Number(m[3]), Number(m[4]), Number(m[5]), 0);
    if (ts === null) return null;
    // RFC3164 has no year: a date more than a day in the future is last year's.
    if (ts - now.getTime() > 24 * 3600 * 1000) {
      year -= 1;
      ts = buildLocalTimestamp(year, monthIdx, Number(m[2]),
        Number(m[3]), Number(m[4]), Number(m[5]), 0);
    }
    const host = m[6];
    const app = m[7];
    // Message may itself start with a severity keyword.
    const inner = parseLevelAndSource(m[9]);
    return makeEntry({
      lineNo, fileName, timestampMs: ts,
      rawTimestamp: line.slice(0, line.indexOf(host)).trim(),
      level: inner.level || 'info', source: app, host,
      format: 'syslog', message: inner.message || m[9], raw: line,
    });
  }

  function parseApacheAccess(line, lineNo, fileName) {
    const m = /^(\S+)\s+\S+\s+(\S+)\s+\[(\d{1,2})\/([A-Za-z]{3})\/(\d{4}):(\d{1,2}):(\d{2}):(\d{2})\s+([+-]\d{4})\]\s+"(\S+)\s+([^"]*?)(?:\s+HTTP\/[\d.]+)?"\s+(\d{3})\s+(\S+)(?:\s+"([^"]*)"\s+"([^"]*)")?/.exec(line);
    if (!m) return null;
    const monthIdx = MONTHS[m[4].toLowerCase()];
    if (monthIdx === undefined) return null;
    const offsetSign = m[9][0] === '-' ? -1 : 1;
    const offsetMs = offsetSign *
      (Number(m[9].slice(1, 3)) * 3600 + Number(m[9].slice(3, 5)) * 60) * 1000;
    const timestampMs =
      Date.UTC(Number(m[5]), monthIdx, Number(m[3]),
        Number(m[6]), Number(m[7]), Number(m[8])) - offsetMs;
    const status = Number(m[12]);
    const level = status >= 500 ? 'error' : status >= 400 ? 'warning' : 'info';
    const message = `${m[10]} ${m[11]} ${status} ${m[13]} bytes` +
      (m[2] && m[2] !== '-' ? ` user=${m[2]}` : '');
    return makeEntry({
      lineNo, fileName, timestampMs,
      rawTimestamp: `${m[3]}/${m[4]}/${m[5]}:${m[6]}:${m[7]}:${m[8]} ${m[9]}`,
      level, source: 'http', host: m[1],
      format: 'apache-access', message, raw: line,
    });
  }

  function parseApacheError(line, lineNo, fileName) {
    // [Sun Dec 20 15:04:05.123456 2026] [error] [pid 123] [client 1.2.3.4] message
    const m = /^\[[A-Za-z]{3} ([A-Za-z]{3}) (\d{1,2}) (\d{1,2}):(\d{2}):(\d{2})(?:\.(\d+))? (\d{4})\]\s+\[([^\]]+)\]\s*(.*)$/.exec(line);
    if (!m) return null;
    const monthIdx = MONTHS[m[1].toLowerCase()];
    if (monthIdx === undefined) return null;
    const ts = buildLocalTimestamp(Number(m[7]), monthIdx, Number(m[2]),
      Number(m[3]), Number(m[4]), Number(m[5]), normalizeMillis(m[6]));
    if (ts === null) return null;
    const level = normalizeLevel(m[8].split(':')[0]);
    const clientMatch = /\[client ([^\]]+)\]/.exec(m[9]);
    const cleaned = m[9]
      .replace(/\[pid [^\]]+\]\s*/g, '')
      .replace(/\[client [^\]]+\]\s*/g, '');
    const inner = parseLevelAndSource(cleaned);
    return makeEntry({
      lineNo, fileName, timestampMs: ts,
      rawTimestamp: line.slice(1, line.indexOf(']')),
      level: level || inner.level, source: 'apache',
      host: clientMatch ? clientMatch[1].split(':')[0] : 'apache',
      format: 'apache-error', message: inner.message, raw: line,
    });
  }

  function parsePlainSeverity(line, lineNo, fileName) {
    // Severity keyword at/near the start: "ERROR ...", "[WARN] ...",
    // "2026-... " is handled earlier; here there is no timestamp.
    const m = new RegExp(
      `^\\s*\\[?(${LEVEL_WORDS})\\]?(?=[:\\s\\-|]|$)\\s*[:\\-|]?\\s*(.*)$`, 'i'
    ).exec(line);
    if (!m) return null;
    const level = normalizeLevel(m[1]);
    const inner = parseLevelAndSource(m[2]);
    return makeEntry({
      lineNo, fileName, timestampMs: null, rawTimestamp: '',
      level: level || inner.level, source: inner.source,
      format: 'plain', message: inner.message || m[2], raw: line,
    });
  }

  /**
   * Parse a single raw log line. Returns null when the line is not a
   * recognizable log entry (the stream parser may still treat it as a
   * multiline continuation). Entries from timestamp-less formats
   * (plain severity, JSON/logfmt without time) have timestampMs === null
   * here; createStreamParser resolves them by inheritance.
   */
  function parseLine(rawLine, lineNo, fileName) {
    const line = String(rawLine).replace(/^\uFEFF/, '').replace(/\r$/, '');
    const trimmed = line.trim();
    if (!trimmed) return null;

    let entry =
      parseJsonLine(trimmed, lineNo, fileName) ||
      parseSyslog5424(trimmed, lineNo, fileName) ||
      parseApacheAccess(trimmed, lineNo, fileName) ||
      parseApacheError(trimmed, lineNo, fileName) ||
      parseSyslog3164(trimmed, lineNo, fileName) ||
      parseLogfmtLine(trimmed, lineNo, fileName);
    if (entry) {
      entry.raw = line;
      return entry;
    }

    const tsMatch = matchGenericTimestamp(trimmed);
    if (tsMatch) {
      const inner = parseLevelAndSource(tsMatch.rest);
      entry = makeEntry({
        lineNo, fileName,
        timestampMs: tsMatch.timestampMs,
        rawTimestamp: tsMatch.rawTimestamp,
        level: inner.level, source: inner.source,
        format: 'generic', message: inner.message, raw: line,
      });
      if (PING_TYPES.has(entry.type)) entry.format = 'ping';
      return entry;
    }

    return parsePlainSeverity(trimmed, lineNo, fileName);
  }

  function formatDayKey(timestampMs) {
    const d = new Date(timestampMs);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  /**
   * Incremental line parser suitable for both full strings and chunked
   * file streams.
   *
   * Timestamp-less lines:
   * - A line with a severity keyword becomes its own entry and inherits
   *   the previous entry's timestamp (timestampInherited = true). If it
   *   appears before any timestamped entry it waits for the first real
   *   timestamp; if the whole file has none, entries get synthetic
   *   sequential timestamps from local midnight so sorting, ranges and
   *   the chart keep working.
   * - Any other line after an entry is a multiline continuation (stack
   *   trace): it is appended to the previous entry's message/raw and
   *   counted in continuationCount, never counted as unparsed.
   * - Lines before the first entry that are not severity lines, and
   *   lines that look like a broken timestamp, stay unparsed.
   */
  function createStreamParser(options) {
    const fileName = (options && options.fileName) || '';
    const entries = [];
    const unparsedSamples = [];
    const formats = {};
    const typesSet = new Set();
    const hostsSet = new Set();
    const daysSet = new Set();

    let buffer = '';
    let lineNo = 0;
    let ignoredBlankLines = 0;
    let unparsedCount = 0;
    let continuationLines = 0;
    let minTimestampMs = Infinity;
    let maxTimestampMs = -Infinity;
    let isSorted = true;
    let lastTimestampMs = -Infinity;
    let lastEntry = null;
    const pendingNoTimestamp = [];

    function registerEntry(entry) {
      formats[entry.format] = (formats[entry.format] || 0) + 1;
      typesSet.add(entry.type);
      if (entry.host) hostsSet.add(entry.host);
      if (entry.source) hostsSet.add(entry.source);
      if (entry.timestampMs !== null) {
        if (entry.timestampMs < lastTimestampMs) isSorted = false;
        lastTimestampMs = entry.timestampMs;
        if (entry.timestampMs < minTimestampMs) minTimestampMs = entry.timestampMs;
        if (entry.timestampMs > maxTimestampMs) maxTimestampMs = entry.timestampMs;
        daysSet.add(formatDayKey(entry.timestampMs));
      }
      entries.push(entry);
      lastEntry = entry;
    }

    function resolvePending(timestampMs) {
      for (const entry of pendingNoTimestamp) {
        entry.timestampMs = timestampMs;
        entry.timestampInherited = true;
        daysSet.add(formatDayKey(timestampMs));
        if (timestampMs < minTimestampMs) minTimestampMs = timestampMs;
        if (timestampMs > maxTimestampMs) maxTimestampMs = timestampMs;
      }
      pendingNoTimestamp.length = 0;
    }

    function processLine(line) {
      lineNo += 1;
      const trimmed = line.trim();
      if (!trimmed) {
        ignoredBlankLines += 1;
        return;
      }

      const entry = parseLine(line, lineNo, fileName);
      if (entry) {
        if (entry.timestampMs === null) {
          if (lastEntry && lastEntry.timestampMs !== null) {
            entry.timestampMs = lastEntry.timestampMs;
            entry.timestampInherited = true;
          } else {
            pendingNoTimestamp.push(entry);
          }
        } else if (pendingNoTimestamp.length > 0) {
          resolvePending(entry.timestampMs);
        }
        registerEntry(entry);
        return;
      }

      if (lastEntry && !TIMESTAMP_LIKE_RE.test(trimmed)) {
        // Multiline continuation, e.g. a stack trace under an ERROR line.
        const text = line.replace(/\r$/, '');
        lastEntry.message += `\n${text}`;
        lastEntry.raw += `\n${text}`;
        lastEntry.continuationCount += 1;
        continuationLines += 1;
        return;
      }

      unparsedCount += 1;
      if (unparsedSamples.length < 20) {
        unparsedSamples.push({ lineNo, text: line.replace(/\r$/, '') });
      }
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

      if (pendingNoTimestamp.length > 0) {
        // No real timestamp anywhere in the file: synthetic sequential
        // timestamps from local midnight, one second apart, in file order.
        const now = new Date();
        const base = new Date(
          now.getFullYear(), now.getMonth(), now.getDate()
        ).getTime();
        pendingNoTimestamp.forEach((entry, i) => {
          entry.timestampMs = base + i * 1000;
          entry.timestampInherited = true;
          daysSet.add(formatDayKey(entry.timestampMs));
        });
        if (base < minTimestampMs) minTimestampMs = base;
        const lastSynthetic = base + (pendingNoTimestamp.length - 1) * 1000;
        if (lastSynthetic > maxTimestampMs) maxTimestampMs = lastSynthetic;
        pendingNoTimestamp.length = 0;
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
        continuationLines,
        formats,
        types: Array.from(typesSet),
        minTimestampMs: entries.length > 0 ? minTimestampMs : null,
        maxTimestampMs: entries.length > 0 ? maxTimestampMs : null,
        hosts: Array.from(hostsSet).sort(),
        days: Array.from(daysSet).sort(),
      };
    }

    return { pushChunk, finish };
  }

  function parseText(text, options) {
    const parser = createStreamParser(options);
    parser.pushChunk(text || '');
    return parser.finish();
  }

  function mergeParsedDatasets(datasets) {
    const entries = [];
    const hostsSet = new Set();
    const daysSet = new Set();
    const typesSet = new Set();
    const formats = {};
    const unparsedSamples = [];
    let totalLines = 0;
    let ignoredBlankLines = 0;
    let unparsedCount = 0;
    let continuationLines = 0;
    let minTimestampMs = Infinity;
    let maxTimestampMs = -Infinity;

    for (const ds of datasets) {
      if (!ds) continue;
      totalLines += ds.totalLines || 0;
      ignoredBlankLines += ds.ignoredBlankLines || 0;
      unparsedCount += ds.unparsedCount || 0;
      continuationLines += ds.continuationLines || 0;
      for (const s of ds.unparsedSamples || []) {
        if (unparsedSamples.length < 20) unparsedSamples.push(s);
      }
      for (const h of ds.hosts || []) hostsSet.add(h);
      for (const d of ds.days || []) daysSet.add(d);
      for (const t of ds.types || []) typesSet.add(t);
      for (const [name, count] of Object.entries(ds.formats || {})) {
        formats[name] = (formats[name] || 0) + count;
      }
      if (ds.minTimestampMs !== null && ds.minTimestampMs < minTimestampMs) {
        minTimestampMs = ds.minTimestampMs;
      }
      if (ds.maxTimestampMs !== null && ds.maxTimestampMs > maxTimestampMs) {
        maxTimestampMs = ds.maxTimestampMs;
      }
      for (const e of ds.entries || []) {
        entries.push(e);
        typesSet.add(e.type);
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
      continuationLines,
      formats,
      types: Array.from(typesSet),
      minTimestampMs: entries.length > 0 ? minTimestampMs : null,
      maxTimestampMs: entries.length > 0 ? maxTimestampMs : null,
      hosts: Array.from(hostsSet).sort(),
      days: Array.from(daysSet).sort(),
    };
  }

  return {
    EVENT_TYPES,
    normalizeLevel,
    parseLine,
    parseText,
    createStreamParser,
    mergeParsedDatasets,
    formatDayKey,
  };
});
