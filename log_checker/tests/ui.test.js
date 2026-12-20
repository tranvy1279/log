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
