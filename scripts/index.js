// MAIN-world access is needed for Intra's React event context. Keep helpers private.
(() => {
'use strict';

// The bundled, offline sample must not navigate to real student events.
const isDemo = ['file:', 'safari-web-extension:'].includes(location.protocol) &&
  location.pathname.endsWith('/demo.html') && document.documentElement.hasAttribute('data-42events-demo');
// A touch-capable Windows laptop still uses the desktop calendar actions.
// iPadOS with a trackpad can report a Mac platform and a fine pointer.
const coarsePointer = window.matchMedia?.('(pointer: coarse)')?.matches;
const touchDevice = isDemo || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ||
  (coarsePointer && !/^Win/.test(navigator.platform));
const detailPath = /\/(?:events|exams)\/[^/]+/;
// Safari also excludes these documents in its manifest. Check again on
// in-page navigation, where a new document is not necessarily loaded.
const leaveDetailsAlone = touchDevice || navigator.vendor === 'Apple Computer, Inc.';
const skipDetail = () => leaveDetailsAlone && detailPath.test(location.pathname);
if (skipDetail()) return;

/** Link plain web URLs without reparsing HTML or changing existing anchors. */
function linkifyEventText(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      return node.parentElement?.closest('a, button, script, style, textarea, input, select, code, pre, [contenteditable], h4')
        ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    }
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.nodeValue;
    const pattern = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;
    const fragment = document.createDocumentFragment();
    let offset = 0;
    for (const match of text.matchAll(pattern)) {
      let url = match[0].replace(/[.,!?;:]+$/, '');
      // Keep balanced parentheses in URLs, but leave surrounding punctuation outside.
      while (/[)\]}]$/.test(url)) {
        const close = url.at(-1);
        const open = { ')': '(', ']': '[', '}': '{' }[close];
        if (url.split(close).length <= url.split(open).length) break;
        url = url.slice(0, -1).replace(/[.,!?;:]+$/, '');
      }
      let href;
      try {
        href = new URL(/^www\./i.test(url) ? `https://${url}` : url);
        if (!href.hostname || !['http:', 'https:'].includes(href.protocol)) continue;
      } catch {
        continue;
      }
      fragment.append(document.createTextNode(text.slice(offset, match.index)));
      const anchor = document.createElement('a');
      anchor.href = href.href;
      anchor.textContent = url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.style.cssText = 'color:inherit;text-decoration:underline;overflow-wrap:anywhere';
      fragment.append(anchor);
      offset = match.index + url.length;
    }
    if (offset) {
      fragment.append(document.createTextNode(text.slice(offset)));
      node.replaceWith(fragment);
    }
  }
}

/** Handle announcement banners, asynchronously opened dialogs and event pages. */
function linkifyVisibleEvents() {
  if (skipDetail()) return;
  // Profile announcements contain plain text URLs, including on the home page.
  document.querySelectorAll('.border-b-2.border-legacy-main p').forEach(linkifyEventText);
  document.querySelectorAll('div[role="dialog"]').forEach(linkifyEventText);
  if (!detailPath.test(location.pathname)) return;
  document.querySelectorAll('.pb-6.break-words').forEach(description => {
    linkifyEventText(description);
    // The event metadata (including location) appears immediately above the body.
    if (description.previousElementSibling) linkifyEventText(description.previousElementSibling);
  });
}

/**
 * Converts a date string to the format YYYYMMDDTHHmm00Z for Google Calendar.
 * @param {string|Date} dateInput
 * @returns {string}
 */
function convertDate(dateInput) {
  const date = parseEventDate(dateInput);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** Parse API timestamps as UTC unless an explicit timezone is present. */
function parseEventDate(value) {
  if (value instanceof Date) return new Date(value.getTime());
  if (typeof value !== 'string' || !value.trim()) return new Date(NaN);
  return new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : value + 'Z');
}

// RFC 5545 TEXT escapes keep event content inside its property. Fold at
// 75 UTF-8 octets (including the continuation space), never inside a character.
function icalText(value) {
  return String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .replace(/[\\;,]/g, '\\$&').replace(/\r\n|\r|\n/g, '\\n');
}
function foldCalendarLine(line) {
  let bytes = 0;
  let result = '';
  for (const char of line) {
    const code = char.codePointAt(0);
    const size = code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
    if (bytes + size > 75) {
      result += '\r\n ';
      bytes = 1;
    }
    result += char;
    bytes += size;
  }
  return result;
}

