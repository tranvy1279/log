(function (root) {
  'use strict';

  const PAD = { top: 14, right: 16, bottom: 26, left: 48 };

  function formatAxisTime(ms, spanMs) {
    const d = new Date(ms);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    if (spanMs >= 24 * 3600 * 1000) {
      const dd = String(d.getDate()).padStart(2, '0');
      const mo = String(d.getMonth() + 1).padStart(2, '0');
      return `${dd}/${mo} ${hh}:${mm}`;
    }
    if (spanMs >= 2 * 3600 * 1000) {
      return `${hh}:${mm}`;
    }
    return `${hh}:${mm}:${ss}`;
  }

  function formatExactTime(ms) {
    const d = new Date(ms);
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    const cc = String(Math.floor(d.getMilliseconds() / 10)).padStart(2, '0');
    return `${dd}/${mo} ${hh}:${mm}:${ss}.${cc}`;
  }

  function createTimelineChart(canvas, tooltipEl, options) {
    const ctx = canvas.getContext('2d');
    const onRangeSelect = (options && options.onRangeSelect) || function () {};
    const onEventSelect = (options && options.onEventSelect) || function () {};

    let state = {
      entries: [],
      gaps: [],
      activeTypes: null,
      gapThresholdMs: 10000,
      minMs: 0,
      maxMs: 0,
      maxLatency: 20,
    };

    let dragState = {
      active: false,
      startX: 0,
      currentX: 0,
    };

    let hoverX = null;
    let selectedEntry = null;

    function getDims() {
      const rect = canvas.getBoundingClientRect();
      return {
        width: Math.max(200, Math.floor(rect.width)),
        height: Math.max(140, Math.floor(rect.height)),
      };
    }

    function timeToX(ms, plotLeft, plotWidth) {
      const span = Math.max(1, state.maxMs - state.minMs);
      return plotLeft + ((ms - state.minMs) / span) * plotWidth;
    }

    function xToTime(x, plotLeft, plotWidth) {
      const clamped = Math.max(plotLeft, Math.min(plotLeft + plotWidth, x));
      const ratio = (clamped - plotLeft) / Math.max(1, plotWidth);
      return state.minMs + ratio * (state.maxMs - state.minMs);
    }

    function latencyToY(ms, plotTop, plotHeight) {
      const clamped = Math.max(0, Math.min(state.maxLatency, ms));
      const ratio = clamped / Math.max(1, state.maxLatency);
      return plotTop + plotHeight - ratio * plotHeight;
    }

    function setData(data) {
      const entries = (data && data.entries) || [];
      const gaps = (data && data.gaps) || [];
      const gapThresholdMs = (data && data.gapThresholdMs) || 10000;
      const activeTypes = (data && data.activeTypes) || null;

      let minMs = data && data.rangeStartMs ? data.rangeStartMs : 0;
      let maxMs = data && data.rangeEndMs ? data.rangeEndMs : 0;

      if (entries.length > 0) {
        if (!minMs) minMs = entries[0].timestampMs;
        if (!maxMs) maxMs = entries[entries.length - 1].timestampMs;
      }
      if (maxMs <= minMs) {
        maxMs = minMs + 1000;
      }

      let maxLat = 10;
      for (let i = 0; i < entries.length; i += 1) {
        const lat = entries[i].latencyMs;
        if (lat !== null && lat !== undefined && lat > maxLat) {
          maxLat = lat;
        }
      }
      // Nice round ceiling for Y-axis
      const paddedMax = maxLat <= 10 ? 12 : Math.ceil(maxLat * 1.15);

      state = {
        entries,
        gaps,
        activeTypes,
        gapThresholdMs,
        minMs,
        maxMs,
        maxLatency: paddedMax,
      };
      render();
    }

    function drawGrid(width, height, plotLeft, plotTop, plotWidth, plotHeight) {
      ctx.clearRect(0, 0, width, height);

      // Horizontal grid lines (Y axis = latency ms)
      const ticks = 4;
      ctx.font = '11px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      for (let i = 0; i <= ticks; i += 1) {
        const val = Math.round((state.maxLatency / ticks) * i);
        const y = Math.round(plotTop + plotHeight - (plotHeight / ticks) * i) + 0.5;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(plotLeft, y);
        ctx.lineTo(plotLeft + plotWidth, y);
        ctx.stroke();

        ctx.fillStyle = '#94a3b8';
        ctx.fillText(`${val}ms`, plotLeft - 7, y);
      }

      // Vertical time axis labels
      const span = state.maxMs - state.minMs;
      const xTicks = Math.max(3, Math.min(7, Math.floor(plotWidth / 120)));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (let i = 0; i <= xTicks; i += 1) {
        const t = state.minMs + (span / xTicks) * i;
        const x = Math.round(plotLeft + (plotWidth / xTicks) * i) + 0.5;
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
        ctx.beginPath();
        ctx.moveTo(x, plotTop);
        ctx.lineTo(x, plotTop + plotHeight);
        ctx.stroke();

        ctx.fillStyle = '#94a3b8';
        if (i === 0) ctx.textAlign = 'left';
        else if (i === xTicks) ctx.textAlign = 'right';
        else ctx.textAlign = 'center';
        ctx.fillText(formatAxisTime(t, span), x, plotTop + plotHeight + 6);
      }
    }

    function drawGaps(plotLeft, plotTop, plotWidth, plotHeight) {
      for (let i = 0; i < state.gaps.length; i += 1) {
        const g = state.gaps[i];
        const x1 = Math.max(plotLeft, timeToX(g.startMs, plotLeft, plotWidth));
        const x2 = Math.min(plotLeft + plotWidth, timeToX(g.endMs, plotLeft, plotWidth));
        if (x2 <= x1) continue;

        ctx.fillStyle = 'rgba(100, 116, 139, 0.16)';
        ctx.fillRect(x1, plotTop, Math.max(2, x2 - x1), plotHeight);

        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x1, plotTop);
        ctx.lineTo(x1, plotTop + plotHeight);
        ctx.moveTo(x2, plotTop);
        ctx.lineTo(x2, plotTop + plotHeight);
        ctx.stroke();
        ctx.restore();
      }
    }

    function isDimmed(type) {
      return state.activeTypes && !state.activeTypes.has(type);
    }

    function drawSeries(plotLeft, plotTop, plotWidth, plotHeight) {
      const entries = state.entries;
      if (entries.length === 0) return;

      const denseMode = entries.length > plotWidth * 1.4;

      // Error vertical markers first
      for (let i = 0; i < entries.length; i += 1) {
        const e = entries[i];
        if (e.type === 'reply' || e.type === 'other') continue;
        const x = timeToX(e.timestampMs, plotLeft, plotWidth);
        const alpha = isDimmed(e.type) ? 0.15 : 0.72;
        if (e.type === 'general_failure') {
          ctx.fillStyle = `rgba(239, 68, 68, ${alpha * 0.25})`;
          ctx.fillRect(x - 1.5, plotTop, 3, plotHeight);
          ctx.fillStyle = `rgba(239, 68, 68, ${alpha})`;
          ctx.fillRect(x - 1.5, plotTop, 3, 7);
          ctx.fillRect(x - 1.5, plotTop + plotHeight - 7, 3, 7);
        } else if (e.type === 'timeout') {
          ctx.fillStyle = `rgba(245, 158, 11, ${alpha * 0.25})`;
          ctx.fillRect(x - 1.5, plotTop, 3, plotHeight);
          ctx.fillStyle = `rgba(245, 158, 11, ${alpha})`;
          ctx.fillRect(x - 1.5, plotTop, 3, 7);
          ctx.fillRect(x - 1.5, plotTop + plotHeight - 7, 3, 7);
        } else if (e.type === 'unreachable') {
          ctx.fillStyle = `rgba(168, 85, 247, ${alpha * 0.25})`;
          ctx.fillRect(x - 1.5, plotTop, 3, plotHeight);
          ctx.fillStyle = `rgba(168, 85, 247, ${alpha})`;
          ctx.fillRect(x - 1.5, plotTop, 3, 7);
        }
      }

      const replyAlpha = isDimmed('reply') ? 0.18 : 0.95;

      if (!denseMode) {
        // Connected polyline for continuous reply segments
        ctx.strokeStyle = `rgba(34, 197, 94, ${replyAlpha * 0.75})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        let drawingSegment = false;
        let prevReplyTime = -Infinity;

        for (let i = 0; i < entries.length; i += 1) {
          const e = entries[i];
          if (e.type !== 'reply' || e.latencyMs === null) {
            drawingSegment = false;
            continue;
          }
          const x = timeToX(e.timestampMs, plotLeft, plotWidth);
          const y = latencyToY(e.latencyMs, plotTop, plotHeight);
          const brokenByGap = e.timestampMs - prevReplyTime >= state.gapThresholdMs;

          if (!drawingSegment || brokenByGap) {
            ctx.moveTo(x, y);
            drawingSegment = true;
          } else {
            ctx.lineTo(x, y);
          }
          prevReplyTime = e.timestampMs;
        }
        ctx.stroke();

        // Dots for replies
        for (let i = 0; i < entries.length; i += 1) {
          const e = entries[i];
          if (e.type !== 'reply' || e.latencyMs === null) continue;
          const x = timeToX(e.timestampMs, plotLeft, plotWidth);
          const y = latencyToY(e.latencyMs, plotTop, plotHeight);
          ctx.fillStyle =
            e.latencyMs >= 80
              ? `rgba(239, 68, 68, ${replyAlpha})`
              : e.latencyMs >= 30
              ? `rgba(245, 158, 11, ${replyAlpha})`
              : `rgba(34, 197, 94, ${replyAlpha})`;
          ctx.beginPath();
          ctx.arc(x, y, entries.length < 180 ? 2.7 : 1.9, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Pixel-bucketed min/max/avg rendering for large logs
        const pxCount = Math.ceil(plotWidth);
        const buckets = new Array(pxCount);
        for (let i = 0; i < entries.length; i += 1) {
          const e = entries[i];
          if (e.type !== 'reply' || e.latencyMs === null) continue;
          const px = Math.min(
            pxCount - 1,
            Math.max(0, Math.floor(timeToX(e.timestampMs, plotLeft, plotWidth) - plotLeft))
          );
          let b = buckets[px];
          if (!b) {
            b = { min: e.latencyMs, max: e.latencyMs, sum: e.latencyMs, count: 1 };
            buckets[px] = b;
          } else {
            if (e.latencyMs < b.min) b.min = e.latencyMs;
            if (e.latencyMs > b.max) b.max = e.latencyMs;
            b.sum += e.latencyMs;
            b.count += 1;
          }
        }

        // Min-max range band
        ctx.fillStyle = `rgba(34, 197, 94, ${replyAlpha * 0.28})`;
        for (let px = 0; px < pxCount; px += 1) {
          const b = buckets[px];
          if (!b) continue;
          const yTop = latencyToY(b.max, plotTop, plotHeight);
          const yBot = latencyToY(b.min, plotTop, plotHeight);
          ctx.fillRect(plotLeft + px, yTop, 1.5, Math.max(1.5, yBot - yTop));
        }

        // Average line
        ctx.strokeStyle = `rgba(34, 197, 94, ${replyAlpha})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        let active = false;
        for (let px = 0; px < pxCount; px += 1) {
          const b = buckets[px];
          if (!b) {
            active = false;
            continue;
          }
          const avg = b.sum / b.count;
          const x = plotLeft + px + 0.5;
          const y = latencyToY(avg, plotTop, plotHeight);
          if (!active) {
            ctx.moveTo(x, y);
            active = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }
    }

    function drawSelected(plotLeft, plotTop, plotWidth, plotHeight) {
      if (!selectedEntry) return;
      const x = timeToX(selectedEntry.timestampMs, plotLeft, plotWidth);
      if (x < plotLeft || x > plotLeft + plotWidth) return;

      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.95)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, plotTop);
      ctx.lineTo(x + 0.5, plotTop + plotHeight);
      ctx.stroke();

      const y =
        selectedEntry.type === 'reply' && selectedEntry.latencyMs !== null
          ? latencyToY(selectedEntry.latencyMs, plotTop, plotHeight)
          : plotTop + 10;
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 2, 0, Math.PI * 2);
      ctx.fillStyle = '#e0f2fe';
      ctx.fill();
      ctx.restore();
    }

    function drawOverlay(plotLeft, plotTop, plotWidth, plotHeight) {
      if (dragState.active) {
        const x1 = Math.max(plotLeft, Math.min(dragState.startX, dragState.currentX));
        const x2 = Math.min(plotLeft + plotWidth, Math.max(dragState.startX, dragState.currentX));
        ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
        ctx.fillRect(x1, plotTop, x2 - x1, plotHeight);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x1 + 0.5, plotTop + 0.5, Math.max(1, x2 - x1), plotHeight - 1);
      } else if (hoverX !== null && hoverX >= plotLeft && hoverX <= plotLeft + plotWidth) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(hoverX + 0.5, plotTop);
        ctx.lineTo(hoverX + 0.5, plotTop + plotHeight);
        ctx.stroke();
        ctx.restore();
      }
    }

    function findNearestEntry(targetMs) {
      const entries = state.entries;
      if (entries.length === 0) return null;
      let lo = 0;
      let hi = entries.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (entries[mid].timestampMs < targetMs) lo = mid + 1;
        else hi = mid;
      }
      if (lo > 0) {
        const d1 = Math.abs(entries[lo - 1].timestampMs - targetMs);
        const d2 = Math.abs(entries[lo].timestampMs - targetMs);
        if (d1 < d2) return entries[lo - 1];
      }
      return entries[lo];
    }

    function updateTooltip(clientX, clientY) {
      if (!tooltipEl || state.entries.length === 0 || dragState.active) {
        if (tooltipEl) tooltipEl.hidden = true;
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const plotLeft = PAD.left;
      const plotTop = PAD.top;
      const plotWidth = rect.width - PAD.left - PAD.right;
      const plotHeight = rect.height - PAD.top - PAD.bottom;

      if (x < plotLeft || x > plotLeft + plotWidth || y < plotTop || y > plotTop + plotHeight) {
        tooltipEl.hidden = true;
        return;
      }

      const targetMs = xToTime(x, plotLeft, plotWidth);

      // Check if cursor is inside a logging gap
      const activeGap = state.gaps.find(
        (g) => targetMs >= g.startMs && targetMs <= g.endMs
      );

      const nearest = findNearestEntry(targetMs);
      if (!nearest && !activeGap) {
        tooltipEl.hidden = true;
        return;
      }

      let html = '';
      if (activeGap) {
        const sec = (activeGap.durationMs / 1000).toFixed(1);
        html = `<div class="tt-time">Gián đoạn ghi log (${sec}s)</div>
                <div class="tt-line">${formatExactTime(activeGap.startMs)} → ${formatExactTime(activeGap.endMs)}</div>`;
      } else {
        const latText =
          nearest.type === 'reply'
            ? nearest.isSubMs
              ? '<1 ms'
              : nearest.latencyMs !== null
              ? `${nearest.latencyMs} ms`
              : 'Reply'
            : nearest.message;
        html = `<div class="tt-time">#${nearest.lineNo} • ${nearest.rawTimestamp}</div>
                <div class="tt-line">${escapeHtml(latText)}</div>`;
      }

      tooltipEl.innerHTML = html;
      tooltipEl.hidden = false;

      const tipW = tooltipEl.offsetWidth || 200;
      const left = x + 14 + tipW > rect.width ? x - tipW - 12 : x + 14;
      const top = Math.max(8, Math.min(rect.height - 64, y - 18));
      tooltipEl.style.left = `${left}px`;
      tooltipEl.style.top = `${top}px`;
    }

    function escapeHtml(s) {
      return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    }

    function render() {
      const { width, height } = getDims();
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }
      ctx.save();
      ctx.scale(dpr, dpr);

      const plotLeft = PAD.left;
      const plotTop = PAD.top;
      const plotWidth = Math.max(40, width - PAD.left - PAD.right);
      const plotHeight = Math.max(40, height - PAD.top - PAD.bottom);

      drawGrid(width, height, plotLeft, plotTop, plotWidth, plotHeight);
      if (state.entries.length === 0) {
        ctx.fillStyle = '#64748b';
        ctx.font = '13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Không có dữ liệu trong khoảng thời gian đã chọn', width / 2, height / 2);
      } else {
        drawGaps(plotLeft, plotTop, plotWidth, plotHeight);
        drawSeries(plotLeft, plotTop, plotWidth, plotHeight);
        drawSelected(plotLeft, plotTop, plotWidth, plotHeight);
        drawOverlay(plotLeft, plotTop, plotWidth, plotHeight);
      }
      ctx.restore();
    }

    canvas.addEventListener('mousedown', (ev) => {
      if (ev.button !== 0 || state.entries.length === 0) return;
      const rect = canvas.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const plotLeft = PAD.left;
      const plotWidth = rect.width - PAD.left - PAD.right;
      if (x < plotLeft || x > plotLeft + plotWidth) return;
      dragState = { active: true, startX: x, currentX: x };
      if (tooltipEl) tooltipEl.hidden = true;
      render();
    });

    window.addEventListener('mousemove', (ev) => {
      if (dragState.active) {
        const rect = canvas.getBoundingClientRect();
        dragState.currentX = ev.clientX - rect.left;
        render();
      }
    });

    window.addEventListener('mouseup', () => {
      if (!dragState.active) return;
      const rect = canvas.getBoundingClientRect();
      const plotLeft = PAD.left;
      const plotWidth = rect.width - PAD.left - PAD.right;
      const deltaPx = Math.abs(dragState.currentX - dragState.startX);
      const xA = dragState.startX;
      const xB = dragState.currentX;
      dragState.active = false;

      if (deltaPx >= 10) {
        const t1 = xToTime(Math.min(xA, xB), plotLeft, plotWidth);
        const t2 = xToTime(Math.max(xA, xB), plotLeft, plotWidth);
        if (t2 > t1) {
          onRangeSelect(Math.floor(t1), Math.ceil(t2));
        }
      } else {
        // A click (not a drag) selects the nearest event at that time.
        const targetMs = xToTime(xA, plotLeft, plotWidth);
        const nearest = findNearestEntry(targetMs);
        if (nearest) {
          selectedEntry = nearest;
          onEventSelect(nearest);
        }
      }
      render();
    });

    canvas.addEventListener('mousemove', (ev) => {
      if (dragState.active) return;
      const rect = canvas.getBoundingClientRect();
      hoverX = ev.clientX - rect.left;
      render();
      updateTooltip(ev.clientX, ev.clientY);
    });

    canvas.addEventListener('mouseleave', () => {
      hoverX = null;
      if (tooltipEl) tooltipEl.hidden = true;
      render();
    });

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => render());
      ro.observe(canvas);
    }

    function setSelected(entry) {
      selectedEntry = entry || null;
      render();
    }

    return {
      setData,
      setSelected,
      render,
    };
  }

  root.PingChart = { createTimelineChart };
})(typeof globalThis !== 'undefined' ? globalThis : this);
