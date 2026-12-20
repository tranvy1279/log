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

  // Chips are built from dataset types, not hardcoded ping-only HTML.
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

  // Renamed to a general log viewer; exe name stays PingLogChecker.exe.
  assert.match(html, /<h1>Log Checker<\/h1>/);

});

test('zoom out, range confirm button, and out-of-data warning', () => {
  // Zoom out button + history stack + '-' shortcut.
  assert.match(html, /id="btnZoomOut"/);
  assert.match(appJs, /zoomHistory: \[\]/);
  assert.match(appJs, /function pushZoomHistory\(\)/);
  assert.match(appJs, /function zoomOut\(\)/);
  assert.match(appJs, /btnZoomOut\.addEventListener\('click', zoomOut\)/);
  assert.match(appJs, /ev\.key === '-'/);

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