function calendarFile(event) {
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//42 Events//Intra agenda//EN',
    'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    'UID:' + icalText(event.url), 'DTSTAMP:' + convertDate(new Date()),
    'DTSTART:' + convertDate(event.start), 'DTEND:' + convertDate(event.end),
    'SUMMARY:' + icalText(event.title), 'LOCATION:' + icalText(event.location),
    'DESCRIPTION:' + icalText(event.notes), 'URL:' + event.url,
    'END:VEVENT', 'END:VCALENDAR', ''
  ].map(foldCalendarLine).join('\r\n');
}

function calendarNotes(description, url) {
  const text = String(description ?? '').replace(/\r\n?/g, '\n').trim();
  const characters = Array.from(text);
  const preview = characters.length > 200 ? characters.slice(0, 200).join('').trimEnd() + '…' : text;
  return [preview, 'See Detail: ' + url].filter(Boolean).join('\n\n');
}

const calendarFiles = new Map();
function localCalendarLink(link, event, eventID) {
  link.title = touchDevice ? 'Add to Calendar' : 'Download .ics';
  link.setAttribute('aria-label', link.title);
  const start = parseEventDate(event.start);
  const end = parseEventDate(event.end);
  if (!(end > start)) {
    link.setAttribute('aria-disabled', 'true');
    link.title = 'Start or end time unavailable';
    return;
  }
  event = { ...event, notes: calendarNotes(event.notes, event.url) };
  const bridge = isDemo && location.protocol === 'file:' && window.webkit?.messageHandlers?.previewEvent;
  if (bridge) {
    link.href = '#';
    link.addEventListener('click', e => {
      e.preventDefault();
      bridge.postMessage({ ...event, start: start.toISOString(), end: end.toISOString() });
    });
    return;
  }
  // Keep the link inline on iOS so Safari opens the system calendar sheet.
  if (!touchDevice) {
    const id = String(eventID);
    link.download = /^\d+$/.test(id) ? `42-events-${id}.ics` : '42-events.ics';
  }
  const blob = new Blob([calendarFile(event)], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  link.href = url;
  calendarFiles.set(link, url);
}

/** Start in the browser's clock format and offer the opposite format. */
function eventTimeFormatters() {
  const options = { hour: '2-digit', minute: '2-digit' };
  const time = new Intl.DateTimeFormat(undefined, options);
  const { hour12, timeZone } = time.resolvedOptions();
  const alternate = new Intl.DateTimeFormat(undefined, {
    ...options, timeZone, hourCycle: hour12 ? 'h23' : 'h12'
  });
  return { time, alternate };
}

// A native button handles keyboard, mouse and touch without opening the card.
function setAlternateLabel(label, primary, alternate) {
  label.removeAttribute('title');
  if (!alternate || label.closest('button, a, [role="button"]')) {
    label.textContent = primary;
    return () => label.childElementCount === 0 && label.textContent === primary;
  }

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'event-alternate-42events';
  button.style.cssText = 'background:none;border:0;margin:0;padding:0;color:inherit;font:inherit;' +
    'text-decoration:underline dotted;text-underline-offset:3px;cursor:pointer;' +
    'max-width:100%;overflow-wrap:anywhere';
  if (coarsePointer || touchDevice) {
    button.style.minHeight = '44px';
    button.style.minWidth = 'min(44px,100%)';
  }
  let showAlternate = false;
  function render() {
    button.textContent = showAlternate ? alternate : primary;
    button.setAttribute('aria-label', `${button.textContent}. Show ${showAlternate ? primary : alternate}`);
  }
  render();
  button.addEventListener('click', event => {
    event.stopPropagation();
    showAlternate = !showAlternate;
    render();
  });
  label.replaceChildren(button);
  return () => label.childNodes.length === 1 && label.firstChild === button;
}

/** Emphasize the start/end times in the existing dialog date line. */
function updateDialogTime(eventObj, dialog = document.querySelector('div[role="dialog"]')) {
  const dateLine = dialog?.querySelector('h4')?.nextElementSibling;
  const start = parseEventDate(eventObj.beginAt);
  const end = parseEventDate(eventObj.endAt);
  if (!dateLine || !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) || end < start) return;

  const { time, alternate } = eventTimeFormatters();
  const date = new Intl.DateTimeFormat(undefined, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
  });
  const sameDay = start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth() && start.getDate() === end.getDate();
  const endDate = sameDay ? '' : `${date.format(end)} `;
  const formatRange = (formatter) => `${formatter.format(start)}–${endDate}${formatter.format(end)}`;
  const range = document.createElement('strong');
  range.style.cssText = 'font-weight:700;font-size:16px;font-variant-numeric:tabular-nums';
  setAlternateLabel(range, formatRange(time), formatRange(alternate));
  dateLine.replaceChildren(document.createTextNode(`${date.format(start)} · `), range);
}

