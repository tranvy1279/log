(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LogAnalytics = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ERROR_TYPES = new Set([
    'fatal', 'error', 'general_failure', 'timeout', 'unreachable',
  ]);

  const KNOWN_TYPES = [
    'reply', 'general_failure', 'timeout', 'unreachable',
    'fatal', 'error', 'warning', 'info', 'debug', 'other',
  ];

  function isErrorType(type) {
    return ERROR_TYPES.has(type);
  }

  /**
   * Binary search: first index with entry.timestampMs >= targetMs.
   */
  function lowerBound(entries, targetMs) {
    let lo = 0;
    let hi = entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (entries[mid].timestampMs < targetMs) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  /**
   * Binary search: first index with entry.timestampMs > targetMs.
   */
  function upperBound(entries, targetMs) {
    let lo = 0;
    let hi = entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (entries[mid].timestampMs <= targetMs) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  /**
   * Slice entries strictly within [startMs, endMs] inclusive.
   */
  function sliceByTimeRange(entries, startMs, endMs) {
    if (!entries || entries.length === 0) return [];
    const startIdx =
      startMs !== null && startMs !== undefined && !Number.isNaN(startMs)
        ? lowerBound(entries, startMs)
        : 0;
    const endIdx =
      endMs !== null && endMs !== undefined && !Number.isNaN(endMs)
        ? upperBound(entries, endMs)
        : entries.length;

    if (startIdx >= endIdx) return [];
    return entries.slice(startIdx, endIdx);
  }

  function buildSearchMatcher(searchQuery) {
    const q = (searchQuery || '').trim();
    if (!q) return null;

    if (q.length >= 2 && q.startsWith('/')) {
      const lastSlash = q.lastIndexOf('/');
      if (lastSlash > 0) {
        const pattern = q.slice(1, lastSlash);
        const flags = q.slice(lastSlash + 1) || 'i';
        try {
          const re = new RegExp(pattern, flags.replace(/g/g, ''));
          return (entry) => re.test(entry.raw) || re.test(String(entry.lineNo));
        } catch (_) {
          // Fall through to plain substring match if regex syntax is incomplete.
        }
      }
    }

    // Plain search: whitespace-separated terms are ANDed; a term
    // prefixed with "-" excludes lines containing it, e.g.
    // "error -timeout" or "-healthcheck". "#123" matches a line number.
    const terms = q.split(/\s+/).filter(Boolean);
    const includes = [];
    const excludes = [];
    for (const term of terms) {
      if (term.startsWith('-') && term.length > 1) {
        excludes.push(term.slice(1).toLowerCase());
      } else {
        includes.push(term.toLowerCase());
      }
    }
    const termMatches = (entry, term) => {
      if (term.startsWith('#')) {
        return String(entry.lineNo) === term.slice(1);
      }
      return (
        entry.raw.toLowerCase().includes(term) ||
        String(entry.lineNo).includes(term)
      );
    };
    return (entry) =>
      includes.every((term) => termMatches(entry, term)) &&
      !excludes.some((term) => termMatches(entry, term));
  }

  function normalizeTypeSet(types) {
    if (!types) return null;
    if (types instanceof Set) return types;
    if (Array.isArray(types)) return new Set(types);
    if (typeof types === 'object') {
      const set = new Set();
      for (const [k, v] of Object.entries(types)) {
        if (v) set.add(k);
      }
      return set;
    }
    return null;
  }

  /**
   * Count event types within a slice (e.g., before type-checkbox filtering).
   */
  function countByType(entries) {
    const counts = { errorTotal: 0, total: entries.length };
    for (const t of KNOWN_TYPES) counts[t] = 0;
    for (let i = 0; i < entries.length; i += 1) {
      const t = entries[i].type;
      if (!Object.prototype.hasOwnProperty.call(counts, t)) {
        counts[t] = 0;
      }
      counts[t] += 1;
      if (ERROR_TYPES.has(t)) {
        counts.errorTotal += 1;
      }
    }
    return counts;
  }

  /**
   * Filter log entries by time range, event types, latency bounds, host, search, and transitions.
   */
  function filterEntries(entries, filter) {
    const opts = filter || {};
    const timeSlice = sliceByTimeRange(entries, opts.startMs, opts.endMs);
    const timeWindowCounts = countByType(timeSlice);

    const typeSet = normalizeTypeSet(opts.types);
    const hasMinLat =
      opts.minLatencyMs !== null &&
      opts.minLatencyMs !== undefined &&
      opts.minLatencyMs !== '' &&
      !Number.isNaN(Number(opts.minLatencyMs));
    const hasMaxLat =
      opts.maxLatencyMs !== null &&
      opts.maxLatencyMs !== undefined &&
      opts.maxLatencyMs !== '' &&
      !Number.isNaN(Number(opts.maxLatencyMs));
    const minLat = hasMinLat ? Number(opts.minLatencyMs) : null;
    const maxLat = hasMaxLat ? Number(opts.maxLatencyMs) : null;
    const hostFilter = opts.host && opts.host !== 'all' ? opts.host : '';
    const bookmarkKeys =
      opts.onlyBookmarks && opts.bookmarkedKeys
        ? opts.bookmarkedKeys instanceof Set
          ? opts.bookmarkedKeys
          : new Set(opts.bookmarkedKeys)
        : null;
    const matcher = buildSearchMatcher(opts.search);
    const onlyTransitions = Boolean(opts.onlyTransitions);
    const gapThresholdMs =
      opts.gapThresholdMs && opts.gapThresholdMs > 0
        ? opts.gapThresholdMs
        : 10000;

    const filtered = [];
    for (let i = 0; i < timeSlice.length; i += 1) {
      const entry = timeSlice[i];

      if (typeSet && !typeSet.has(entry.type)) {
        continue;
      }

      if (
        hostFilter &&
        entry.host !== hostFilter &&
        entry.source !== hostFilter
      ) {
        continue;
      }

      if (
        bookmarkKeys &&
        !bookmarkKeys.has(
          `${entry.fileName || ''}:${entry.lineNo}:${entry.timestampMs}`
        )
      ) {
        continue;
      }

      if (minLat !== null || maxLat !== null) {
        if (entry.latencyMs === null || entry.latencyMs === undefined) {
          continue;
        }
        if (minLat !== null && entry.latencyMs < minLat) continue;
        if (maxLat !== null && entry.latencyMs > maxLat) continue;
      }

      if (matcher && !matcher(entry)) {
        continue;
      }

      if (onlyTransitions) {
        const prev = i > 0 ? timeSlice[i - 1] : null;
        const next = i < timeSlice.length - 1 ? timeSlice[i + 1] : null;
        const typeChangedFromPrev = !prev || prev.type !== entry.type;
        const typeChangesToNext = !next || next.type !== entry.type;
        const isGapAfterPrev =
          prev && entry.timestampMs - prev.timestampMs >= gapThresholdMs;
        const isGapBeforeNext =
          next && next.timestampMs - entry.timestampMs >= gapThresholdMs;
        if (!typeChangedFromPrev && !typeChangesToNext && !isGapAfterPrev && !isGapBeforeNext) {
          continue;
        }
      }

      filtered.push(entry);
    }

    return {
      timeSlice,
      entries: filtered,
      timeWindowCounts,
    };
  }

  function percentile(sortedAsc, p) {
    if (sortedAsc.length === 0) return null;
    if (sortedAsc.length === 1) return sortedAsc[0];
    const idx = (sortedAsc.length - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return sortedAsc[lo];
    const weight = idx - lo;
    return sortedAsc[lo] * (1 - weight) + sortedAsc[hi] * weight;
  }

  /**
   * Compute KPI and latency summary statistics over a set of entries.
   */
  function computeStats(entries) {
    const counts = countByType(entries);
    if (entries.length === 0) {
      return {
        counts,
        availabilityPct: null,
        lossPct: null,
        minLatencyMs: null,
        maxLatencyMs: null,
        avgLatencyMs: null,
        medianLatencyMs: null,
        p95LatencyMs: null,
        jitterMs: null,
        subMsCount: 0,
        latencySampleCount: 0,
        durationMs: 0,
        medianIntervalMs: 1000,
      };
    }

    const latencies = [];
    const intervals = [];
    let latencySum = 0;
    let subMsCount = 0;
    let jitterSum = 0;
    let jitterSamples = 0;
    let prevReplyLatency = null;

    for (let i = 0; i < entries.length; i += 1) {
      const e = entries[i];
      if (i > 0) {
        const dt = e.timestampMs - entries[i - 1].timestampMs;
        if (dt >= 0) intervals.push(dt);
      }

      if (e.type === 'reply' && e.latencyMs !== null && e.latencyMs !== undefined) {
        latencies.push(e.latencyMs);
        latencySum += e.latencyMs;
        if (e.isSubMs) subMsCount += 1;
        if (prevReplyLatency !== null) {
          jitterSum += Math.abs(e.latencyMs - prevReplyLatency);
          jitterSamples += 1;
        }
        prevReplyLatency = e.latencyMs;
      } else {
        prevReplyLatency = null;
      }
    }

    latencies.sort((a, b) => a - b);
    intervals.sort((a, b) => a - b);

    // Availability/loss only mean something for ping-style logs where
    // replies are the success signal.
    const measurableTotal = counts.reply + counts.errorTotal;
    const availabilityPct =
      counts.reply > 0 && measurableTotal > 0
        ? (counts.reply / measurableTotal) * 100
        : null;
    const lossPct =
      counts.reply > 0 && measurableTotal > 0
        ? (counts.errorTotal / measurableTotal) * 100
        : null;

    const medianIntervalMs =
      intervals.length > 0 ? percentile(intervals, 0.5) : 1000;

    return {
      counts,
      availabilityPct,
      lossPct,
      minLatencyMs: latencies.length > 0 ? latencies[0] : null,
      maxLatencyMs: latencies.length > 0 ? latencies[latencies.length - 1] : null,
      avgLatencyMs: latencies.length > 0 ? latencySum / latencies.length : null,
      medianLatencyMs: percentile(latencies, 0.5),
      p95LatencyMs: percentile(latencies, 0.95),
      jitterMs: jitterSamples > 0 ? jitterSum / jitterSamples : null,
      subMsCount,
      latencySampleCount: latencies.length,
      durationMs:
        entries[entries.length - 1].timestampMs - entries[0].timestampMs,
      medianIntervalMs,
    };
  }

  /**
   * Detect consecutive error outages and significant logging gaps in chronological entries.
   */
  function detectIncidents(entries, options) {
    if (!entries || entries.length === 0) {
      return { outages: [], gaps: [], incidents: [], gapThresholdMs: 10000 };
    }

    const opts = options || {};
    let gapThresholdMs = opts.gapThresholdMs;
    if (!gapThresholdMs) {
      const stats = computeStats(entries);
      const baseInterval = Math.max(1000, stats.medianIntervalMs || 1000);
      gapThresholdMs = Math.max(10000, baseInterval * 5);
    }

    const outages = [];
    const gaps = [];
    let currentOutage = null;

    function closeOutage(recoveredAtMs) {
      if (!currentOutage) return;
      currentOutage.recoveredAtMs = recoveredAtMs || null;
      currentOutage.ongoingAtEnd = recoveredAtMs === null;
      outages.push(currentOutage);
      currentOutage = null;
    }

    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i];

      if (i > 0) {
        const prev = entries[i - 1];
        const deltaMs = entry.timestampMs - prev.timestampMs;
        if (deltaMs >= gapThresholdMs) {
          if (currentOutage) {
            closeOutage(null);
          }
          gaps.push({
            kind: 'gap',
            startMs: prev.timestampMs,
            endMs: entry.timestampMs,
            durationMs: deltaMs,
            startLineNo: prev.lineNo,
            endLineNo: entry.lineNo,
            prevType: prev.type,
            nextType: entry.type,
          });
        }
      }

      if (isErrorType(entry.type)) {
        if (!currentOutage) {
          currentOutage = {
            kind: 'outage',
            startMs: entry.timestampMs,
            endMs: entry.timestampMs,
            durationMs: 0,
            count: 0,
            breakdown: {
              fatal: 0,
              error: 0,
              general_failure: 0,
              timeout: 0,
              unreachable: 0,
            },
            startLineNo: entry.lineNo,
            endLineNo: entry.lineNo,
            recoveredAtMs: null,
            ongoingAtEnd: false,
          };
        }
        currentOutage.endMs = entry.timestampMs;
        currentOutage.durationMs = entry.timestampMs - currentOutage.startMs;
        currentOutage.count += 1;
        currentOutage.endLineNo = entry.lineNo;
        if (
          Object.prototype.hasOwnProperty.call(
            currentOutage.breakdown,
            entry.type
          )
        ) {
          currentOutage.breakdown[entry.type] += 1;
        }
      } else if (currentOutage) {
        closeOutage(entry.timestampMs);
      }
    }

    if (currentOutage) {
      closeOutage(null);
    }

    const incidents = [...outages, ...gaps].sort(
      (a, b) => a.startMs - b.startMs
    );

    return {
      outages,
      gaps,
      incidents,
      gapThresholdMs,
    };
  }

  function escapeCsvCell(value) {
    const str = value === null || value === undefined ? '' : String(value);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function exportToTxt(entries) {
    return entries.map((e) => e.raw).join('\r\n');
  }

  function exportToCsv(entries) {
    const header = [
      'Line',
      'Timestamp',
      'EventType',
      'Level',
      'Source',
      'Format',
      'Host',
      'LatencyMs',
      'Bytes',
      'TTL',
      'Message',
    ].join(',');
    const rows = entries.map((e) =>
      [
        e.lineNo,
        e.rawTimestamp,
        e.type,
        e.level || '',
        e.source || '',
        e.format || '',
        e.host,
        e.isSubMs ? '<1' : e.latencyMs !== null ? e.latencyMs : '',
        e.bytes !== null ? e.bytes : '',
        e.ttl !== null ? e.ttl : '',
        e.message,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
    return '\uFEFF' + [header, ...rows].join('\r\n');
  }

  return {
    ERROR_TYPES,
    KNOWN_TYPES,
    isErrorType,
    sliceByTimeRange,
    countByType,
    filterEntries,
    computeStats,
    detectIncidents,
    exportToTxt,
    exportToCsv,
  };
});
