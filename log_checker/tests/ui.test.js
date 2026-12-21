'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '..', 'public');
const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
const chartJs = fs.readFileSync(path.join(publicDir, 'chart.js'), 'utf8');

test('search has a confirm button wired together with Enter', () => {
  assert.match(html, /id="btnSearch"/);
  assert.match(appJs, /btnSearch\.addEventListener\('click', applySearch\)/);
  assert.match(appJs, /searchInput\.addEventListener\('keydown'/);
  assert.match(appJs, /ev\.key === 'Enter'/);
  // Typing only marks the search as pending; filtering uses the
  // confirmed (applied) query, not the raw input value.
  assert.match(appJs, /searchInput\.addEventListener\('input', updateSearchPending\)/);
  assert.match(appJs, /search: appState\.appliedSearch/);
  assert.doesNotMatch(appJs, /search: els\.searchInput\.value/);
});

test('events can be pointed at and selected from chart, incidents, and table', () => {
  // Chart: click (not drag) selects nearest event, marker is drawable.
  assert.match(chartJs, /onEventSelect/);
  assert.match(chartJs, /findNearestEntry\(targetMs\)/);
  assert.match(chartJs, /function setSelected\(entry\)/);
  assert.match(chartJs, /drawSelected\(/);
  // App: selection state, detail bar, and clear action.
  assert.match(html, /id="selectedEventBar"/);
  assert.match(html, /id="btnClearSelection"/);
  assert.match(appJs, /function selectEntry\(entry, options\)/);
  assert.match(appJs, /function clearSelection\(\)/);
  // Incident items and table rows carry a selected state.
  assert.match(appJs, /selectedIncidentKey/);
  assert.match(appJs, /rowClasses\.push\('selected'\)/);
});

test('workspace is split into tabs, each with a back button', () => {
  for (const tab of ['overview', 'incidents', 'detail']) {
    assert.match(html, new RegExp(`data-tab="${tab}"`));
    assert.match(html, new RegExp(`id="tab-${tab}"`));
  }
  assert.equal((html.match(/data-back/g) || []).length, 3);
  assert.match(appJs, /function switchTab\(name, options\)/);
  assert.match(appJs, /function goBackTab\(\)/);
  assert.match(appJs, /ev\.altKey && ev\.key === 'ArrowLeft'/);
  assert.match(appJs, /\['1', '2', '3'\]\.includes\(ev\.key\)/);
});

test('black theme, dynamic chips, bookmarks, and find navigation', () => {
  const css = fs.readFileSync(path.join(publicDir, 'styles.css'), 'utf8');
  assert.match(css, /--bg: #000000;/);
  assert.match(css, /color-scheme: dark;/);
  assert.doesNotMatch(css, /backdrop-filter/);

  // Chips are built from dataset types, not hardcoded HTML.
  assert.match(appJs, /function buildEventChips\(types\)/);
  assert.match(appJs, /data-count-for/);
  assert.doesNotMatch(html, /id="countReply"/);
  assert.match(html, /id="formatLabel"/);
  assert.match(appJs, /FORMAT_LABELS/);

  // Bookmarks: toggle, persistence, filter, star marker.
  assert.match(html, /id="btnBookmark"/);
  assert.match(html, /id="onlyBookmarks"/);
  assert.match(appJs, /function toggleBookmarkSelected\(\)/);
  assert.match(appJs, /logchecker\.bookmarks\.v1/);
  assert.match(appJs, /bookmark-star/);

  // Find next/previous buttons and keyboard.
  assert.match(html, /id="btnFindNext"/);
  assert.match(html, /id="btnFindPrev"/);
  assert.match(appJs, /function jumpToMatch\(direction\)/);
  assert.match(appJs, /ev\.key === 'F3'/);

  // Wider file types and UTF-16 BOM detection.
  assert.match(html, /accept="\.log,\.txt,\.json,\.jsonl,\.ndjson,\.csv,\.out,text\/plain"/);
  assert.match(appJs, /utf-16le/);
  assert.match(appJs, /utf-16be/);

  // General-purpose log viewer branding.
  assert.match(html, /<h1>Log Checker<\/h1>/);

});

test('zoom out, range confirm button, and out-of-data warning', () => {
  // Zoom out button + history stack; no '-' keyboard shortcut (user
  // explicitly removed it in favour of drag-left).
  assert.match(html, /id="btnZoomOut"/);
  assert.match(appJs, /zoomHistory: \[\]/);
  assert.match(appJs, /function pushZoomHistory\(\)/);
  assert.match(appJs, /function zoomOut\(factor\)/);
  assert.match(appJs, /btnZoomOut\.addEventListener\('click', \(\) => zoomOut\(\)\)/);
  assert.doesNotMatch(appJs, /ev\.key === '-'/);
  assert.doesNotMatch(html, /phím -/);

  // Time range applies only on confirm (Áp dụng button / Enter), not on change.
  assert.match(html, /id="btnApplyRange"/);
  assert.match(appJs, /function applyRangeInputs\(\)/);
  assert.match(appJs, /btnApplyRange\.addEventListener\('click', applyRangeInputs\)/);
  assert.doesNotMatch(appJs, /onDateTimeChange/);

  // Available data range is shown; selections beyond it warn and clamp.
  assert.match(html, /id="rangeAvailable"/);
  assert.match(html, /id="rangeWarning"/);
  assert.match(appJs, /Dữ liệu hiện có:/);
  assert.match(appJs, /function validateRangeInputs\(\)/);
  assert.match(appJs, /sớm hơn dữ liệu đầu tiên/);
  assert.match(appJs, /muộn hơn dữ liệu cuối cùng/);
});

test('drag right zooms in, drag left zooms out proportionally', () => {
  // Chart reports direction: right drag selects a range, left drag
  // reports an expansion factor based on drag distance / plot width.
  assert.match(chartJs, /const onZoomOut =/);
  assert.match(chartJs, /if \(deltaPx >= 10\)/);
  assert.match(chartJs, /else if \(deltaPx <= -10\)/);
  assert.match(chartJs, /onZoomOut\(factor\)/);
  assert.match(chartJs, /Math\.min\(Math\.abs\(deltaPx\), plotWidth\)/);
  // Leftward drag overlay is amber and labelled with the factor.
  assert.match(chartJs, /251, 191, 36/);
  assert.match(chartJs, /Zoom out ×/);
  assert.match(html, /Kéo phải để phóng to, kéo trái để thu nhỏ/);

  // App: factor zoom expands around the center and restores the exact
  // previous history range when the expansion reaches it.
  assert.match(appJs, /onZoomOut: \(factor\) =>/);
  assert.match(appJs, /const targetSpan = span \* factor/);
  assert.match(appJs, /targetSpan >= prev\.endMs - prev\.startMs/);
});

test('Grafana-style time range picker popover', () => {
  const css = fs.readFileSync(path.join(publicDir, 'styles.css'), 'utf8');

  // Compact field showing the applied range + popover panel.
  assert.match(html, /id="btnTimeRange"/);
  assert.match(html, /id="timeRangeLabel"/);
  assert.match(html, /id="timeRangePopover"/);
  assert.match(html, /Chọn nhanh/);
  assert.match(html, /Khoảng tuyệt đối/);
  assert.match(appJs, /function updateTimeRangeLabel\(\)/);
  assert.match(appJs, /PRESET_LABELS/);
  assert.match(appJs, /function openTimePicker\(\)/);
  assert.match(appJs, /function closeTimePicker\(options\)/);
  assert.match(appJs, /btnTimeRange\.addEventListener\('click', toggleTimePicker\)/);
  // Outside click and Esc close the popover.
  assert.match(appJs, /document\.addEventListener\('mousedown'/);
  assert.match(appJs, /timePicker\.contains\(ev\.target\)/);
  assert.match(appJs, /ev\.key === 'Escape' && !els\.timeRangePopover\.hidden/);

  // Presets live inside the popover and close it on apply; day pills stay out.
  assert.ok(html.indexOf('id="timeRangePopover"') < html.indexOf('id="timePresets"'));
  assert.ok(html.indexOf('id="timePresets"') < html.indexOf('id="dayPillsGroup"'));
  assert.match(appJs, /closeTimePicker\(\{ restore: false \}\)/);

  // Cancel restores inputs; smart warning actions clamp / swap.
  assert.match(html, /id="btnCancelRange"/);
  assert.match(html, /id="btnClampRange"/);
  assert.match(html, /Cắt về dữ liệu thật/);
  assert.match(html, /id="btnSwapRange"/);
  assert.match(html, /Đảo Từ\/Đến/);
  assert.match(appJs, /btnCancelRange\.addEventListener/);
  assert.match(appJs, /function clampRangeInputs\(\)/);
  assert.match(appJs, /function swapRangeInputs\(\)/);
  assert.match(appJs, /reversed: true/);

  // Recent absolute ranges: remembered (max 5), persisted, reappliable.
  assert.match(html, /id="recentRanges"/);
  assert.match(html, /Dùng gần đây/);
  assert.match(appJs, /logchecker\.recentRanges\.v1/);
  assert.match(appJs, /function recordRecentRange\(startMs, endMs\)/);
  assert.match(appJs, /function applyRecentRange\(startMs, endMs\)/);
  assert.match(appJs, /\.slice\(0, 5\)/);

  // Popover styling: absolute, above chart, narrow-width fallback.
  assert.match(css, /\.time-popover \{/);
  assert.match(css, /position: absolute;/);
  assert.match(css, /z-index: 60;/);
  assert.match(css, /@media \(max-width: 640px\)/);
});

test('segmented 24h time input: type per segment, reject out-of-range, wheel', () => {
  assert.doesNotMatch(html, /type="time"/);
  for (const id of ['startHour','startMinute','startSecond','endHour','endMinute','endSecond']) {
    assert.match(html, new RegExp(`id="${id}" class="time-seg"`));
  }
  assert.doesNotMatch(html, /id="startTime"|id="endTime"/);
  assert.match(appJs, /function getTime24Value\(prefix\)/);
  assert.match(appJs, /function setTime24Value\(prefix, msOrString\)/);
  assert.match(appJs, /function setupTimeSegments\(prefix\)/);
  assert.match(appJs, /\{ key: 'Hour', max: 23 \}/);
  assert.match(appJs, /\{ key: 'Minute', max: 59 \}/);
  assert.match(appJs, /candidate > max/);
  assert.match(appJs, /flashInvalidSegment/);
  assert.match(appJs, /addEventListener\(\s*'wheel'/);
  assert.match(appJs, /ArrowUp/);
  assert.doesNotMatch(appJs, /formatTime24Input|normalizeTime24Input/);
});

test('UI is domain-neutral: no network-specific wording visible', () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  const banned = /ping|độ trễ|mất gói|jitter|Reply/i;
  assert.doesNotMatch(html, banned);
  assert.doesNotMatch(readme, banned);
  // Generic KPI strip and table columns.
  for (const id of ['kpiTotal', 'kpiErrors', 'kpiWarnings', 'kpiInfoDebug', 'kpiSources']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /Tổng sự kiện/);
  assert.match(html, /Error \/ Fatal/);
  assert.match(html, /<div class="col-event">Mức độ<\/div>/);
  assert.match(html, /<div class="col-host">Nguồn<\/div>/);
  assert.doesNotMatch(html, /col-latency|minLatency|maxLatency|btnTypeReply/);
  assert.match(html, /id="btnTypeWarning"/);
  assert.match(html, /Chỉ Warning/);
  // Generic event labels in app wiring.
  assert.match(appJs, /reply: 'OK'/);
  assert.match(appJs, /general_failure: 'Error'/);
  assert.match(appJs, /unreachable: 'Không kết nối được'/);
  assert.match(appJs, /ping: 'Mạng \(Windows\)'/);
  assert.doesNotMatch(appJs, /kpiLatency|kpiJitter|kpiReply|minLatency|maxLatency/);
  // Sample data is multi-domain, not network-only.
  assert.match(appJs, /OrderService/);
  assert.match(appJs, /postgres|database/);
  assert.doesNotMatch(appJs, /192\.168\.1\.1/);
  // Exe renamed to LogChecker.exe everywhere user-visible.
  const buildPs1 = fs.readFileSync(path.join(__dirname, '..', 'build-exe.ps1'), 'utf8');
  assert.match(buildPs1, /LogChecker\.exe/);
  assert.doesNotMatch(buildPs1, /PingLogChecker/);
});