/** Use the same visibility rule when opening and closing an event dialog. */
function isEventDialogOpen(dialog) {
  return dialog.isConnected && dialog.getAttribute('data-state') !== 'closed' &&
    !dialog.closest('[hidden], [aria-hidden="true"]') &&
    dialog.checkVisibility?.({ checkVisibilityCSS: true }) !== false;
}

// WebKit can throttle history updates. The links should still work when it does.
function replaceHistoryUrl(state, url) {
  try {
    window.history.replaceState(state, '', url);
    return true;
  } catch {
    return false;
  }
}

/** Show the dialog's permalink without navigating away from the list. */
const dialogUrlSessions = new WeakMap();
let returningToAgenda;
function syncDialogUrl(dialog, permalink) {
  if (dialogUrlSessions.has(dialog)) return;
  const originalUrl = window.location.href;
  const originalState = window.history.state;
  // History URLs must stay on the current origin, including profile-v3.
  const dialogUrl = new URL(new URL(permalink).pathname, window.location.origin).href;
  if (!replaceHistoryUrl(originalState, dialogUrl)) return;

  const restore = () => {
    observer.disconnect();
    dialogUrlSessions.delete(dialog);
    // Do not undo a real navigation that happened while the dialog was open.
    if (window.location.href === dialogUrl) {
      replaceHistoryUrl(originalState, originalUrl);
    }
  };
  const observer = new MutationObserver(records => {
    if (!isEventDialogOpen(dialog)) return restore();
    // Safari skips the document while the address bar shows a detail URL.
    // Only linkify late content in the original, still-open agenda dialog.
    if (leaveDetailsAlone && location.href === dialogUrl &&
        records.some(record => record.type !== 'attributes' && dialog.contains(record.target))) {
      linkifyEventText(dialog);
    }
  });
  dialogUrlSessions.set(dialog, restore);
  observer.observe(document.body, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ['data-state', 'hidden', 'aria-hidden', 'class', 'style']
  });
}

// Keep real tap targets in the picker. On iOS a select's change event
// can arrive without user activation, so clipboard.writeText is rejected.
function makeActionPicker(actions, dialog, copy, calendar) {
  actions.style.cssText = 'position:relative;display:inline-flex;flex:none;margin-inline-end:auto;align-self:center';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.textContent = '⋯';
  toggle.setAttribute('aria-label', '42 Events actions');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.style.cssText = 'display:grid;place-items:center;min-width:44px;min-height:44px;padding:0;' +
    'cursor:pointer;background:transparent;color:inherit;border:1px solid #94a3b866;border-radius:7px;' +
    'font:600 23px/1 system-ui;touch-action:manipulation';
  const menu = document.createElement('span');
  menu.hidden = true;
  menu.setAttribute('role', 'group');
  menu.setAttribute('aria-label', '42 Events');
  menu.style.cssText = 'position:absolute;bottom:calc(100% + 6px);left:0;z-index:10;' +
    'background:Canvas;color:CanvasText;box-shadow:0 4px 24px #0002,0 1px 5px #0001;' +
    'width:min(219px,72vw);border:1px solid #94a3b844;border-radius:16px;padding:4px;' +
    'max-height:60dvh;overflow:auto;box-sizing:border-box';
  const itemStyle = 'display:flex;align-items:center;justify-content:space-between;gap:12px;' +
    'background:transparent;color:inherit;cursor:pointer;padding:8px 12px;border:0;text-align:left;' +
    'text-decoration:none;font:400 16px/1.3 system-ui;width:100%;min-height:46px;box-sizing:border-box';
  function item(control, label, path) {
    control.textContent = label;
    control.className = '';
    control.style.cssText = itemStyle;
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('aria-hidden', 'true');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.style.cssText = 'flex:none;width:20px;height:20px;fill:none;stroke:currentColor;' +
      'stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round';
    const shape = document.createElementNS(icon.namespaceURI, 'path');
    shape.setAttribute('d', path);
    icon.append(shape);
    control.append(icon);
    menu.append(control);
  }
  item(calendar, 'Add to Calendar', 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM3 10h18M8 3v4m8-4v4M12 13v5m-2.5-2.5h5');
  item(copy, 'Copy link', 'M10 14l4-4M7 10l-2 2a5 5 0 0 0 7 7l2-2M10 7l2-2a5 5 0 0 1 7 7l-2 2');
  copy.style.borderTop = '1px solid #94a3b844';
  actions.append(toggle, menu);

  function close() {
    menu.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    dialog.removeEventListener('pointerdown', outside, true);
  }
  function outside(event) {
    if (!actions.contains(event.target)) close();
  }
  toggle.addEventListener('click', () => {
    if (!menu.hidden) return close();
    menu.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    dialog.addEventListener('pointerdown', outside, true);
  });
  menu.addEventListener('click', close);
  actions.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || menu.hidden) return;
    event.stopPropagation();
    event.preventDefault();
    close();
    toggle.focus({ preventScroll: true });
  });
  actions.addEventListener('focusout', event => {
    if (event.relatedTarget && !actions.contains(event.relatedTarget)) close();
  });
  return toggle;
}

