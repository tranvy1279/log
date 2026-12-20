(function () {
  'use strict';

  const { parseText, createStreamParser, mergeParsedDatasets } = window.LogParser;
  const { filterEntries, computeStats, detectIncidents, exportToTxt, exportToCsv } =
    window.LogAnalytics;
  const { createTimelineChart } = window.PingChart;

  const ROW_HEIGHT = 34;
  const OVERSCAN = 12;
  const CHUNK_BYTES = 2 * 1024 * 1024;

  const EVENT_LABELS = {
    fatal: 'Fatal',
    error: 'Error',
    general_failure: 'General failure',
    timeout: 'Timed out',
    unreachable: 'Unreachable',
    warning: 'Warning',
    reply: 'Reply',
    info: 'Info',
    debug: 'Debug',
    other: 'Khác',
  };
  const TYPE_ORDER = [
    'fatal', 'error', 'general_failure', 'timeout', 'unreachable',
    'warning', 'reply', 'info', 'debug', 'other',
  ];
  const ERROR_TYPE_LIST = [
    'fatal', 'error', 'general_failure', 'timeout', 'unreachable',
  ];
  const FORMAT_LABELS = {
    ping: 'Ping',
    json: 'JSON Lines',
    logfmt: 'logfmt',
    syslog: 'Syslog',
    'apache-access': 'Apache access',
    'apache-error': 'Apache error',
    generic: 'Timestamp + level',
    plain: 'Severity thuần',
  };
  const BOOKMARK_STORAGE_KEY = 'logchecker.bookmarks.v1';
  const RECENT_RANGES_STORAGE_KEY = 'logchecker.recentRanges.v1';
  const PRESET_LABELS = {
    all: 'Toàn bộ',
    '15m': '15 phút cuối',
    '1h': '1 giờ cuối',
    '6h': '6 giờ cuối',
    '24h': '24 giờ cuối',
  };

  function loadRecentRanges() {
    try {
      const raw = window.localStorage.getItem(RECENT_RANGES_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(
          (r) =>
            r &&
            Number.isFinite(r.startMs) &&
            Number.isFinite(r.endMs) &&
            r.endMs >= r.startMs
        )
        .slice(0, 5);
    } catch (_) {
      return [];
    }
  }

  function loadBookmarks() {
    try {
      const raw = window.localStorage.getItem(BOOKMARK_STORAGE_KEY);
      return new Set(raw ? JSON.parse(raw) : []);
    } catch (_) {
      return new Set();
    }
  }

  const SAMPLE_LOG = [
    '18-Dec-26 14:51:46.77 - Reply from 192.168.1.1: bytes=32 time=5ms TTL=64',
    '18-Dec-26 14:51:47.85 - Reply from 192.168.1.1: bytes=32 time=6ms TTL=64',
    '18-Dec-26 14:51:48.95 - Reply from 192.168.1.1: bytes=32 time=7ms TTL=64',
    '18-Dec-26 14:51:50.07 - Reply from 192.168.1.1: bytes=32 time=8ms TTL=64',
    '18-Dec-26 14:51:51.20 - Reply from 192.168.1.1: bytes=32 time=5ms TTL=64',
    '18-Dec-26 14:51:52.32 - Reply from 192.168.1.1: bytes=32 time=8ms TTL=64',
    '18-Dec-26 14:51:53.44 - Reply from 192.168.1.1: bytes=32 time=4ms TTL=64',
    '18-Dec-26 14:51:54.57 - Reply from 192.168.1.1: bytes=32 time=4ms TTL=64',
    '18-Dec-26 14:51:55.72 - Reply from 192.168.1.1: bytes=32 time=9ms TTL=64',
    '18-Dec-26 14:53:50.01 - Reply from 192.168.1.1: bytes=32 time=4ms TTL=64',
    '18-Dec-26 14:53:51.12 - Reply from 192.168.1.1: bytes=32 time=3ms TTL=64',
    '18-Dec-26 14:53:52.21 - Reply from 192.168.1.1: bytes=32 time=5ms TTL=64',
    '18-Dec-26 14:53:53.29 - Reply from 192.168.1.1: bytes=32 time=6ms TTL=64',
    '18-Dec-26 14:53:54.39 - Reply from 192.168.1.1: bytes=32 time=3ms TTL=64',
    '18-Dec-26 14:53:55.45 - Reply from 192.168.1.1: bytes=32 time=2ms TTL=64',
    '18-Dec-26 14:53:56.56 - Reply from 192.168.1.1: bytes=32 time=4ms TTL=64',
    '18-Dec-26 14:53:57.64 - Reply from 192.168.1.1: bytes=32 time=5ms TTL=64',
    '18-Dec-26 14:53:58.76 - Reply from 192.168.1.1: bytes=32 time=4ms TTL=64',
    '18-Dec-26 14:53:59.92 - Reply from 192.168.1.1: bytes=32 time=3ms TTL=64',
    '18-Dec-26 14:54:01.17 - Reply from 192.168.1.1: bytes=32 time=4ms TTL=64',
    '18-Dec-26 14:54:02.31 - Reply from 192.168.1.1: bytes=32 time=3ms TTL=64',
    '18-Dec-26 14:54:03.44 - Reply from 192.168.1.1: bytes=32 time=3ms TTL=64',
    '18-Dec-26 14:54:04.53 - Reply from 192.168.1.1: bytes=32 time=4ms TTL=64',
    '18-Dec-26 14:54:05.63 - Reply from 192.168.1.1: bytes=32 time=7ms TTL=64',
    '18-Dec-26 14:54:06.70 - General failure.',
    '18-Dec-26 14:54:07.89 - General failure.',
    '18-Dec-26 14:54:09.05 - General failure.',
    '18-Dec-26 14:54:10.16 - General failure.',
    '18-Dec-26 14:54:11.37 - General failure.',
    '18-Dec-26 14:54:12.53 - General failure.',
    '18-Dec-26 14:54:13.70 - General failure.',
    '18-Dec-26 14:54:15.13 - General failure.',
    '18-Dec-26 14:54:16.30 - General failure.',
    '18-Dec-26 14:54:17.43 - General failure.',
    '18-Dec-26 14:54:18.64 - General failure.',
    '18-Dec-26 14:54:19.81 - General failure.',
    '18-Dec-26 14:54:20.94 - General failure.',
    '18-Dec-26 14:54:22.15 - General failure.',
    '18-Dec-26 14:54:23.28 - General failure.',
    '18-Dec-26 14:54:24.35 - General failure.',
    '18-Dec-26 14:54:25.44 - General failure.',
    '18-Dec-26 14:54:26.53 - General failure.',
    '18-Dec-26 14:54:27.64 - General failure.',
    '18-Dec-26 14:54:28.84 - General failure.',
    '18-Dec-26 14:54:30.05 - General failure.',
    '18-Dec-26 14:54:31.20 - General failure.',
    '18-Dec-26 14:54:32.41 - General failure.',
    '18-Dec-26 14:54:33.59 - General failure.',
    '18-Dec-26 14:54:34.78 - General failure.',
    '18-Dec-26 14:54:35.95 - General failure.',
    '18-Dec-26 14:54:37.17 - General failure.',
    '18-Dec-26 14:54:38.33 - General failure.',
    '18-Dec-26 14:54:39.50 - Request timed out.',
    '18-Dec-26 14:54:42.31 - Request timed out.',
    '18-Dec-26 14:54:45.30 - Request timed out.',
    '18-Dec-26 14:54:48.34 - Request timed out.',
    '18-Dec-26 14:54:51.30 - Request timed out.',
    '18-Dec-26 14:54:54.27 - Request timed out.',
    '{"time":"2026-12-18T14:55:10+07:00","level":"error","msg":"database timeout","service":"api"}',
    '2026-12-18 14:55:12,123 WARN [main] com.example.App - retrying connection',
    'Dec 18 14:55:15 myhost sshd[123]: Accepted password for vy',
    '172.17.50.10 - vy [18/Dec/2026:14:55:20 +0700] "GET /index.html HTTP/1.1" 200 1234 "-" "Mozilla"',
    'ERROR plain severity line without timestamp',
    'java.lang.Exception: sample stack trace',
    '\tat com.example.App.main(App.java:10)',
    '2026-12-18 14:56:00 INFO recovered',
  ].join('\r\n');

  const els = {
    fileInput: document.getElementById('fileInput'),
    btnPickFile: document.getElementById('btnPickFile'),
    btnDropPick: document.getElementById('btnDropPick'),
    btnLoadSample: document.getElementById('btnLoadSample'),
    btnReloadFile: document.getElementById('btnReloadFile'),
    btnExportTxt: document.getElementById('btnExportTxt'),
    btnExportCsv: document.getElementById('btnExportCsv'),

    fileMeta: document.getElementById('fileMeta'),
    fileNameLabel: document.getElementById('fileNameLabel'),
    fileRangeLabel: document.getElementById('fileRangeLabel'),
    unparsedBadge: document.getElementById('unparsedBadge'),
    formatLabel: document.getElementById('formatLabel'),

    parseProgressWrap: document.getElementById('parseProgressWrap'),
    parseProgressFill: document.getElementById('parseProgressFill'),
    parseProgressText: document.getElementById('parseProgressText'),

    emptyState: document.getElementById('emptyState'),
    dropzoneCard: document.getElementById('dropzoneCard'),
    workspace: document.getElementById('workspace'),
    dragOverlay: document.getElementById('dragOverlay'),
    toast: document.getElementById('toast'),

    startDate: document.getElementById('startDate'),
    startTime: document.getElementById('startTime'),
    endDate: document.getElementById('endDate'),
    endTime: document.getElementById('endTime'),
    timePicker: document.getElementById('timePicker'),
    btnTimeRange: document.getElementById('btnTimeRange'),
    timeRangeLabel: document.getElementById('timeRangeLabel'),
    timeRangePopover: document.getElementById('timeRangePopover'),
    recentRangesWrap: document.getElementById('recentRangesWrap'),
    recentRanges: document.getElementById('recentRanges'),
    btnApplyRange: document.getElementById('btnApplyRange'),
    btnCancelRange: document.getElementById('btnCancelRange'),
    btnClampRange: document.getElementById('btnClampRange'),
    btnSwapRange: document.getElementById('btnSwapRange'),
    rangeAvailable: document.getElementById('rangeAvailable'),
    rangeWarning: document.getElementById('rangeWarning'),
    rangeWarningText: document.getElementById('rangeWarningText'),
    timePresets: document.getElementById('timePresets'),
    dayPillsGroup: document.getElementById('dayPillsGroup'),
    dayPills: document.getElementById('dayPills'),

    eventTypeChips: document.getElementById('eventTypeChips'),
    btnTypeAll: document.getElementById('btnTypeAll'),
    btnTypeErrors: document.getElementById('btnTypeErrors'),
    btnTypeReply: document.getElementById('btnTypeReply'),

    minLatency: document.getElementById('minLatency'),
    maxLatency: document.getElementById('maxLatency'),
    hostFilter: document.getElementById('hostFilter'),
    searchInput: document.getElementById('searchInput'),
    btnSearch: document.getElementById('btnSearch'),
    btnFindPrev: document.getElementById('btnFindPrev'),
    btnFindNext: document.getElementById('btnFindNext'),
    onlyBookmarks: document.getElementById('onlyBookmarks'),
    onlyTransitions: document.getElementById('onlyTransitions'),
    btnResetFilters: document.getElementById('btnResetFilters'),

    kpiTotal: document.getElementById('kpiTotal'),
    kpiDuration: document.getElementById('kpiDuration'),
    kpiReply: document.getElementById('kpiReply'),
    kpiAvailability: document.getElementById('kpiAvailability'),
    kpiErrors: document.getElementById('kpiErrors'),
    kpiErrorBreakdown: document.getElementById('kpiErrorBreakdown'),
    kpiLatencyAvg: document.getElementById('kpiLatencyAvg'),
    kpiLatencyMinMax: document.getElementById('kpiLatencyMinMax'),
    kpiJitter: document.getElementById('kpiJitter'),
    kpiReplyLabel: document.getElementById('kpiReplyLabel'),
    kpiErrorsLabel: document.getElementById('kpiErrorsLabel'),
    kpiLatencyLabel: document.getElementById('kpiLatencyLabel'),
    kpiJitterLabel: document.getElementById('kpiJitterLabel'),
    kpiIncidentsCount: document.getElementById('kpiIncidentsCount'),

    timelineCanvas: document.getElementById('timelineCanvas'),
    chartTooltip: document.getElementById('chartTooltip'),
    chartBody: document.getElementById('chartBody'),
    btnZoomOut: document.getElementById('btnZoomOut'),
    btnResetZoom: document.getElementById('btnResetZoom'),
    btnToggleChart: document.getElementById('btnToggleChart'),
    selectedEventBar: document.getElementById('selectedEventBar'),
    selectedEventText: document.getElementById('selectedEventText'),
    btnClearSelection: document.getElementById('btnClearSelection'),
    btnGoDetail: document.getElementById('btnGoDetail'),
    btnBookmark: document.getElementById('btnBookmark'),
    tabIncidentsCount: document.getElementById('tabIncidentsCount'),
    tabDetailCount: document.getElementById('tabDetailCount'),

    incidentsSummary: document.getElementById('incidentsSummary'),
    incidentsList: document.getElementById('incidentsList'),

    matchCountBadge: document.getElementById('matchCountBadge'),
    logViewport: document.getElementById('logViewport'),
    virtualSpacer: document.getElementById('virtualSpacer'),
    virtualRows: document.getElementById('virtualRows'),
    tableEmptyMsg: document.getElementById('tableEmptyMsg'),
    btnScrollTop: document.getElementById('btnScrollTop'),
    btnScrollBottom: document.getElementById('btnScrollBottom'),
  };

  let appState = {
    sourceNames: [],
    serverInitialMode: false,
    dataset: null,
    rangeStartMs: null,
    rangeEndMs: null,
    zoomHistory: [],
    activePreset: 'all',
    activeDay: null,
    gapThresholdMs: 10000,
    gapByLineKey: new Map(),
    filteredEntries: [],
    timeSlice: [],
    appliedSearch: '',
    selectedEntryKey: null,
    selectedIncidentKey: null,
    activeTab: 'overview',
    tabHistory: [],
    bookmarks: loadBookmarks(),
    recentRanges: loadRecentRanges(),
    chartCollapsed: false,
    dragDepth: 0,
    toastTimer: null,
  };

  const chart = createTimelineChart(els.timelineCanvas, els.chartTooltip, {
    onRangeSelect: (t1, t2) => {
      pushZoomHistory();
      appState.activePreset = null;
      appState.activeDay = null;
      setTimeRange(t1, t2, true);
      updatePresetHighlight();
      applyFiltersAndRender();
    },
    onZoomOut: (factor) => {
      zoomOut(factor);
    },
    onEventSelect: (entry) => {
      selectEntry(entry, { scrollTable: true });
    },
  });

  function entryKey(entry) {
    return `${entry.fileName || ''}:${entry.lineNo}:${entry.timestampMs}`;
  }

  function selectEntry(entry, options) {
    if (!entry) return;
    appState.selectedEntryKey = entryKey(entry);
    chart.setSelected(entry);

    const label = EVENT_LABELS[entry.type] || entry.type;
    const hostText = entry.host ? ` • ${entry.host}` : '';
    els.selectedEventText.textContent =
      `#${entry.lineNo} • ${entry.rawTimestamp} • ${label}${hostText} • ${entry.message}`;
    els.selectedEventText.title = entry.raw;
    els.selectedEventBar.hidden = false;
    updateBookmarkButton();

    const idx = appState.filteredEntries.findIndex(
      (e) => entryKey(e) === appState.selectedEntryKey
    );
    if (options && options.scrollTable) {
      if (idx >= 0) {
        const viewportHeight = els.logViewport.clientHeight || 460;
        els.logViewport.scrollTop = Math.max(
          0,
          idx * ROW_HEIGHT - Math.floor(viewportHeight / 2)
        );
      } else {
        showToast('Sự kiện đã chọn đang bị bộ lọc hiện tại ẩn khỏi bảng');
      }
    }
    renderVirtualRows();
  }

  function clearSelection() {
    appState.selectedEntryKey = null;
    appState.selectedIncidentKey = null;
    chart.setSelected(null);
    els.selectedEventBar.hidden = true;
    els.selectedEventText.textContent = '';
    document
      .querySelectorAll('.incident-item.selected')
      .forEach((el) => {
        el.classList.remove('selected');
        el.setAttribute('aria-pressed', 'false');
      });
    renderVirtualRows();
  }

  function updateBookmarkButton() {
    const marked =
      appState.selectedEntryKey &&
      appState.bookmarks.has(appState.selectedEntryKey);
    els.btnBookmark.textContent = marked ? '★ Đã bookmark' : '☆ Bookmark';
  }

  function toggleBookmarkSelected() {
    if (!appState.selectedEntryKey) {
      showToast('Chọn một sự kiện trước rồi mới bookmark (phím B)');
      return;
    }
    const key = appState.selectedEntryKey;
    if (appState.bookmarks.has(key)) {
      appState.bookmarks.delete(key);
      showToast('Đã bỏ bookmark');
    } else {
      appState.bookmarks.add(key);
      showToast('Đã bookmark sự kiện (★)');
    }
    try {
      window.localStorage.setItem(
        BOOKMARK_STORAGE_KEY,
        JSON.stringify(Array.from(appState.bookmarks))
      );
    } catch (_) {
      // localStorage may be unavailable (file:// restrictions); the
      // bookmark still applies for this session.
    }
    updateBookmarkButton();
    if (els.onlyBookmarks.checked) {
      applyFiltersAndRender();
    } else {
      renderVirtualRows();
    }
  }

  function jumpToMatch(direction) {
    const entries = appState.filteredEntries;
    if (entries.length === 0) {
      showToast('Không có kết quả nào để nhảy tới');
      return;
    }
    const currentIdx = entries.findIndex(
      (e) => entryKey(e) === appState.selectedEntryKey
    );
    let nextIdx;
    if (currentIdx === -1) {
      nextIdx = direction > 0 ? 0 : entries.length - 1;
    } else {
      nextIdx = (currentIdx + direction + entries.length) % entries.length;
    }
    switchTab('detail');
    selectEntry(entries[nextIdx], { scrollTable: true });
  }

  function updateSearchPending() {
    const pending = els.searchInput.value !== appState.appliedSearch;
    els.btnSearch.classList.toggle('pending', pending);
    els.btnSearch.title = pending
      ? 'Có nội dung tìm kiếm chưa xác nhận — bấm để tìm (hoặc nhấn Enter)'
      : 'Xác nhận tìm kiếm (hoặc nhấn Enter)';
  }

  function applySearch() {
    appState.appliedSearch = els.searchInput.value;
    updateSearchPending();
    applyFiltersAndRender();
    if (appState.appliedSearch.trim()) {
      switchTab('detail');
    }
  }

  const TAB_NAMES = ['overview', 'incidents', 'detail'];

  function switchTab(name, options) {
    if (!TAB_NAMES.includes(name)) return;
    const pushHistory = !options || options.pushHistory !== false;
    if (name !== appState.activeTab && pushHistory) {
      appState.tabHistory.push(appState.activeTab);
    }
    appState.activeTab = name;
    for (const tabName of TAB_NAMES) {
      document.getElementById(`tab-${tabName}`).hidden = tabName !== name;
    }
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === name);
    });
    updateBackButtons();
    if (name === 'overview') {
      requestAnimationFrame(() => chart.render());
    } else if (name === 'detail') {
      renderVirtualRows();
    }
  }

  function goBackTab() {
    const prev = appState.tabHistory.pop();
    if (!prev) return;
    switchTab(prev, { pushHistory: false });
  }

  function updateBackButtons() {
    const hasHistory = appState.tabHistory.length > 0;
    document.querySelectorAll('[data-back]').forEach((btn) => {
      btn.disabled = !hasHistory;
      btn.title = hasHistory
        ? 'Trở về tab trước (Alt+←)'
        : 'Chưa có tab trước để trở về';
    });
  }

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(appState.toastTimer);
    appState.toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 2400);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatNumber(n) {
    return Number(n).toLocaleString('vi-VN');
  }

  function formatDuration(ms) {
    if (ms === null || ms === undefined || ms < 0) return '—';
    const totalSec = ms / 1000;
    if (totalSec < 1) return `${Math.round(ms)} ms`;
    if (totalSec < 60) return `${totalSec.toFixed(1)} giây`;
    const mins = Math.floor(totalSec / 60);
    const secs = Math.round(totalSec % 60);
    if (mins < 60) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hours < 24) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
  }

  function formatClock(ms) {
    const d = new Date(ms);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  }

  function formatShortDate(ms) {
    const d = new Date(ms);
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const yy = String(d.getFullYear()).slice(-2);
    return `${dd}/${mo}/${yy}`;
  }

  function formatDateInput(ms) {
    const d = new Date(ms);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function formatTimeInput(ms) {
    return formatClock(ms);
  }

  function parseDateTimeInputs(dateStr, timeStr, isEnd) {
    if (!dateStr) return null;
    const dateParts = dateStr.split('-').map(Number);
    if (dateParts.length !== 3 || dateParts.some(Number.isNaN)) return null;

    const fallbackTime = isEnd ? '23:59:59' : '00:00:00';
    const rawTime = (timeStr || fallbackTime).split(':').map(Number);
    const hh = rawTime[0] || 0;
    const mm = rawTime[1] || 0;
    const ss = rawTime[2] || 0;
    // 24h clock only: reject 24:00, 13:60, AM/PM leftovers, etc.
    if (rawTime.some(Number.isNaN) || hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) {
      return null;
    }
    const ms = isEnd ? 999 : 0;

    return new Date(dateParts[0], dateParts[1] - 1, dateParts[2], hh, mm, ss, ms).getTime();
  }

  function setTimeRange(startMs, endMs, syncInputs) {
    const ds = appState.dataset;
    if (!ds || ds.parsedCount === 0) return;

    const clampedStart = Math.max(ds.minTimestampMs, Math.min(ds.maxTimestampMs, startMs));
    const clampedEnd = Math.max(clampedStart, Math.min(ds.maxTimestampMs, endMs));
    appState.rangeStartMs = clampedStart;
    appState.rangeEndMs = clampedEnd;

    if (syncInputs) {
      els.startDate.value = formatDateInput(clampedStart);
      els.startTime.value = formatTimeInput(clampedStart);
      els.endDate.value = formatDateInput(clampedEnd);
      els.endTime.value = formatTimeInput(clampedEnd);
    }

    const isZoomed =
      clampedStart > ds.minTimestampMs + 999 || clampedEnd < ds.maxTimestampMs - 999;
    els.btnResetZoom.hidden = !isZoomed;
    els.btnZoomOut.hidden = !isZoomed;
    updateTimeRangeLabel();
    if (syncInputs) updateRangePending();
  }

  // Grafana-style compact field: always shows the applied range, prefixed
  // with the quick-range label while a preset is active.
  function updateTimeRangeLabel() {
    if (appState.rangeStartMs === null || appState.rangeEndMs === null) {
      els.timeRangeLabel.textContent = 'Chọn khoảng thời gian';
      return;
    }
    const presetLabel = PRESET_LABELS[appState.activePreset];
    const rangeText =
      `${formatFullDateTime(appState.rangeStartMs)} → ` +
      formatFullDateTime(appState.rangeEndMs);
    els.timeRangeLabel.textContent = presetLabel
      ? `${presetLabel} • ${rangeText}`
      : rangeText;
    els.btnTimeRange.title = `Khoảng thời gian đang xem: ${rangeText}`;
  }

  function syncRangeInputsToApplied() {
    if (appState.rangeStartMs === null || appState.rangeEndMs === null) return;
    els.startDate.value = formatDateInput(appState.rangeStartMs);
    els.startTime.value = formatTimeInput(appState.rangeStartMs);
    els.endDate.value = formatDateInput(appState.rangeEndMs);
    els.endTime.value = formatTimeInput(appState.rangeEndMs);
    updateRangePending();
  }

  function openTimePicker() {
    syncRangeInputsToApplied();
    renderRecentRanges();
    els.timeRangePopover.hidden = false;
    els.btnTimeRange.setAttribute('aria-expanded', 'true');
  }

  // Closing without applying discards pending edits (Grafana behaviour):
  // inputs are restored to the applied range.
  function closeTimePicker(options) {
    if (els.timeRangePopover.hidden) return;
    els.timeRangePopover.hidden = true;
    els.btnTimeRange.setAttribute('aria-expanded', 'false');
    if (!options || options.restore !== false) syncRangeInputsToApplied();
  }

  function toggleTimePicker() {
    if (els.timeRangePopover.hidden) openTimePicker();
    else closeTimePicker();
  }

  function recordRecentRange(startMs, endMs) {
    const rest = appState.recentRanges.filter(
      (r) => r.startMs !== startMs || r.endMs !== endMs
    );
    appState.recentRanges = [{ startMs, endMs }, ...rest].slice(0, 5);
    try {
      window.localStorage.setItem(
        RECENT_RANGES_STORAGE_KEY,
        JSON.stringify(appState.recentRanges)
      );
    } catch (_) {
      // localStorage may be unavailable; recent ranges stay in-memory.
    }
    renderRecentRanges();
  }

  function renderRecentRanges() {
    const ranges = appState.recentRanges;
    els.recentRangesWrap.hidden = ranges.length === 0;
    els.recentRanges.innerHTML = '';
    for (const r of ranges) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'recent-range-btn';
      btn.dataset.startMs = String(r.startMs);
      btn.dataset.endMs = String(r.endMs);
      btn.textContent =
        `${formatFullDateTime(r.startMs)} → ${formatFullDateTime(r.endMs)}`;
      btn.title = btn.textContent;
      els.recentRanges.appendChild(btn);
    }
  }

  function applyRecentRange(startMs, endMs) {
    const ds = appState.dataset;
    if (!ds) return;
    pushZoomHistory();
    appState.activePreset = null;
    appState.activeDay = null;
    setTimeRange(startMs, endMs, true);
    if (
      appState.rangeStartMs !== startMs ||
      appState.rangeEndMs !== endMs
    ) {
      showToast(
        '⚠ Khoảng đã lưu vượt dữ liệu hiện có, đã cắt về khoảng dữ liệu thật.'
      );
    }
    recordRecentRange(appState.rangeStartMs, appState.rangeEndMs);
    updatePresetHighlight();
    applyFiltersAndRender();
    closeTimePicker({ restore: false });
  }

  // Zoom history: every zoom-in (chart drag, incident click) remembers the
  // previous range so Zoom out steps back one level at a time.
  function pushZoomHistory() {
    if (appState.rangeStartMs === null || appState.rangeEndMs === null) return;
    appState.zoomHistory.push({
      startMs: appState.rangeStartMs,
      endMs: appState.rangeEndMs,
    });
    if (appState.zoomHistory.length > 50) appState.zoomHistory.shift();
  }

  // Zoom out. Without a factor (Zoom out button) it steps back one
  // history level, or expands x2 when there is no history. With a factor
  // (drag left on the chart) the span grows by that factor around the
  // current center; if that reaches the previous history range, that
  // range is restored exactly and popped.
  function zoomOut(factor) {
    const ds = appState.dataset;
    if (!ds || appState.rangeStartMs === null) return;
    const span = Math.max(1000, appState.rangeEndMs - appState.rangeStartMs);
    const center = (appState.rangeStartMs + appState.rangeEndMs) / 2;
    appState.activePreset = null;
    appState.activeDay = null;

    if (typeof factor === 'number' && factor > 1) {
      const targetSpan = span * factor;
      const prev = appState.zoomHistory[appState.zoomHistory.length - 1];
      if (prev && targetSpan >= prev.endMs - prev.startMs) {
        appState.zoomHistory.pop();
        setTimeRange(prev.startMs, prev.endMs, true);
      } else {
        // Expand around the center, shifting back inside the data range
        // so the span is preserved near the edges.
        const fullSpan = ds.maxTimestampMs - ds.minTimestampMs;
        let start = center - targetSpan / 2;
        let end = center + targetSpan / 2;
        if (targetSpan >= fullSpan) {
          start = ds.minTimestampMs;
          end = ds.maxTimestampMs;
        } else if (start < ds.minTimestampMs) {
          end += ds.minTimestampMs - start;
          start = ds.minTimestampMs;
        } else if (end > ds.maxTimestampMs) {
          start -= end - ds.maxTimestampMs;
          end = ds.maxTimestampMs;
        }
        setTimeRange(start, end, true);
      }
    } else {
      const prev = appState.zoomHistory.pop();
      if (prev) {
        setTimeRange(prev.startMs, prev.endMs, true);
      } else {
        // No history (range came from a preset/manual pick): expand x2
        // around the center, clamped to the available data range.
        setTimeRange(center - span, center + span, true);
      }
    }
    if (
      appState.rangeStartMs <= ds.minTimestampMs + 999 &&
      appState.rangeEndMs >= ds.maxTimestampMs - 999
    ) {
      appState.activePreset = 'all';
      appState.zoomHistory = [];
    }
    updatePresetHighlight();
    applyFiltersAndRender();
  }

  function formatFullDateTime(ms) {
    const d = new Date(ms);
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mo}/${d.getFullYear()} ${formatClock(ms)}`;
  }

  // 24h time input: typing digits auto-inserts ':' (093015 -> 09:30:15).
  // Native <input type=time> follows browser locale and may show 12h AM/PM,
  // so the picker uses plain text inputs forced to 24h HH:MM:SS.
  function formatTime24Input(input) {
    const digits = input.value.replace(/\D/g, '').slice(0, 6);
    const parts = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 6)].filter(
      (part) => part.length > 0
    );
    input.value = parts.join(':');
  }

  function normalizeTime24Input(input, isEnd) {
    const digits = input.value.replace(/\D/g, '');
    if (digits.length === 0) {
      input.value = isEnd ? '23:59:59' : '00:00:00';
      return;
    }
    const padded = (digits + '000000').slice(0, 6);
    const clamp = (value, max) => String(Math.min(max, Number(value))).padStart(2, '0');
    input.value =
      `${clamp(padded.slice(0, 2), 23)}:${clamp(padded.slice(2, 4), 59)}:${clamp(padded.slice(4, 6), 59)}`;
  }

  // Validate the pending time-range inputs against the data actually
  // present in the loaded log. Returns {startMs, endMs, error, warnings}.
  function validateRangeInputs() {
    const ds = appState.dataset;
    if (!ds) return { error: 'Chưa nạp file log' };
    const sMs = parseDateTimeInputs(els.startDate.value, els.startTime.value, false);
    const eMs = parseDateTimeInputs(els.endDate.value, els.endTime.value, true);
    if (sMs === null || eMs === null) {
      return { error: 'Chưa chọn đủ ngày, hoặc giờ không hợp lệ (định dạng 24h HH:MM:SS, giờ 00–23)' };
    }
    if (sMs > eMs) {
      return {
        startMs: sMs,
        endMs: eMs,
        reversed: true,
        error: `Thời gian bắt đầu (${formatFullDateTime(sMs)}) đang sau thời gian kết thúc (${formatFullDateTime(eMs)})`,
      };
    }
    const warnings = [];
    if (sMs < ds.minTimestampMs) {
      warnings.push(
        `Bắt đầu ${formatFullDateTime(sMs)} sớm hơn dữ liệu đầu tiên ${formatFullDateTime(ds.minTimestampMs)}`
      );
    }
    if (eMs > ds.maxTimestampMs) {
      warnings.push(
        `Kết thúc ${formatFullDateTime(eMs)} muộn hơn dữ liệu cuối cùng ${formatFullDateTime(ds.maxTimestampMs)}`
      );
    }
    return { startMs: sMs, endMs: eMs, warnings };
  }

  // action: 'clamp' shows "Cắt về dữ liệu thật", 'swap' shows "Đảo Từ/Đến".
  function showRangeWarning(text, action) {
    els.rangeWarning.hidden = !text;
    els.rangeWarningText.textContent = text ? `⚠ ${text}` : '';
    els.btnClampRange.hidden = action !== 'clamp';
    els.btnSwapRange.hidden = action !== 'swap';
  }

  function clampRangeInputs() {
    const ds = appState.dataset;
    if (!ds) return;
    const v = validateRangeInputs();
    if (v.startMs === undefined || v.endMs === undefined) return;
    let start = Math.max(v.startMs, ds.minTimestampMs);
    let end = Math.min(v.endMs, ds.maxTimestampMs);
    // Selection entirely outside the data: fall back to the full range.
    if (start > end) {
      start = ds.minTimestampMs;
      end = ds.maxTimestampMs;
    }
    els.startDate.value = formatDateInput(start);
    els.startTime.value = formatTimeInput(start);
    els.endDate.value = formatDateInput(end);
    els.endTime.value = formatTimeInput(end);
    updateRangePending();
  }

  function swapRangeInputs() {
    const startDate = els.startDate.value;
    const startTime = els.startTime.value;
    els.startDate.value = els.endDate.value;
    els.startTime.value = els.endTime.value;
    els.endDate.value = startDate;
    els.endTime.value = startTime;
    updateRangePending();
  }

  // Inputs differ from the applied range -> Áp dụng button glows, and any
  // out-of-data selection is warned about immediately (not yet applied).
  function updateRangePending() {
    const sMs = parseDateTimeInputs(els.startDate.value, els.startTime.value, false);
    const eMs = parseDateTimeInputs(els.endDate.value, els.endTime.value, true);
    const pending =
      sMs === null ||
      eMs === null ||
      Math.abs(sMs - (appState.rangeStartMs ?? 0)) > 999 ||
      Math.abs(eMs - (appState.rangeEndMs ?? 0)) > 999;
    els.btnApplyRange.classList.toggle('pending', Boolean(pending));
    els.btnApplyRange.title = pending
      ? 'Khoảng thời gian chưa áp dụng — bấm để xác nhận (Enter)'
      : 'Áp dụng khoảng thời gian đã chọn (Enter)';
    if (pending) {
      const v = validateRangeInputs();
      if (v.error) showRangeWarning(v.error, v.reversed ? 'swap' : null);
      else if (v.warnings.length > 0) {
        showRangeWarning(
          `${v.warnings.join('. ')}. Khi áp dụng sẽ tự cắt về khoảng dữ liệu hiện có.`,
          'clamp'
        );
      } else showRangeWarning('');
    } else {
      showRangeWarning('');
    }
  }

  function applyRangeInputs() {
    const ds = appState.dataset;
    if (!ds) return;
    const v = validateRangeInputs();
    if (v.error) {
      showRangeWarning(v.error, v.reversed ? 'swap' : null);
      return;
    }
    pushZoomHistory();
    appState.activePreset = null;
    appState.activeDay = null;
    // Clamp to the available data range; the popover closes on apply, so
    // the clamp notice goes to a toast instead of the warning area.
    setTimeRange(v.startMs, v.endMs, true);
    showRangeWarning('');
    if (v.warnings.length > 0) {
      showToast(
        `⚠ ${v.warnings.join('. ')}. Đã cắt về khoảng dữ liệu hiện có: ${formatFullDateTime(appState.rangeStartMs)} → ${formatFullDateTime(appState.rangeEndMs)}.`
      );
    }
    recordRecentRange(appState.rangeStartMs, appState.rangeEndMs);
    updatePresetHighlight();
    applyFiltersAndRender();
    closeTimePicker({ restore: false });
  }

  function updatePresetHighlight() {
    updateTimeRangeLabel();
    const btns = els.timePresets.querySelectorAll('[data-preset]');
    btns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.preset === appState.activePreset);
    });
    const dayBtns = els.dayPills.querySelectorAll('[data-day]');
    dayBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.day === appState.activeDay);
    });
  }

  function getSelectedEventTypes() {
    const set = new Set();
    const checkboxes = els.eventTypeChips.querySelectorAll('input[type="checkbox"]');
    checkboxes.forEach((cb) => {
      if (cb.checked) set.add(cb.value);
    });
    return set;
  }

  function setSelectedEventTypes(enabledList) {
    const enabled = new Set(enabledList);
    const checkboxes = els.eventTypeChips.querySelectorAll('input[type="checkbox"]');
    checkboxes.forEach((cb) => {
      cb.checked = enabled.has(cb.value);
    });
  }

  function buildEventChips(types) {
    els.eventTypeChips.innerHTML = '';
    const present = TYPE_ORDER.filter((t) => types.includes(t));
    for (const type of present) {
      const label = document.createElement('label');
      label.className = `event-chip ${type}`;
      label.innerHTML =
        `<input type="checkbox" value="${type}" checked />` +
        '<span class="dot"></span>' +
        `<span class="chip-name">${escapeHtml(EVENT_LABELS[type] || type)}</span>` +
        `<span class="chip-count" data-count-for="${type}">0</span>`;
      els.eventTypeChips.appendChild(label);
    }
    els.btnTypeReply.hidden = !types.includes('reply');
  }

  function buildDayPills(days) {
    els.dayPills.innerHTML = '';
    if (!days || days.length <= 1) {
      els.dayPillsGroup.hidden = true;
      return;
    }
    els.dayPillsGroup.hidden = false;
    const displayDays = days.slice(0, 14);
    for (const dayKey of displayDays) {
      const [yyyy, mm, dd] = dayKey.split('-');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip-btn';
      btn.dataset.day = dayKey;
      btn.textContent = `${dd}/${mm}/${yyyy.slice(2)}`;
      btn.addEventListener('click', () => {
        const [y, m, d] = dayKey.split('-').map(Number);
        const dayStart = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
        const dayEnd = new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
        appState.activePreset = null;
        appState.activeDay = dayKey;
        setTimeRange(dayStart, dayEnd, true);
        updatePresetHighlight();
        applyFiltersAndRender();
      });
      els.dayPills.appendChild(btn);
    }
  }

  function populateHosts(hosts) {
    els.hostFilter.innerHTML = '<option value="all">Tất cả nguồn</option>';
    if (!hosts || hosts.length <= 1) {
      els.hostFilter.hidden = true;
      els.hostFilter.value = 'all';
      return;
    }
    for (const h of hosts) {
      const opt = document.createElement('option');
      opt.value = h;
      opt.textContent = h;
      els.hostFilter.appendChild(opt);
    }
    els.hostFilter.hidden = false;
  }

  function loadDataset(dataset, sourceNames, isServerInitial) {
    appState.dataset = dataset;
    appState.sourceNames = sourceNames;
    appState.serverInitialMode = Boolean(isServerInitial);

    if (!dataset || dataset.parsedCount === 0) {
      showToast('Không tìm thấy dòng log hợp lệ theo định dạng.');
      return;
    }

    const fullStats = computeStats(dataset.entries);
    const fullIncidents = detectIncidents(dataset.entries, {
      gapThresholdMs: Math.max(10000, Math.max(1000, fullStats.medianIntervalMs) * 5),
    });
    appState.gapThresholdMs = fullIncidents.gapThresholdMs;
    appState.gapByLineKey = new Map();
    for (const g of fullIncidents.gaps) {
      appState.gapByLineKey.set(`${g.endLineNo}:${g.endMs}`, g.durationMs);
    }

    els.emptyState.hidden = true;
    els.workspace.hidden = false;
    els.fileMeta.hidden = false;
    els.btnReloadFile.hidden = !appState.serverInitialMode;

    els.fileNameLabel.textContent = sourceNames.join(', ');
    els.fileRangeLabel.textContent = `${formatNumber(dataset.parsedCount)} dòng • ${formatShortDate(
      dataset.minTimestampMs
    )} ${formatClock(dataset.minTimestampMs)} → ${formatShortDate(
      dataset.maxTimestampMs
    )} ${formatClock(dataset.maxTimestampMs)}`;

    if (dataset.unparsedCount > 0) {
      els.unparsedBadge.hidden = false;
      els.unparsedBadge.textContent = `${formatNumber(dataset.unparsedCount)} dòng không khớp định dạng`;
      els.unparsedBadge.title = dataset.unparsedSamples
        .map((s) => `Dòng ${s.lineNo}: ${s.text}`)
        .join('\n');
    } else {
      els.unparsedBadge.hidden = true;
    }

    els.rangeAvailable.textContent =
      `Dữ liệu hiện có: ${formatFullDateTime(dataset.minTimestampMs)} → ${formatFullDateTime(dataset.maxTimestampMs)}`;
    showRangeWarning('');

    buildDayPills(dataset.days);
    populateHosts(dataset.hosts);
    buildEventChips(dataset.types || []);

    const formatParts = Object.entries(dataset.formats || {})
      .sort((a, b) => b[1] - a[1])
      .map(([name, count]) => `${FORMAT_LABELS[name] || name} ×${formatNumber(count)}`);
    els.formatLabel.hidden = formatParts.length === 0;
    els.formatLabel.textContent = formatParts.join(' • ');
    els.formatLabel.title = 'Định dạng log tự nhận diện theo từng dòng';

    resetAllFilters();
  }

  function resetAllFilters() {
    const ds = appState.dataset;
    if (!ds) return;
    appState.activePreset = 'all';
    appState.activeDay = null;
    appState.zoomHistory = [];
    setTimeRange(ds.minTimestampMs, ds.maxTimestampMs, true);
    showRangeWarning('');
    setSelectedEventTypes(ds.types || TYPE_ORDER);
    els.minLatency.value = '';
    els.maxLatency.value = '';
    els.hostFilter.value = 'all';
    els.searchInput.value = '';
    appState.appliedSearch = '';
    appState.selectedEntryKey = null;
    appState.selectedIncidentKey = null;
    chart.setSelected(null);
    els.selectedEventBar.hidden = true;
    appState.tabHistory = [];
    switchTab('overview', { pushHistory: false });
    updateSearchPending();
    els.onlyTransitions.checked = false;
    els.onlyBookmarks.checked = false;
    updatePresetHighlight();
    applyFiltersAndRender();
  }

  function applyFiltersAndRender() {
    const ds = appState.dataset;
    if (!ds) return;

    const activeTypes = getSelectedEventTypes();
    const result = filterEntries(ds.entries, {
      startMs: appState.rangeStartMs,
      endMs: appState.rangeEndMs,
      types: activeTypes,
      minLatencyMs: els.minLatency.value,
      maxLatencyMs: els.maxLatency.value,
      host: els.hostFilter.value,
      search: appState.appliedSearch,
      onlyTransitions: els.onlyTransitions.checked,
      onlyBookmarks: els.onlyBookmarks.checked,
      bookmarkedKeys: appState.bookmarks,
      gapThresholdMs: appState.gapThresholdMs,
    });

    appState.timeSlice = result.timeSlice;
    appState.filteredEntries = result.entries;

    // Update type count badges on the dynamically built chips.
    const twc = result.timeWindowCounts;
    els.eventTypeChips
      .querySelectorAll('[data-count-for]')
      .forEach((span) => {
        span.textContent = formatNumber(twc[span.dataset.countFor] || 0);
      });

    // Compute stats & incidents over the selected time window
    const stats = computeStats(result.timeSlice);
    const incidents = detectIncidents(result.timeSlice, {
      gapThresholdMs: appState.gapThresholdMs,
    });

    renderKpis(stats, incidents);
    renderIncidents(incidents);

    if (!appState.chartCollapsed) {
      chart.setData({
        entries: result.timeSlice,
        gaps: incidents.gaps,
        gapThresholdMs: appState.gapThresholdMs,
        activeTypes,
        rangeStartMs: appState.rangeStartMs,
        rangeEndMs: appState.rangeEndMs,
      });
    }

    renderTableHeaderMeta();
    els.logViewport.scrollTop = 0;
    renderVirtualRows();
  }

  function renderKpis(stats, incidents) {
    const c = stats.counts;
    const hasReply = c.reply > 0;
    els.kpiTotal.textContent = formatNumber(c.total);
    els.kpiDuration.textContent = `Thời lượng: ${formatDuration(stats.durationMs)}`;

    if (hasReply) {
      els.kpiReplyLabel.textContent = 'Thành công (Reply)';
      els.kpiReply.textContent = formatNumber(c.reply);
      els.kpiAvailability.textContent =
        stats.availabilityPct !== null
          ? `Ổn định ${stats.availabilityPct.toFixed(1)}%`
          : '—';
      els.kpiErrorsLabel.textContent = 'Mất gói / Lỗi';
    } else {
      els.kpiReplyLabel.textContent = 'Info / Debug';
      els.kpiReply.textContent = formatNumber(c.info + c.debug);
      const topType = TYPE_ORDER
        .filter((t) => c[t] > 0)
        .sort((a, b) => c[b] - c[a])[0];
      els.kpiAvailability.textContent = topType
        ? `Nhiều nhất: ${EVENT_LABELS[topType] || topType} (${formatNumber(c[topType])})`
        : '—';
      els.kpiErrorsLabel.textContent = 'Lỗi (Fatal/Error...)';
    }

    els.kpiErrors.textContent = formatNumber(c.errorTotal);
    const breakdownParts = [];
    for (const t of ERROR_TYPE_LIST) {
      if (c[t] > 0) breakdownParts.push(`${c[t]} ${EVENT_LABELS[t]}`);
    }
    if (c.warning > 0) breakdownParts.push(`${c.warning} Warning`);
    const lossText =
      hasReply && stats.lossPct !== null
        ? `Mất gói ${stats.lossPct.toFixed(1)}%`
        : '';
    els.kpiErrorBreakdown.textContent =
      [lossText, breakdownParts.join(', ')].filter(Boolean).join(' • ') || 'Không có lỗi';

    if (stats.avgLatencyMs !== null) {
      els.kpiLatencyLabel.textContent = 'Độ trễ TB / P95';
      const p95 = stats.p95LatencyMs !== null ? `${stats.p95LatencyMs.toFixed(1)}` : '—';
      els.kpiLatencyAvg.textContent = `${stats.avgLatencyMs.toFixed(1)} / ${p95} ms`;
      const minText = stats.subMsCount > 0 && stats.minLatencyMs === 0 ? '<1' : stats.minLatencyMs;
      els.kpiLatencyMinMax.textContent = `Min ${minText} ms • Max ${stats.maxLatencyMs} ms`;
      els.kpiJitterLabel.textContent = 'Jitter TB';
      els.kpiJitter.textContent =
        stats.jitterMs !== null ? `${stats.jitterMs.toFixed(2)} ms` : '—';
    } else {
      els.kpiLatencyLabel.textContent = 'Tốc độ sự kiện';
      const perMinute =
        stats.durationMs > 0 ? c.total / (stats.durationMs / 60000) : null;
      els.kpiLatencyAvg.textContent =
        perMinute !== null ? `${perMinute.toFixed(1)}/phút` : '—';
      els.kpiLatencyMinMax.textContent = `${formatNumber(c.warning)} cảnh báo`;
      els.kpiJitterLabel.textContent = 'Cảnh báo (Warning)';
      els.kpiJitter.textContent = formatNumber(c.warning);
    }

    els.kpiIncidentsCount.textContent = `${incidents.outages.length} đợt lỗi • ${incidents.gaps.length} gián đoạn log`;
    const incidentTotal = incidents.outages.length + incidents.gaps.length;
    els.tabIncidentsCount.textContent = incidentTotal > 0 ? `(${formatNumber(incidentTotal)})` : '';
  }

  function renderIncidents(incidents) {
    const list = els.incidentsList;
    list.innerHTML = '';

    if (incidents.incidents.length === 0) {
      els.incidentsSummary.textContent = 'Không phát hiện đợt lỗi hoặc gián đoạn log';
      list.innerHTML =
        '<div class="incidents-empty">Không có sự cố trong khoảng thời gian đã chọn.</div>';
      return;
    }

    els.incidentsSummary.textContent = `${incidents.outages.length} đợt lỗi, ${incidents.gaps.length} khoảng gián đoạn • Nhấn để chọn và phóng to`;

    for (const inc of incidents.incidents) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const incidentKey = `${inc.kind}:${inc.startMs}:${inc.endMs}`;
      const isSelected = incidentKey === appState.selectedIncidentKey;
      btn.className = `incident-item ${inc.kind}${isSelected ? ' selected' : ''}`;
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');

      if (inc.kind === 'outage') {
        const durLabel = inc.count === 1 ? '1 sự kiện' : formatDuration(inc.durationMs);
        const tags = [];
        for (const [type, count] of Object.entries(inc.breakdown)) {
          if (count > 0) {
            tags.push(
              `<span class="inc-tag ${type === 'timeout' || type === 'warning' ? 'timeout' : type === 'unreachable' ? 'unreachable' : 'failure'}">${count}× ${escapeHtml(EVENT_LABELS[type] || type)}</span>`
            );
          }
        }
        btn.innerHTML = `
          <div class="incident-top">
            <span class="incident-title">Đợt lỗi (#${inc.startLineNo}–#${inc.endLineNo})</span>
            <span class="incident-dur">${escapeHtml(durLabel)}</span>
          </div>
          <div class="incident-meta">${formatClock(inc.startMs)} → ${formatClock(inc.endMs)}</div>
          <div class="incident-tags">${tags.join('')}</div>
        `;
      } else {
        btn.innerHTML = `
          <div class="incident-top">
            <span class="incident-title">Gián đoạn ghi log (#${inc.startLineNo}→#${inc.endLineNo})</span>
            <span class="incident-dur">${escapeHtml(formatDuration(inc.durationMs))}</span>
          </div>
          <div class="incident-meta">${formatClock(inc.startMs)} → ${formatClock(inc.endMs)}</div>
        `;
      }

      btn.addEventListener('click', () => {
        pushZoomHistory();
        const padMs = 10000;
        appState.selectedIncidentKey = incidentKey;
        appState.activePreset = null;
        appState.activeDay = null;
        setTimeRange(inc.startMs - padMs, inc.endMs + padMs, true);
        updatePresetHighlight();
        applyFiltersAndRender();
        switchTab('overview');
        const firstEntry = appState.timeSlice.find(
          (e) => e.timestampMs >= inc.startMs
        );
        if (firstEntry) {
          selectEntry(firstEntry, { scrollTable: true });
        }
      });

      list.appendChild(btn);
    }
  }

  function renderTableHeaderMeta() {
    const filteredCount = appState.filteredEntries.length;
    const sliceCount = appState.timeSlice.length;
    els.matchCountBadge.textContent = `${formatNumber(filteredCount)} / ${formatNumber(sliceCount)} dòng`;
    els.tabDetailCount.textContent = `(${formatNumber(filteredCount)})`;
    const canExport = filteredCount > 0;
    els.btnExportTxt.disabled = !canExport;
    els.btnExportCsv.disabled = !canExport;
    els.tableEmptyMsg.hidden = filteredCount > 0;
  }

  function highlightSearchText(text, query) {
    const escaped = escapeHtml(text);
    const q = (query || '').trim();
    if (!q || q.startsWith('/')) return escaped;
    const positive = q
      .split(/\s+/)
      .find((term) => term && !term.startsWith('-') && !term.startsWith('#'));
    if (!positive) return escaped;
    const safePattern = positive.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      const re = new RegExp(`(${safePattern})`, 'gi');
      return escaped.replace(re, '<mark>$1</mark>');
    } catch (_) {
      return escaped;
    }
  }

  function renderVirtualRows() {
    const entries = appState.filteredEntries;
    const total = entries.length;
    els.virtualSpacer.style.height = `${total * ROW_HEIGHT}px`;

    if (total === 0) {
      els.virtualRows.innerHTML = '';
      return;
    }

    const scrollTop = els.logViewport.scrollTop;
    const viewportHeight = els.logViewport.clientHeight || 460;
    const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
    const visibleCount = Math.ceil(viewportHeight / ROW_HEIGHT) + OVERSCAN * 2;
    const endIdx = Math.min(total, startIdx + visibleCount);

    els.virtualRows.style.transform = `translateY(${startIdx * ROW_HEIGHT}px)`;

    const searchQ = appState.appliedSearch;
    const parts = [];

    for (let i = startIdx; i < endIdx; i += 1) {
      const e = entries[i];
      const isErr = ERROR_TYPE_LIST.includes(e.type);
      const gapDur = appState.gapByLineKey.get(`${e.lineNo}:${e.timestampMs}`);
      const rowClasses = ['log-row'];
      if (isErr) rowClasses.push('row-error');
      if (gapDur) rowClasses.push('row-gap-after');
      if (e.type === 'warning') rowClasses.push('row-warning');
      if (entryKey(e) === appState.selectedEntryKey) rowClasses.push('selected');
      const isBookmarked = appState.bookmarks.has(entryKey(e));
      if (isBookmarked) rowClasses.push('bookmarked');

      let latHtml = '<span style="color:var(--text-dim)">—</span>';
      if (e.type === 'reply' && e.latencyMs !== null) {
        const cls = e.latencyMs >= 80 ? 'slow' : e.latencyMs >= 25 ? 'medium' : 'fast';
        const display = e.isSubMs ? '&lt;1 ms' : `${e.latencyMs} ms`;
        const barW = Math.max(4, Math.min(46, Math.round((e.latencyMs / 60) * 46)));
        latHtml = `<span class="lat-val ${cls}">${display}</span><span class="lat-bar ${cls}" style="width:${barW}px"></span>`;
      }

      const metaParts = [];
      if (e.level) metaParts.push(e.level.toUpperCase());
      if (e.format) metaParts.push(FORMAT_LABELS[e.format] || e.format);
      if (e.bytes !== null) metaParts.push(`${e.bytes}B`);
      if (e.ttl !== null) metaParts.push(`TTL ${e.ttl}`);
      const metaHtml = metaParts.length > 0 ? metaParts.join(' / ') : '—';

      const gapBadge = gapDur
        ? `<span class="gap-pill" title="Gián đoạn ghi log trước dòng này">+${escapeHtml(
            formatDuration(gapDur)
          )}</span>`
        : '';

      const firstLine = (e.message || '').split('\n')[0];
      const continuationBadge =
        e.continuationCount > 0
          ? ` <span class="gap-pill" title="Gồm ${e.continuationCount} dòng nối tiếp (stack trace)">+${e.continuationCount} dòng</span>`
          : '';

      parts.push(`
        <div class="${rowClasses.join(' ')}" data-idx="${i}" title="Nhấn để chọn sự kiện và sao chép dòng log gốc">
          <div class="col-line">${isBookmarked ? '<span class="bookmark-star">★</span>' : ''}#${e.lineNo}</div>
          <div class="col-time"><span>${escapeHtml(e.rawTimestamp)}</span>${gapBadge}</div>
          <div class="col-event"><span class="ev-badge ${e.type}">${escapeHtml(
            EVENT_LABELS[e.type] || e.type
          )}</span></div>
          <div class="col-host">${escapeHtml(e.host || e.source || '—')}</div>
          <div class="col-latency">${latHtml}</div>
          <div class="col-meta">${escapeHtml(metaHtml)}</div>
          <div class="col-raw">${highlightSearchText(firstLine, searchQ)}${continuationBadge}</div>
        </div>
      `);
    }

    els.virtualRows.innerHTML = parts.join('');
  }

  async function parseSingleFileStreaming(file, fileIndex, totalFiles) {
    const parser = createStreamParser({ fileName: file.name });
    const size = file.size;
    // Detect UTF-16LE/BE from the byte-order mark; default UTF-8.
    let encoding = 'utf-8';
    if (size >= 2) {
      const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
      if (head[0] === 0xff && head[1] === 0xfe) encoding = 'utf-16le';
      else if (head[0] === 0xfe && head[1] === 0xff) encoding = 'utf-16be';
    }
    const decoder = new TextDecoder(encoding);
    let offset = 0;

    while (offset < size) {
      const end = Math.min(size, offset + CHUNK_BYTES);
      const buf = await file.slice(offset, end).arrayBuffer();
      const chunkText = decoder.decode(buf, { stream: end < size });
      parser.pushChunk(chunkText);
      offset = end;

      const filePct = (offset / Math.max(1, size) + fileIndex) / totalFiles;
      els.parseProgressFill.style.width = `${Math.round(filePct * 100)}%`;
      els.parseProgressText.textContent = `Đang đọc ${file.name} (${Math.round(filePct * 100)}%)...`;
      await new Promise((r) => setTimeout(r, 0));
    }
    const tail = decoder.decode();
    if (tail) parser.pushChunk(tail);
    return parser.finish();
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && f.size >= 0);
    if (files.length === 0) return;

    els.parseProgressWrap.hidden = false;
    els.parseProgressFill.style.width = '0%';
    els.parseProgressText.textContent = 'Đang chuẩn bị đọc file...';

    try {
      const datasets = [];
      for (let i = 0; i < files.length; i += 1) {
        datasets.push(await parseSingleFileStreaming(files[i], i, files.length));
      }
      const merged = datasets.length === 1 ? datasets[0] : mergeParsedDatasets(datasets);
      loadDataset(
        merged,
        files.map((f) => f.name),
        false
      );
      showToast(`Đã đọc ${formatNumber(merged.parsedCount)} dòng từ ${files.length} file.`);
    } catch (err) {
      showToast(`Lỗi đọc file: ${err.message || err}`);
    } finally {
      els.parseProgressWrap.hidden = true;
    }
  }

  async function loadServerInitialLog(showFeedback) {
    if (window.location.protocol === 'file:') return;
    try {
      const metaRes = await fetch('/api/initial-log', { cache: 'no-store' });
      if (!metaRes.ok) return;
      const meta = await metaRes.json();
      if (!meta.available) return;

      els.parseProgressWrap.hidden = false;
      els.parseProgressFill.style.width = '35%';
      els.parseProgressText.textContent = `Đang tải ${meta.fileName}...`;

      const contentRes = await fetch('/api/initial-log/content', { cache: 'no-store' });
      if (!contentRes.ok) {
        els.parseProgressWrap.hidden = true;
        return;
      }
      const text = await contentRes.text();
      els.parseProgressFill.style.width = '100%';
      const parsed = parseText(text, { fileName: meta.fileName });
      loadDataset(parsed, [meta.fileName], true);
      if (showFeedback) {
        showToast(`Đã tải lại ${meta.fileName} (${formatNumber(parsed.parsedCount)} dòng).`);
      }
    } catch (_) {
      // Ignore if opened without backend server
    } finally {
      els.parseProgressWrap.hidden = true;
    }
  }

  function triggerDownload(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function bindEvents() {
    [els.btnPickFile, els.btnDropPick].forEach((labelEl) => {
      if (!labelEl) return;
      labelEl.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          els.fileInput.click();
        }
      });
    });

    els.fileInput.addEventListener('change', (ev) => {
      const selected = Array.from(ev.target.files || []);
      ev.target.value = '';
      if (selected.length > 0) {
        handleFiles(selected);
      }
    });

    els.btnLoadSample.addEventListener('click', () => {
      const parsed = parseText(SAMPLE_LOG, { fileName: 'log_sample.txt' });
      loadDataset(parsed, ['log_sample.txt'], false);
      showToast('Đã nạp dữ liệu mẫu nhiều định dạng log.');
    });

    els.btnReloadFile.addEventListener('click', () => {
      if (appState.serverInitialMode) {
        loadServerInitialLog(true);
      }
    });

    els.btnExportTxt.addEventListener('click', () => {
      if (appState.filteredEntries.length === 0) return;
      const content = exportToTxt(appState.filteredEntries);
      triggerDownload(content, 'filtered_log.txt', 'text/plain;charset=utf-8');
    });

    els.btnExportCsv.addEventListener('click', () => {
      if (appState.filteredEntries.length === 0) return;
      const content = exportToCsv(appState.filteredEntries);
      triggerDownload(content, 'filtered_log.csv', 'text/csv;charset=utf-8');
    });

    // Global Drag & Drop
    window.addEventListener('dragenter', (ev) => {
      if (!ev.dataTransfer || !Array.from(ev.dataTransfer.types || []).includes('Files')) return;
      ev.preventDefault();
      appState.dragDepth += 1;
      els.dragOverlay.hidden = false;
      els.dropzoneCard.classList.add('drag-active');
    });

    window.addEventListener('dragover', (ev) => {
      if (!ev.dataTransfer || !Array.from(ev.dataTransfer.types || []).includes('Files')) return;
      ev.preventDefault();
    });

    window.addEventListener('dragleave', () => {
      appState.dragDepth = Math.max(0, appState.dragDepth - 1);
      if (appState.dragDepth === 0) {
        els.dragOverlay.hidden = true;
        els.dropzoneCard.classList.remove('drag-active');
      }
    });

    window.addEventListener('drop', (ev) => {
      ev.preventDefault();
      appState.dragDepth = 0;
      els.dragOverlay.hidden = true;
      els.dropzoneCard.classList.remove('drag-active');
      if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length > 0) {
        handleFiles(ev.dataTransfer.files);
      }
    });

    // Date & Time inputs apply only on confirm: the "Áp dụng" button or
    // Enter in any of the four inputs. Editing shows pending state and
    // warns immediately if the selection exceeds the available data.
    [els.startTime, els.endTime].forEach((input) => {
      input.addEventListener('input', () => formatTime24Input(input));
      input.addEventListener('blur', () =>
        normalizeTime24Input(input, input === els.endTime)
      );
    });
    [els.startDate, els.startTime, els.endDate, els.endTime].forEach((input) => {
      input.addEventListener('input', updateRangePending);
      input.addEventListener('change', updateRangePending);
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          applyRangeInputs();
        }
      });
    });
    els.btnApplyRange.addEventListener('click', applyRangeInputs);
    els.btnCancelRange.addEventListener('click', () => closeTimePicker());
    els.btnClampRange.addEventListener('click', clampRangeInputs);
    els.btnSwapRange.addEventListener('click', swapRangeInputs);
    els.btnTimeRange.addEventListener('click', toggleTimePicker);
    els.recentRanges.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-start-ms]');
      if (!btn) return;
      applyRecentRange(Number(btn.dataset.startMs), Number(btn.dataset.endMs));
    });
    // Click outside the picker closes it and discards pending edits.
    document.addEventListener('mousedown', (ev) => {
      if (els.timeRangePopover.hidden) return;
      if (!els.timePicker.contains(ev.target)) closeTimePicker();
    });

    // Time presets
    els.timePresets.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-preset]');
      if (!btn || !appState.dataset) return;
      const ds = appState.dataset;
      const preset = btn.dataset.preset;
      appState.activePreset = preset;
      appState.activeDay = null;

      const durations = {
        '15m': 15 * 60 * 1000,
        '1h': 60 * 60 * 1000,
        '6h': 6 * 60 * 60 * 1000,
        '24h': 24 * 60 * 60 * 1000,
      };

      if (preset === 'all') {
        setTimeRange(ds.minTimestampMs, ds.maxTimestampMs, true);
      } else if (durations[preset]) {
        setTimeRange(ds.maxTimestampMs - durations[preset], ds.maxTimestampMs, true);
      }

      updatePresetHighlight();
      applyFiltersAndRender();
      closeTimePicker({ restore: false });
    });

    // Event type checkboxes & shortcuts
    els.eventTypeChips.addEventListener('change', applyFiltersAndRender);
    els.btnTypeAll.addEventListener('click', () => {
      setSelectedEventTypes(
        (appState.dataset && appState.dataset.types) || TYPE_ORDER
      );
      applyFiltersAndRender();
    });
    els.btnTypeErrors.addEventListener('click', () => {
      setSelectedEventTypes(ERROR_TYPE_LIST);
      applyFiltersAndRender();
    });
    els.btnTypeReply.addEventListener('click', () => {
      setSelectedEventTypes(['reply']);
      applyFiltersAndRender();
    });

    // Latency, Host, Transitions, Reset
    let inputTimer = null;
    const debouncedApply = () => {
      clearTimeout(inputTimer);
      inputTimer = setTimeout(applyFiltersAndRender, 120);
    };

    els.minLatency.addEventListener('input', debouncedApply);
    els.maxLatency.addEventListener('input', debouncedApply);
    // Search applies only on confirm: the "Tìm" button or Enter.
    els.searchInput.addEventListener('input', updateSearchPending);
    els.searchInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        applySearch();
      }
    });
    els.btnSearch.addEventListener('click', applySearch);
    els.btnClearSelection.addEventListener('click', clearSelection);
    els.btnGoDetail.addEventListener('click', () => {
      switchTab('detail');
      const idx = appState.filteredEntries.findIndex(
        (e) => entryKey(e) === appState.selectedEntryKey
      );
      if (idx >= 0) {
        const viewportHeight = els.logViewport.clientHeight || 460;
        els.logViewport.scrollTop = Math.max(
          0,
          idx * ROW_HEIGHT - Math.floor(viewportHeight / 2)
        );
        renderVirtualRows();
      }
    });
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    document.querySelectorAll('[data-back]').forEach((btn) => {
      btn.addEventListener('click', goBackTab);
    });
    els.hostFilter.addEventListener('change', applyFiltersAndRender);
    els.onlyTransitions.addEventListener('change', applyFiltersAndRender);
    els.onlyBookmarks.addEventListener('change', applyFiltersAndRender);
    els.btnBookmark.addEventListener('click', toggleBookmarkSelected);
    els.btnFindNext.addEventListener('click', () => jumpToMatch(1));
    els.btnFindPrev.addEventListener('click', () => jumpToMatch(-1));
    els.btnResetFilters.addEventListener('click', resetAllFilters);

    els.btnZoomOut.addEventListener('click', () => zoomOut());

    els.btnResetZoom.addEventListener('click', () => {
      if (!appState.dataset) return;
      appState.activePreset = 'all';
      appState.activeDay = null;
      appState.zoomHistory = [];
      setTimeRange(appState.dataset.minTimestampMs, appState.dataset.maxTimestampMs, true);
      updatePresetHighlight();
      applyFiltersAndRender();
    });

    els.btnToggleChart.addEventListener('click', () => {
      appState.chartCollapsed = !appState.chartCollapsed;
      els.chartBody.hidden = appState.chartCollapsed;
      els.btnToggleChart.textContent = appState.chartCollapsed ? 'Mở rộng' : 'Thu gọn';
      if (!appState.chartCollapsed) {
        applyFiltersAndRender();
      }
    });

    // Virtual table scrolling & row copy
    let scrollScheduled = false;
    els.logViewport.addEventListener('scroll', () => {
      if (scrollScheduled) return;
      scrollScheduled = true;
      requestAnimationFrame(() => {
        scrollScheduled = false;
        renderVirtualRows();
      });
    });

    els.virtualRows.addEventListener('click', async (ev) => {
      const row = ev.target.closest('.log-row');
      if (!row) return;
      const idx = Number(row.dataset.idx);
      const entry = appState.filteredEntries[idx];
      if (!entry) return;
      selectEntry(entry, { scrollTable: false });
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(entry.raw);
          showToast(`Đã sao chép dòng #${entry.lineNo}`);
        }
      } catch (_) {
        // Ignore clipboard errors in restricted contexts
      }
    });

    els.btnScrollTop.addEventListener('click', () => {
      els.logViewport.scrollTop = 0;
    });
    els.btnScrollBottom.addEventListener('click', () => {
      els.logViewport.scrollTop = els.virtualSpacer.scrollHeight;
    });

    // Keyboard shortcut '/' to focus search
    window.addEventListener('keydown', (ev) => {
      const typing =
        document.activeElement &&
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
      if (ev.altKey && ev.key === 'ArrowLeft') {
        ev.preventDefault();
        goBackTab();
        return;
      }
      if (!typing && !els.workspace.hidden && ['1', '2', '3'].includes(ev.key)) {
        switchTab(TAB_NAMES[Number(ev.key) - 1]);
        return;
      }
      if (ev.key === 'F3' || ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'g')) {
        ev.preventDefault();
        jumpToMatch(ev.shiftKey ? -1 : 1);
        return;
      }
      if (!typing && !els.workspace.hidden && ev.key.toLowerCase() === 'b') {
        toggleBookmarkSelected();
        return;
      }
      if (ev.key === 'Escape' && !els.timeRangePopover.hidden) {
        closeTimePicker();
        return;
      }
      if (ev.key === 'Escape' && appState.selectedEntryKey) {
        clearSelection();
        return;
      }
      if (ev.key === '/' && document.activeElement.tagName !== 'INPUT') {
        if (!els.workspace.hidden) {
          ev.preventDefault();
          els.searchInput.focus();
        }
      }
    });
  }

  let keepaliveSource = null;

  async function initBackendBridge() {
    if (window.location.protocol === 'file:') return;
    try {
      const healthRes = await fetch('/api/health', { cache: 'no-store' });
      if (healthRes.ok) {
        const health = await healthRes.json();
        if (health && health.mode === 'exe' && typeof EventSource !== 'undefined') {
          keepaliveSource = new EventSource('/api/keepalive');
          window.addEventListener('beforeunload', () => {
            if (keepaliveSource) keepaliveSource.close();
          });
        }
      }
    } catch (_) {
      // Ignore if backend health check is unavailable
    }
    loadServerInitialLog(false);
  }

  bindEvents();
  initBackendBridge();
})();