/**
 * Adds the link and calendar actions to the event dialog.
 * @param {Object} eventObj - Event data.
 */
function addCalendarButton(eventObj, dialog = document.querySelector('div[role="dialog"]')) {
  updateDialogTime(eventObj, dialog);
  if (!dialog) return;
  const path = `${eventObj.kind === 'exam' ? 'exams' : 'events'}/${encodeURIComponent(eventObj.id)}`;
  const permalink = isDemo ? `https://example.org/#${path}` : `https://profile.intra.42.fr/${path}`;
  if (!isDemo) syncDialogUrl(dialog, permalink);
  const heading = dialog.querySelector('h4');
  if (heading) {
    let titleLink = heading.querySelector('.event-permalink-42events');
    if (!titleLink) {
      titleLink = document.createElement('a');
      titleLink.className = 'event-permalink-42events';
      titleLink.style.cssText = 'color:inherit;text-decoration:none;cursor:pointer';
      if (touchDevice && !isDemo) {
        titleLink.addEventListener('click', event => {
          // A normal tap should leave the agenda URL as Safari's Back entry.
          // Leave long-press and modified clicks to the browser.
          if (event.defaultPrevented || event.button !== 0 || event.metaKey ||
              event.ctrlKey || event.shiftKey || event.altKey) return;
          dialogUrlSessions.get(dialog)?.();
          returningToAgenda = dialog;
        });
      }
      titleLink.append(...heading.childNodes);
      heading.append(titleLink);
    }
    titleLink.href = permalink;
    titleLink.target = touchDevice ? '_self' : '_blank';
    titleLink.rel = 'noopener noreferrer';
  }
  const footer = dialog.querySelector('.justify-end');
  if (!footer) return;
  footer.querySelector('.event-actions-42events')?.remove();
  const actions = document.createElement('span');
  actions.className = 'event-actions-42events';
  actions.style.cssText = 'display:inline-flex;align-items:center;gap:8px';
  const localLink = document.createElement('a');
  localCalendarLink(localLink, {
    title: eventObj.name, location: eventObj.location ?? '', url: permalink,
    notes: String(eventObj.description ?? '').trim(), start: eventObj.beginAt, end: eventObj.endAt
  }, eventObj.id);
  const copyButton = document.createElement('button');
  copyButton.type = 'button';
  copyButton.className = 'text-4xl';
  copyButton.style.cssText = 'cursor:pointer;display:inline-flex;align-items:center;justify-content:center;width:1.2em;height:1.2em';
  copyButton.textContent = '🔗';
  copyButton.title = 'Copy permalink';
  copyButton.setAttribute('aria-label', 'Copy permalink');
  let picker;
  if (touchDevice) {
    picker = makeActionPicker(actions, dialog, copyButton, localLink);
    // The profile locks page scrolling under its fixed dialog. Keep the
    // footer reachable in landscape and when the title takes several lines.
    const layout = getComputedStyle(dialog);
    if (layout.position === 'fixed') {
      const top = Math.max(0, parseFloat(layout.top) || 0);
      if (layout.maxHeight === 'none') {
        dialog.style.maxHeight = `calc(100dvh - ${top + 8}px - env(safe-area-inset-bottom, 0px))`;
      }
      dialog.style.overflowY = 'auto';
      // On return from Calendar, Safari expands its toolbar. WebKit otherwise
      // keeps the full 384px description row and clips the bottom controls.
      const body = dialog.querySelector(':scope > .overflow-x-scroll.max-h-96');
      if (body && layout.display === 'grid' && footer.parentElement === dialog) {
        body.style.minHeight = '0';
        body.style.overflowY = 'auto';
        dialog.style.gridTemplateRows = Array.from(dialog.children,
          row => row === body ? 'minmax(0, 1fr)' : 'max-content').join(' ');
      }
    }
  } else {
    const description = Array.from(String(eventObj.description ?? '').trim().replaceAll('\r', ''))
      .slice(0, 200).join('') + '...\n\nSee Detail: ' + permalink;
    const queryParams = new URLSearchParams({
      action: 'TEMPLATE', dates: convertDate(eventObj.beginAt) + '/' + convertDate(eventObj.endAt),
      details: description, location: eventObj.location ?? '', text: eventObj.name
    });
    const calendarLink = document.createElement('a');
    calendarLink.href = 'https://calendar.google.com/calendar/render?' + queryParams;
    calendarLink.target = '_blank';
    calendarLink.rel = 'noopener noreferrer';
    calendarLink.setAttribute('aria-label', 'Add to Google Calendar');
    calendarLink.className = 'text-4xl';
    calendarLink.title = 'Add to Google Calendar';
    calendarLink.textContent = '📅';
    actions.append(copyButton, calendarLink);
    if (localLink.hasAttribute('download')) {
      localLink.textContent = '.ics';
      localLink.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;gap:4px;' +
        'min-height:40px;padding:0 10px;border:1px solid #00a5a9;border-radius:6px;box-sizing:border-box;' +
        'color:#006d71;background:#f3fdfc;font:600 14px/1 system-ui;text-decoration:none;cursor:pointer';
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('aria-hidden', 'true');
      icon.setAttribute('viewBox', '0 0 24 24');
      icon.style.cssText = 'width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;' +
        'stroke-linecap:round;stroke-linejoin:round';
      const arrow = document.createElementNS(icon.namespaceURI, 'path');
      arrow.setAttribute('d', 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4');
      icon.append(arrow);
      localLink.prepend(icon);
      actions.append(localLink);
    }
  }
  let feedbackTimer;
  copyButton.addEventListener('click', async () => {
    clearTimeout(feedbackTimer);
    if (!picker && !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
      copyButton.animate?.(
        [{ transform: 'scale(1)' }, { transform: 'scale(0.85)' }, { transform: 'scale(1)' }],
        { duration: 180, easing: 'ease-out' }
      );
    }
    try {
      await navigator.clipboard.writeText(permalink);
      if (picker) picker.textContent = '✓';
      else copyButton.textContent = '✅';
      copyButton.title = 'Permalink copied';
      copyButton.setAttribute('aria-label', 'Permalink copied');
    } catch (error) {
      if (picker) picker.textContent = '!';
      copyButton.title = 'Could not copy permalink. Please try again.';
      copyButton.setAttribute('aria-label', copyButton.title);
    }
    picker?.setAttribute('aria-label', copyButton.title);
    feedbackTimer = setTimeout(() => {
      if (picker) {
        picker.textContent = '⋯';
        picker.setAttribute('aria-label', '42 Events actions');
      } else copyButton.textContent = '🔗';
      copyButton.title = 'Copy permalink';
      copyButton.setAttribute('aria-label', 'Copy permalink');
    }, picker ? 1500 : 500);
  });
  footer.prepend(actions);
}

/**
 * Parses date and duration text to create start and end dates
 * @param {string} dateText - Text like "August 20, 2025 at 17:00"
 * @param {string} durationText - Text like "for about 2 hours" or "for 30 minutes"
 * @param {number} defaultDurationMinutes - Fallback if no duration is present
 * @returns {object} - Object with startDate and endDate
 */
function parseDateAndDuration(dateText, durationText, defaultDurationMinutes = 60) {
  // Parse the date text
  const dateMatch = dateText.match(/(\w+ \d+, \d+) at (\d+):(\d+)/);
  if (!dateMatch) return null;

  const [, datePart, hours, minutes] = dateMatch;
  // Parse the date properly with timezone offset for CET/CEST
  const monthNames = ["January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"];

  // Extract month, day, year from datePart
  const datePartMatch = datePart.match(/(\w+) (\d+), (\d+)/);
  if (!datePartMatch) return null;

  const [, monthName, day, year] = datePartMatch;
  const monthIndex = monthNames.indexOf(monthName);
  if (monthIndex === -1) return null;

  // 42 publishes these wall-clock times in Berlin time. Resolve the zone's
  // offset for the event date so winter events use CET and summer events CEST.
  const yearNumber = parseInt(year, 10);
  const monthNumber = monthIndex + 1;
  const dayNumber = parseInt(day, 10);
  const hourNumber = parseInt(hours, 10);
  const minuteNumber = parseInt(minutes, 10);
  const localAsUtc = Date.UTC(yearNumber, monthIndex, dayNumber, hourNumber, minuteNumber);
  const berlinFormatter = new Intl.DateTimeFormat('en-US-u-nu-latn', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  let startTimestamp = localAsUtc;
  for (let attempt = 0; attempt < 4; attempt++) {
    const parts = Object.fromEntries(berlinFormatter.formatToParts(new Date(startTimestamp))
      .filter(({ type }) => type !== 'literal')
      .map(({ type, value }) => [type, Number(value)]));
    const berlinWallAsUtc = Date.UTC(
      parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second
    );
    const adjustedTimestamp = startTimestamp + localAsUtc - berlinWallAsUtc;
    if (adjustedTimestamp === startTimestamp) break;
    startTimestamp = adjustedTimestamp;
  }
  const startDate = new Date(startTimestamp);

  // The legacy page may show minutes, hours, or a combination of both.
  const durationMatch = durationText.match(/\bfor\s+(?:about\s+)?(?:(\d+)\s+hours?(?:\s+(?:and\s+)?(\d+)\s+minutes?)?|(\d+)\s+minutes?)\b/i);
  const durationMinutes = durationMatch
    ? Number(durationMatch[1] || 0) * 60 + Number(durationMatch[2] || durationMatch[3] || 0)
    : defaultDurationMinutes;

  const endDate = new Date(startDate.getTime() + durationMinutes * 60 * 1000);

  return { startDate, endDate };
}

// Legacy detail pages may reuse the same elements across SPA navigations.
let detailLink;
let detailContent;
function addCalendarButtonForDetailPage() {
  if (leaveDetailsAlone) return;
  const subscribe = detailPath.test(location.pathname) && Array.from(document.querySelectorAll('a[href*="/events_users"]'))
    .find(link => link.textContent.includes('Subscribe') && !link.closest('[role="dialog"]'));
  if (!subscribe) {
    detailLink?.remove();
    detailLink = detailContent = undefined;
    return;
  }

  const textFrom = (selector, separator = '') => Array.from(document.querySelectorAll(selector))
    .filter(element => !element.closest('[role="dialog"]'))
    .map(element => element.textContent).join(separator).trim();
  const title = textFrom('h4') || 'Event';
  const dateText = textFrom('small', ' ');
  const description = textFrom('.pb-6.break-words');
  const content = JSON.stringify([location.pathname, title, dateText, description]);
  if (detailLink?.nextElementSibling === subscribe && detailContent === content) return;

  detailLink?.remove();
  const dates = parseDateAndDuration(dateText, dateText, 120);
  if (!dates) return;

  // Location isn't exposed in the legacy metadata. Don't send an unrelated room.
  detailContent = content;
  detailLink = document.createElement('a');
  detailLink.id = 'calendar-link-42events';
  detailLink.className = 'btn';
  const query = new URLSearchParams({
    action: 'TEMPLATE', text: title, details: description,
    dates: convertDate(dates.startDate) + '/' + convertDate(dates.endDate)
  });
  detailLink.href = 'https://calendar.google.com/calendar/render?' + query;
  detailLink.target = '_blank';
  detailLink.rel = 'noopener noreferrer';
  detailLink.style.fontSize = '2.5em';
  detailLink.title = 'Add to Google Calendar';
  detailLink.setAttribute('aria-label', detailLink.title);
  detailLink.textContent = '📅';
  subscribe.before(detailLink);
}

// An asynchronous event dialog belongs to the most recent agenda click.
let pendingDialogInterval;
function waitForEventDialog(button, eventObj) {
  clearInterval(pendingDialogInterval);
  if (!eventObj) return;
  const controls = (button.getAttribute('aria-controls') || '').trim().split(/\s+/).filter(Boolean);
  const title = String(eventObj.name ?? '').trim().replace(/\s+/g, ' ');
  if (!title) return;
  const openDialogs = () => Array.from(document.querySelectorAll('div[role="dialog"]')).filter(isEventDialogOpen);
  const alreadyOpen = new Set(openDialogs());
  let checks = 0;
  pendingDialogInterval = setInterval(() => {
    if (skipDetail()) {
      clearInterval(pendingDialogInterval);
      return;
    }
    const dialogs = openDialogs().filter(dialog => {
      if (controls.length ? !controls.includes(dialog.id) : alreadyOpen.has(dialog)) return false;
      const heading = dialog.querySelector('h4');
      const headingTitle = heading?.textContent.trim().replace(/\s+/g, ' ');
      return headingTitle === title && !!dialog.querySelector('.justify-end');
    });
    if (dialogs.length === 1) {
      clearInterval(pendingDialogInterval);
      addCalendarButton(eventObj, dialogs[0]);
    } else if (++checks >= 100) {
      // If the dialog never opens, do not attach stale event data to a
      // later unrelated dialog or keep polling for the lifetime of the tab.
      clearInterval(pendingDialogInterval);
    }
  }, 100);
}

/** Return the number of local calendar days until an event. */
function daysUntilLocalEventDate(eventDate, currentDate = new Date()) {
  const localDayIndex = (date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
  return localDayIndex(eventDate) - localDayIndex(currentDate);
}

/** Return a short label for events that happen today or tomorrow. */
function relativeEventDayLabel(eventDate, currentDate = new Date()) {
  const daysUntil = daysUntilLocalEventDate(eventDate, currentDate);
  if (daysUntil === 0) return 'Today';
  return daysUntil === 1 ? 'D-1' : null;
}

/** Return a countdown for future events after tomorrow. */
function laterEventCountdown(eventDate, currentDate = new Date()) {
  const daysUntil = daysUntilLocalEventDate(eventDate, currentDate);
  return daysUntil > 1 ? `D-${daysUntil}` : null;
}

// React attaches its own key to each rendered node. Other scripts may have
// attached their properties first, and a new React root can use a new key.
function eventFrom(element) {
  if (!element) return;
  for (const key of Object.keys(element)) {
    if (!key.startsWith('__react')) continue;
    const event = element[key]?.child?.dependencies?.firstContext?.memoizedValue?.event;
    if (event) return event;
  }
}

const renderedColumns = new WeakMap();
const awaitingContext = new WeakSet();
function enhanceCard(card) {
  if (!card.isConnected || skipDetail()) return;
  const event = eventFrom(card);
  const column = card.querySelector('div.w-20.pt-2.pb-4.flex-shrink-0');
  if (!event) {
    // Hydration can attach the context without changing the existing HTML.
    // Retry briefly only for likely agenda cards, never for the whole page.
    if (column && !awaitingContext.has(card)) {
      awaitingContext.add(card);
      for (const delay of [100, 500, 2000]) {
        setTimeout(() => {
          if (awaitingContext.has(card)) enhanceCard(card);
        }, delay);
      }
    }
    return;
  }
  awaitingContext.delete(card);

  const statusBadge = card.querySelector(':scope > .absolute.uppercase');
  if (statusBadge?.textContent.trim().toLowerCase() === 'registered') {
    statusBadge.textContent = `✅ ${statusBadge.textContent.trim()}`;
    statusBadge.style.fontWeight = '700';
  }

  const begin = parseEventDate(event.beginAt);
  if (!column || !Number.isFinite(begin.getTime())) return;
  const previous = renderedColumns.get(column);
  // A temporary numeric value in our time label must never make it a day target.
  const day = Array.from(column.children)
    .find(child => child !== previous?.time &&
      (child === previous?.day || /^\d{1,2}$/.test(child.textContent.trim())));
  const countdown = daysUntilLocalEventDate(begin);
  const start = begin.getTime();
  // The same instant can have a different local date and time after travel.
  const offset = begin.getTimezoneOffset();
  const sameStart = previous?.start === start && previous.offset === offset;
  const dayUnchanged = sameStart && previous.countdown === countdown &&
    previous.day === day && (!day || previous.dayIntact());
  const timeUnchanged = sameStart && previous.time.parentElement === column && previous.timeIntact();
  if (dayUnchanged && timeUnchanged) return;

  // React can restore text inside the same column without changing event data.
  // Check that our actual controls survived, but do not reset an intact toggle.
  let dayIntact = day && previous?.dayIntact;
  if (day && !dayUnchanged) {
    const relative = relativeEventDayLabel(begin);
    const number = String(begin.getDate());
    dayIntact = setAlternateLabel(day, relative ?? number, relative ? number : laterEventCountdown(begin));
  }

  const label = previous?.time ?? document.createElement('div');
  let timeIntact = previous?.timeIntact;
  if (!timeUnchanged) {
    const { time, alternate } = eventTimeFormatters();
    label.className = 'font-bold';
    timeIntact = setAlternateLabel(label, time.format(begin), alternate.format(begin));
    if (label.parentElement !== column) column.append(label);
  }
  renderedColumns.set(column, { start, offset, countdown, day, time: label, dayIntact, timeIntact });
}

// Capture before the page opens the dialog, even if a mobile layout wraps the
// button differently or a new card has just replaced an existing card.
document.addEventListener('click', event => {
  if (skipDetail()) return;
  // The mobile sidebar leaves an empty, fixed 80px strip on top of the
  // date column. Only handle a tap on that strip directly over our label.
  // Never redirect a sidebar control, a drag, or a tap through a dialog.
  if (touchDevice && event.target.matches?.('div.fixed.top-0.flex.flex-col.items-center.z-50.w-20') &&
      !document.querySelector('[role="dialog"][data-state="open"]')) {
    const [, beneath] = document.elementsFromPoint(event.clientX, event.clientY);
    if (beneath?.matches('.clear-both .w-20 button.event-alternate-42events')) beneath.click();
    return;
  }
  const button = event.target.closest?.('button[aria-haspopup="dialog"]');
  if (!button) return;
  const card = button.closest('.clear-both');
  const data = eventFrom(button.parentElement?.parentElement) ?? eventFrom(card);
  if (data || card) waitForEventDialog(button, data);
}, { capture: true });

function refreshPage() {
  if (skipDetail()) return;
  document.querySelectorAll('.clear-both').forEach(enhanceCard);
  linkifyVisibleEvents();
  addCalendarButtonForDetailPage();
}

// Limit work to cards affected by a DOM change. No idle polling on other pages.
const observer = new MutationObserver(records => {
  for (const [link, url] of calendarFiles) {
    if (!link.isConnected) {
      URL.revokeObjectURL(url);
      calendarFiles.delete(link);
    }
  }
  if (skipDetail()) return;
  const cards = new Set();
  for (const record of records) {
    const target = record.target instanceof Element ? record.target : record.target.parentElement;
    const card = target?.closest('.clear-both');
    if (card) cards.add(card);
    for (const node of record.addedNodes) {
      if (!(node instanceof Element)) continue;
      if (node.matches('.clear-both')) cards.add(node);
      for (const child of node.querySelectorAll('.clear-both')) cards.add(child);
    }
  }
  cards.forEach(enhanceCard);
  linkifyVisibleEvents();
  addCalendarButtonForDetailPage();
});
observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', refreshPage, { once: true });
} else {
  refreshPage();
}
window.addEventListener('popstate', refreshPage);
window.addEventListener('pageshow', event => {
  const previous = returningToAgenda;
  returningToAgenda = undefined;
  if (!event.persisted) return;
  // Safari's back-forward cache can also restore the open Intra sheet.
  // Dismiss that sheet via its normal Escape handler, never a registration button.
  if (previous && isEventDialogOpen(previous)) {
    previous.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  }
  refreshPage();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshPage();
});
})();
