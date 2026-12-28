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
let temporaryAddress;
function atDialogUrl() {
  const address = temporaryAddress;
  if (address?.url !== location.href) return false;
  // The site can navigate to the very same URL. Keep its router state untouched.
  return address.entry ? address.entry === window.navigation?.currentEntry :
    address.length === history.length && Object.is(address.state, history.state);
}
const isDetailPage = () => detailPath.test(location.pathname) && !atDialogUrl();
const skipDetail = () => leaveDetailsAlone && isDetailPage();
if (skipDetail()) return;

function isVisible(element) {
  if (!element.isConnected || element.closest('[hidden], [aria-hidden="true"], [data-state="closed"]')) return false;
  if (element.checkVisibility) return element.checkVisibility({ checkVisibilityCSS: true });
  for (let node = element; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  return true;
}

/** Link plain web URLs without reparsing HTML or changing existing anchors. */
function linkifyEventText(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      return node.parentElement?.closest('a, button, script, style, textarea, input, select, code, pre, [contenteditable], h4, [hidden], [aria-hidden="true"], [data-state="closed"]')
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

const dialogSelector = 'div[role="dialog"]';
const announcementSelector = '.border-b-2.border-legacy-main p';
const descriptionSelector = '.pb-6.break-words';

// Inspect only changed text containers on busy pages. Opening an agenda dialog
// changes the address bar, but doesn't turn the list into a legacy detail page.
function linkifyVisibleEvents(records) {
  if (skipDetail()) return;
  const detail = isDetailPage();
  const selector = [announcementSelector, dialogSelector, ...(detail ? [descriptionSelector] : [])].join(',');
  const roots = new Set();
  function collect(node) {
    if (node.matches?.(selector) || (detail && node.nextElementSibling?.matches(descriptionSelector))) roots.add(node);
    for (const root of node.querySelectorAll(selector)) roots.add(root);
  }
  if (!records) collect(document);
  else for (const record of records) {
    const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
    if (!target?.isConnected) continue;
    if (record.type === 'attributes') {
      if (!['hidden', 'aria-hidden', 'data-state', 'class', 'style'].includes(record.attributeName)) continue;
      collect(target);
    }
    const owner = target.closest(selector);
    if (owner) roots.add(owner);
    // The location may change inside a nested span above the event description.
    if (detail) {
      for (let node = target; node; node = node.parentElement) {
        if (node.nextElementSibling?.matches(descriptionSelector)) {
          roots.add(node);
          break;
        }
      }
    }
    for (const node of record.addedNodes) {
      if (node instanceof Element) collect(node);
    }
  }
  for (const root of roots) {
    if (!isVisible(root)) continue;
    linkifyEventText(root);
    if (detail && root.matches(descriptionSelector) && root.previousElementSibling) roots.add(root.previousElementSibling);
  }
}

/**
 * Converts a date string to the format YYYYMMDDTHHmmssZ for Google Calendar.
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
  if (typeof value !== 'string') return new Date(NaN);
  // Date also accepts partial dates, numeric strings and overflows like February 31.
  const date = /^(\d{4})-(\d{2})-(\d{2})[T ]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?$/i.exec(value.trim());
  if (!date) return new Date(NaN);
  const [, year, month, day, time, zone = 'Z'] = date;
  if (+month < 1 || +month > 12 || +day < 1 || +day > new Date(Date.UTC(+year, +month, 0)).getUTCDate()) return new Date(NaN);
  return new Date(`${year}-${month}-${day}T${time}${zone.toUpperCase()}`);
}

function eventInterval(event) {
  const start = parseEventDate(event.beginAt);
  const end = parseEventDate(event.endAt);
  // Both export formats discard fractions of a second.
  if (Math.floor(end / 1000) > Math.floor(start / 1000)) return { start, end };
  return null;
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
  event = { ...event, notes: calendarNotes(event.notes, event.url) };
  const bridge = isDemo && location.protocol === 'file:' && window.webkit?.messageHandlers?.previewEvent;
  if (bridge) {
    link.href = '#';
    link.addEventListener('click', e => {
      e.preventDefault();
      bridge.postMessage({ ...event, start: event.start.toISOString(), end: event.end.toISOString() });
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

function calendarDownloadIcon() {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('viewBox', '0 0 40 40');
  icon.style.cssText = 'width:40px;height:40px;pointer-events:none;forced-color-adjust:none';
  function add(tag, attributes) {
    const shape = document.createElementNS(icon.namespaceURI, tag);
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
    icon.append(shape);
    return shape;
  }
  const teal = '#00777a';
  add('path', { d: 'M10 2h15l9 9v23a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4Z',
    fill: '#f2f6f9', stroke: '#aabac7' });
  add('path', { d: 'M25 2v6a3 3 0 0 0 3 3h6Z', fill: '#bdccd6' });
  add('path', { d: 'M19 6.5V17m-5-5 5 5 5-5', fill: 'none', stroke: teal,
    'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  add('rect', { x: 3, y: 20.5, width: 34, height: 15, rx: 3.5, fill: teal });
  const label = add('text', { x: 20, y: 32.5, 'text-anchor': 'middle', fill: 'white' });
  label.style.cssText = 'font:700 13px system-ui;letter-spacing:normal;text-transform:none';
  label.textContent = '.ics';
  return icon;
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

// Only replace a known date field. During a partial render the next sibling
// may be the original controls, a notice, or the description.
function isDialogDateLine(slot) {
  if (!slot || slot.childElementCount || slot.matches('.justify-end, [role], [contenteditable], [tabindex]')) return false;
  if (slot.matches('time, :is(p, div, span):is([data-event-date], .range)')) return true;
  // Intra renders a localized date as plain text in the colored header.
  // Keep the paragraph (and its alignment) without relying on English month names.
  return slot.matches('p.text-center.text-white.text-xs') &&
    /\p{Nd}{4}/u.test(slot.textContent) && /\p{Nd}{1,2}[:.：]\p{Nd}{2}/u.test(slot.textContent);
}

const dialogTimes = new WeakMap();
function clearDialogTime(dialog) {
  const previous = dialogTimes.get(dialog);
  if (!previous) return;
  dialogTimes.delete(dialog);
  const { owned, slot, line, prefix, range } = previous;
  if (previous.intact()) line.replaceChildren(...previous.original);
  else {
    // The host may have added controls alongside the formatted range.
    if (prefix.parentNode === line) prefix.remove();
    if (range.parentNode === line) range.remove();
  }
  if (owned) {
    if (!line.hasChildNodes()) line.remove();
    if (!slot.hasChildNodes()) slot.remove();
    else slot.classList.remove('event-time-42events');
  }
}

function updateDialogTime(eventObj, dialog = document.querySelector(dialogSelector), interval = eventInterval(eventObj)) {
  const heading = dialog?.querySelector('h4');
  if (!heading || !interval) return;
  const { start, end } = interval;

  const stamp = [start.getTime(), end.getTime(), start.getTimezoneOffset(), end.getTimezoneOffset()].join('/');
  const previous = dialogTimes.get(dialog);
  // React can insert the actual date after our temporary line.
  if (previous?.stamp === stamp && previous.slot === heading.nextElementSibling && previous.intact() &&
      !(previous.owned && isDialogDateLine(previous.slot.nextElementSibling))) return;
  clearDialogTime(dialog);

  let slot = heading.nextElementSibling;
  const owned = !isDialogDateLine(slot);
  let line = slot;
  if (owned) {
    // Isolate our paragraph from the page's adjacent paragraph selectors.
    slot = document.createElement('div');
    slot.className = 'event-time-42events';
    line = document.createElement('p');
    line.style.cssText = 'margin:0;text-align:center';
    if (heading.classList.contains('text-white')) line.className = 'text-white text-xs';
    slot.append(line);
    heading.after(slot);
  }
  const original = [...line.childNodes];
  const { time, alternate } = eventTimeFormatters();
  const date = new Intl.DateTimeFormat(undefined, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
  });
  const endDate = daysUntilLocalEventDate(end, start) === 0 ? '' : `${date.format(end)} `;
  const formatRange = formatter => `${formatter.format(start)}–${endDate}${formatter.format(end)}`;
  const range = document.createElement('strong');
  range.style.cssText = 'font-weight:700;font-size:16px;font-variant-numeric:tabular-nums';
  const intact = setAlternateLabel(range, formatRange(time), formatRange(alternate));
  const prefix = document.createTextNode(`${date.format(start)} · `);
  line.replaceChildren(prefix, range);
  dialogTimes.set(dialog, {
    stamp, slot, line, original, owned, prefix, range,
    intact: () => slot.contains(line) && line.childNodes.length === 2 &&
      line.firstChild === prefix && line.lastChild === range && intact()
  });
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

let returningToAgenda;
function syncDialogUrl(dialog, permalink) {
  const originalUrl = atDialogUrl() ? temporaryAddress.originalUrl : location.href;
  const url = new URL(new URL(permalink).pathname, location.origin).href;
  if (replaceHistoryUrl(history.state, url)) {
    temporaryAddress = {
      dialog, url, originalUrl, entry: window.navigation?.currentEntry,
      length: history.length, state: history.state
    };
  }
}

function restoreDialogUrl(dialog) {
  const address = temporaryAddress;
  if (!address || address.dialog !== dialog) return;
  address.dialog = null;
  clearTimeout(address.timer);
  // Suspend restoration while away. Back may return to this list entry.
  const delays = [100, 500, 2000];
  function restore(attempt) {
    if (temporaryAddress !== address || !atDialogUrl()) return;
    if (replaceHistoryUrl(history.state, address.originalUrl)) {
      temporaryAddress = undefined;
    } else if (attempt < delays.length) {
      address.timer = setTimeout(() => restore(attempt + 1), delays[attempt]);
    }
  }
  restore(0);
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
  if (calendar) {
    item(calendar, 'Add to Calendar', 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM3 10h18M8 3v4m8-4v4M12 13v5m-2.5-2.5h5');
    copy.style.borderTop = '1px solid #94a3b844';
  }
  item(copy, 'Copy link', 'M10 14l4-4M7 10l-2 2a5 5 0 0 0 7 7l2-2M10 7l2-2a5 5 0 0 1 7 7l-2 2');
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
  return { toggle, close };
}

function eventPath(event) {
  const id = event?.id;
  if (typeof id === 'number') {
    if (!Number.isSafeInteger(id) || id < 1) return;
  } else if (typeof id !== 'string' || !/^\w[\w-]*$/.test(id) || /^(undefined|null|0+)$/i.test(id)) return;
  return `${event.kind === 'exam' ? 'exams' : 'events'}/${id}`;
}

const normalized = text => String(text ?? '').trim().replace(/\s+/g, ' ');
const activeDialogs = new Map();
const eventFields = ['id', 'kind', 'name', 'beginAt', 'endAt', 'location', 'description'];
const sameEvent = (a, b) => eventFields.every(field => a[field] === b[field]);
const snapshotEvent = event => Object.fromEntries(eventFields.map(field => [field, event[field]]));

function clearDialogControls(dialog, session) {
  clearDialogTime(dialog);
  session.removeActions?.();
  const title = session.titleLink;
  if (title?.parentNode) title.replaceWith(...title.childNodes);
}

function releaseDialog(dialog) {
  const session = activeDialogs.get(dialog);
  if (!session) return;
  activeDialogs.delete(dialog);
  restoreDialogUrl(dialog);
  clearDialogControls(dialog, session);
}

function addCalendarButton(eventObj, dialog = document.querySelector(dialogSelector), request) {
  if (!dialog) return;
  releaseDialog(dialog);
  const path = eventPath(eventObj);
  if (!path) return;
  const permalink = isDemo ? `https://example.org/#${path}` : `https://profile.intra.42.fr/${path}`;
  const session = {
    event: snapshotEvent(eventObj), path, permalink, request,
    title: normalized(dialog.querySelector('h4')?.textContent)
  };
  activeDialogs.set(dialog, session);
  if (!isDemo) syncDialogUrl(dialog, permalink);
  renderDialog(dialog, session);
}

function renderDialog(dialog, session) {
  const { event: eventObj, permalink } = session;
  const interval = eventInterval(eventObj);
  updateDialogTime(eventObj, dialog, interval);
  const heading = dialog.querySelector('h4');
  if (heading && !heading.querySelector('a, button')) {
    const titleLink = document.createElement('a');
    titleLink.className = 'event-permalink-42events';
    titleLink.style.cssText = 'color:inherit;text-decoration:none;cursor:pointer';
    if (touchDevice && !isDemo) {
      titleLink.addEventListener('click', event => {
        // A normal tap should leave the agenda URL as Safari's Back entry.
        // Leave long-press and modified clicks to the browser.
        if (event.defaultPrevented || event.button !== 0 || event.metaKey ||
            event.ctrlKey || event.shiftKey || event.altKey) return;
        restoreDialogUrl(dialog);
        returningToAgenda = dialog;
      });
    }
    titleLink.href = permalink;
    titleLink.target = touchDevice ? '_self' : '_blank';
    titleLink.rel = 'noopener noreferrer';
    titleLink.append(...heading.childNodes);
    heading.append(titleLink);
    session.titleLink = titleLink;
  }
  const footer = dialog.querySelector('.justify-end');
  if (footer && session.actions?.parentElement === footer &&
      Object.values(session.controls).every(control => !control || session.actions.contains(control))) return;
  session.removeActions?.();
  if (!footer) return;
  footer.querySelector('.event-actions-42events')?.remove();
  const actions = document.createElement('span');
  session.actions = actions;
  actions.className = 'event-actions-42events';
  actions.style.cssText = 'display:inline-flex;align-items:center;gap:8px';
  const { start, end } = interval ?? {};
  let localLink;
  if (interval) {
    localLink = document.createElement('a');
    localCalendarLink(localLink, {
      title: eventObj.name, location: eventObj.location ?? '', url: permalink,
      notes: String(eventObj.description ?? '').trim(), start, end
    }, eventObj.id);
  }
  const copyButton = document.createElement('button');
  copyButton.type = 'button';
  copyButton.className = 'text-4xl';
  copyButton.style.cssText = 'cursor:pointer;display:inline-flex;align-items:center;justify-content:center;width:1.2em;height:1.2em';
  copyButton.textContent = '🔗';
  copyButton.title = 'Copy permalink';
  copyButton.setAttribute('aria-label', 'Copy permalink');
  let picker, closePicker, calendarLink;
  if (touchDevice) {
    ({ toggle: picker, close: closePicker } = makeActionPicker(actions, dialog, copyButton, localLink));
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
  } else if (localLink) {
    const description = Array.from(String(eventObj.description ?? '').trim().replaceAll('\r', ''))
      .slice(0, 200).join('') + '...\n\nSee Detail: ' + permalink;
    const queryParams = new URLSearchParams({
      action: 'TEMPLATE', dates: convertDate(start) + '/' + convertDate(end),
      details: description, location: eventObj.location ?? '', text: eventObj.name
    });
    calendarLink = document.createElement('a');
    calendarLink.href = 'https://calendar.google.com/calendar/render?' + queryParams;
    calendarLink.target = '_blank';
    calendarLink.rel = 'noopener noreferrer';
    calendarLink.setAttribute('aria-label', 'Add to Google Calendar');
    calendarLink.className = 'text-4xl';
    calendarLink.title = 'Add to Google Calendar';
    calendarLink.textContent = '📅';
    localLink.style.cssText = 'display:inline-flex;flex:none;align-items:flex-start;justify-content:center;' +
      'width:44px;height:44px;border-radius:6px;text-decoration:none;cursor:pointer';
    localLink.append(calendarDownloadIcon());
    actions.append(copyButton, calendarLink, localLink);
  } else actions.append(copyButton);
  let feedbackTimer;
  session.controls = { picker, copyButton, calendarLink, localLink };
  session.removeActions = () => {
    clearTimeout(feedbackTimer);
    closePicker?.();
    actions.remove();
    session.actions = session.controls = session.removeActions = undefined;
  };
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

/** Legacy metadata uses Berlin wall time, e.g. "August 20, 2025 at 5:00 PM". */
function parseDateAndDuration(dateText, durationText = dateText, defaultDurationMinutes = 60) {
  const datePattern = /\b([a-z]+)\s+(\d{1,2}),\s*(\d{4})\s+at\s+(\d{1,2}):(\d{2})(?:\s*([ap])\.?m\.?)?(?=\s*(?:$|for\b|duration\b))/gim;
  const dates = [...dateText.matchAll(datePattern)];
  if (dates.length !== 1) return null;
  const [, monthName, day, year, hours, minutes, period] = dates[0];
  const months = ['january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december'];
  const month = months.indexOf(monthName.toLowerCase());
  let hour = Number(hours);
  if (month < 0 || (period && (hour < 1 || hour > 12))) return null;
  if (period) hour = hour % 12 + (period.toLowerCase() === 'p' ? 12 : 0);

  // Sample both sides of any DST change. An impossible wall time has no
  // matching instant, and a repeated hour has two. Never guess either one.
  const berlin = new Intl.DateTimeFormat('en-US-u-nu-latn', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', hourCycle: 'h23'
  });
  const partsAt = timestamp => Object.fromEntries(berlin.formatToParts(timestamp)
    .filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
  const wall = Date.UTC(year, month, day, hour, minutes);
  const starts = new Set();
  for (const probe of [wall - 86400000, wall + 86400000]) {
    const p = partsAt(probe);
    const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - probe;
    const actual = partsAt(wall - offset);
    if (actual.year === Number(year) && actual.month === month + 1 && actual.day === Number(day) &&
        actual.hour === hour && actual.minute === Number(minutes)) starts.add(wall - offset);
  }
  if (starts.size !== 1) return null;
  const [start] = starts;

  // Adjacent <small> elements may split "for", "1 hour" and "and 30 minutes".
  // Only join duration fragments. A room or seat count can start with a number.
  const metadata = durationText === dateText ? dateText.replace(dates[0][0], '\n') : durationText;
  const fields = metadata.split('\n').map(field => field.trim()).filter(Boolean);
  const markers = fields.filter(field => /^(?:for|duration)\b/i.test(field));
  if (markers.length > 1) return null;
  let durationMinutes = defaultDurationMinutes;
  if (markers.length && !/^duration unavailable$/i.test(markers[0])) {
    let text = markers[0].replace(/^(?:for\b|duration\b\s*:?)\s*/i, '');
    for (const field of fields.slice(fields.indexOf(markers[0]) + 1)) {
      if (!/^(?:,|and\b|about\b|\d+$|(?:\d+\s+)?(?:year|month|week|day|hour|minute|second)s?\b)/i.test(field)) break;
      text += ' ' + field;
    }
    text = text.trim().replace(/^about\s+/i, '').replace(/\.$/, '');
    const units = { day: 1440, hour: 60, minute: 1 };
    durationMinutes = 0;
    let previousUnit = Infinity;
    for (const part of text.split(/(?:\s*,\s*|\s+)(?:and\s+)?(?=\d)/i)) {
      const match = part.match(/^(\d+)\s+(day|hour|minute)s?$/i);
      if (!match) return null;
      const unit = units[match[2].toLowerCase()];
      if (unit >= previousUnit) return null;
      durationMinutes += Number(match[1]) * unit;
      previousUnit = unit;
    }
  }
  const startDate = new Date(start);
  const endDate = new Date(start + durationMinutes * 60000);
  return endDate > startDate ? { startDate, endDate } : null;
}

function detailText(element) {
  let text = '';
  for (const child of element.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) text += child.data;
    else if (child instanceof Element && isVisible(child)) text += child.matches('br') ? '\n' : detailText(child);
  }
  return text;
}

// Scope the metadata by its heading and date. The subscription action may
// live in a separate section or disappear entirely after joining.
function readDetailEvent() {
  const visible = selector => Array.from(document.querySelectorAll(selector))
    .filter(node => !node.closest('[role="dialog"], aside, nav') &&
      !node.parentElement.closest(descriptionSelector) && isVisible(node));
  const panel = node => node.closest('article, section, main, body, [data-event-id], [data-exam-id]');
  const fields = visible('small');
  const panels = new Set(fields.map(panel));
  const candidates = visible('h4').filter(heading => panels.has(panel(heading)));
  if (candidates.length !== 1) return null;
  const [heading] = candidates;
  const source = heading.closest('[data-event-id], [data-exam-id]');
  if (source) {
    const [path] = detailPath.exec(location.pathname);
    const { examId, eventId } = source.dataset;
    if ((examId != null && path !== '/exams/' + examId) ||
        (eventId != null && path.split('/').pop() !== eventId)) return null;
  }
  const scope = panel(heading);
  const metadata = fields.filter(field => panel(field) === scope);
  const descriptions = visible(descriptionSelector);
  if (descriptions.length > 1 || (descriptions.length && !scope.contains(descriptions[0]))) return null;
  const controls = visible('a[href*="/events_users"], a[href*="/exams_users"]')
    .filter(link => /\/(?:events|exams)_users(?:\/|$)/.test(link.pathname));
  if (controls.length > 1) return null;
  // During a transition, a sibling panel's heading may already be hidden
  // while its date or description remains visible.
  for (const field of [...metadata, ...descriptions, ...controls]) {
    for (let parent = field.parentElement; !parent.contains(heading); parent = parent.parentElement) {
      if (parent.querySelector('h4')) return null;
    }
  }
  return {
    anchor: controls[0] ?? heading,
    title: detailText(heading).trim() || 'Event',
    dateText: metadata.map(field => detailText(field).trim()).join('\n'),
    description: descriptions.length ? detailText(descriptions[0]).trim() : ''
  };
}

// Legacy detail pages may reuse the same elements across SPA navigations.
let detailLink;
let detailContent;
function addCalendarButtonForDetailPage() {
  if (leaveDetailsAlone) return;
  const event = isDetailPage() && readDetailEvent();
  if (!event) {
    detailLink?.remove();
    detailLink = detailContent = undefined;
    return;
  }

  const { anchor, title, dateText, description } = event;
  const content = JSON.stringify([location.pathname, title, dateText, description]);
  if (detailLink?.nextElementSibling === anchor && detailContent === content) return;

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
  anchor.before(detailLink);
}

// Return undefined when the page provides no independent identity. Never use
// a link injected by this extension as evidence that the binding is correct.
function dialogIdentity(dialog, event) {
  const id = dialog.dataset.examId ?? dialog.dataset.eventId;
  if (dialog.dataset.examId != null && event.kind !== 'exam') return false;
  if (id != null && id !== String(event.id)) return false;
  const link = dialog.querySelector('h4 a[href]:not(.event-permalink-42events)');
  if (link && /^\/(events|exams)\/[^/]+\/?$/.test(link.pathname)) {
    return link.pathname.replace(/\/$/, '') === '/' + eventPath(event);
  }
  if (id != null) return true;
}

function buttonEvent(button) {
  const card = button.closest('.clear-both');
  const owner = button.parentElement?.parentElement;
  const local = !card || card.contains(owner) ? eventFrom(owner) : undefined;
  const outer = owner === card ? local : eventFrom(card);
  if (local && outer && !sameEvent(local, outer)) return;
  return local ?? outer;
}

// React can replace the opener without replacing its card. A still-mounted
// card whose context is gone must not fall back to the data from the click.
function currentEvent(request, fallback) {
  if (request?.button.isConnected) return buttonEvent(request.button);
  if (request?.card?.isConnected) return eventFrom(request.card);
  return fallback;
}

// When two same-title requests overlap, the first response can arrive after
// the second click, even after the second dialog has already been rendered.
function matchesRequest(dialog, event, request) {
  const match = dialogIdentity(dialog, event);
  if (!request) return match !== false;
  const { title, controls, earlier } = request;
  if (controls.length && !controls.includes(dialog.id)) return false;
  if (match !== undefined) return match;
  const competing = earlier.filter(other => other.title === title && other.path !== request.path &&
    (!controls.length || !other.controls.length || other.controls.includes(dialog.id)));
  if (!competing.length) return true;

  const room = normalized(event.location);
  if (!room || competing.some(other => !other.room || other.room === room)) return false;
  const fields = Array.from(dialog.querySelectorAll('.location, [data-location], p'))
    .filter(isVisible).map(node => normalized(node.textContent));
  return fields.includes(room) && !competing.some(other => fields.includes(other.room));
}

let pendingDialog;
function waitForEventDialog(button, event) {
  const previous = pendingDialog;
  clearInterval(previous?.timer);
  pendingDialog = undefined;
  const title = normalized(event?.name);
  if (!title) return;
  const controls = (button.getAttribute('aria-controls') || '').trim().split(/\s+/).filter(Boolean);
  const openDialogs = () => Array.from(document.querySelectorAll(dialogSelector)).filter(isVisible);
  const alreadyOpen = new Set(openDialogs());
  const earlier = previous ? [...previous.earlier, previous].map(({ title, path, controls, room }) =>
    ({ title, path, controls, room })) : [];
  const request = {
    button, card: button.closest('.clear-both'), title, controls, earlier,
    path: eventPath(event), room: normalized(event.location)
  };
  pendingDialog = request;
  let checks = 0;
  function stop() {
    clearInterval(request.timer);
    pendingDialog = undefined;
  }
  request.timer = setInterval(() => {
    if (skipDetail()) return stop();
    const current = currentEvent(request, event);
    if (!current || eventPath(current) !== request.path || normalized(current.name) !== title) return stop();
    const dialogs = openDialogs().filter(dialog =>
      (controls.length || !alreadyOpen.has(dialog)) &&
      normalized(dialog.querySelector('h4')?.textContent) === title &&
      dialog.querySelector('.justify-end') && matchesRequest(dialog, current, request));
    if (dialogs.length === 1) {
      stop();
      addCalendarButton(current, dialogs[0], request);
    } else if (++checks >= 100) stop();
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

// A host node can keep its original React fiber while successive commits
// alternate between two trees. Follow the committed root, accounting for
// subtrees that both parents share after a render bailout.
function committedFiber(fiber) {
  if (!fiber?.alternate) return fiber;
  let node = fiber;
  while (node.return) {
    const parent = node.return;
    if (parent.child && parent.child === parent.alternate?.child) {
      for (let child = parent.child; child; child = child.sibling) {
        if (child === node) return fiber;
        if (child === node.alternate) return fiber.alternate;
      }
      return;
    }
    node = parent;
  }
  const current = node.stateNode?.current;
  if (current === node) return fiber;
  if (current && current === node.alternate) return fiber.alternate;
}

function eventFrom(element) {
  if (!element) return;
  let result;
  for (const key of Object.keys(element)) {
    if (!key.startsWith('__react')) continue;
    const fiber = committedFiber(element[key]);
    const event = fiber?.child?.dependencies?.firstContext?.memoizedValue?.event;
    if (!event) continue;
    if (result && !sameEvent(result, event)) return;
    result = event;
  }
  return result;
}

const renderedColumns = new WeakMap();
const awaitingContext = new WeakSet();
const knownDays = new WeakSet();
const localDateLabels = new WeakMap();
let midnightTimer;

function cancelMidnight() {
  clearTimeout(midnightTimer);
  midnightTimer = undefined;
}

function scheduleMidnight() {
  if (midnightTimer !== undefined || document.hidden) return;
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  midnightTimer = setTimeout(refreshPage, next - now);
}

function clearColumn(column, event) {
  const previous = renderedColumns.get(column);
  if (!previous) return;
  renderedColumns.delete(column);
  previous.time.remove();
  const reused = event && eventPath(event) !== previous.path;
  if (previous.day && previous.dayIntact()) {
    previous.day.textContent = reused ? '' : previous.originalDay;
  }
  for (const label of column.children) {
    const saved = localDateLabels.get(label);
    if (!saved) continue;
    localDateLabels.delete(label);
    if (plainDateLabel(label) && label.textContent === saved.text) {
      label.textContent = reused ? '' : saved.original;
    }
  }
}

function plainDateLabel(label) {
  return label && !label.childElementCount &&
    !label.matches('button, a, input, select, textarea, [role], [tabindex], [contenteditable]');
}

// Only touch identifiable, plain date fields. The bundled demo updates its
// own localized metadata, including rows not currently mounted in the list.
function updateDateParts(column, begin) {
  if (isDemo) return;
  for (const [field, format] of [['weekday', 'short'], ['month', 'long']]) {
    const label = column.querySelector(':scope > .' + field);
    if (!plainDateLabel(label)) continue;
    const text = begin.toLocaleDateString(undefined, { [field]: format });
    const saved = localDateLabels.get(label);
    const original = saved?.text === label.textContent ? saved.original : label.textContent;
    localDateLabels.set(label, { original, text });
    if (label.textContent !== text) label.textContent = text;
  }
}

function enhanceCard(card) {
  if (!card.isConnected || skipDetail()) return;
  const event = eventFrom(card);
  const column = card.querySelector('div.w-20.pt-2.pb-4.flex-shrink-0');
  if (!event) {
    clearColumn(column);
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
  if (statusBadge && !statusBadge.childElementCount && statusBadge.textContent.trim().toLowerCase() === 'registered') {
    statusBadge.textContent = `✅ ${statusBadge.textContent.trim()}`;
    statusBadge.style.fontWeight = '700';
  }

  const begin = parseEventDate(event.beginAt);
  if (!column || !Number.isFinite(begin.getTime())) return clearColumn(column, event);
  scheduleMidnight();
  const previous = renderedColumns.get(column);
  updateDateParts(column, begin);
  // A temporary numeric value in our time label must never make it a day target.
  const day = Array.from(column.children).find(child => {
    if (child === previous?.time || child.matches('.weekday, .month')) return false;
    if (child === previous?.day && previous.dayIntact()) return true;
    if (!plainDateLabel(child)) return false;
    const text = child.textContent.trim();
    return /^\d{1,2}$/.test(text) || (!text && knownDays.has(child));
  });
  const countdown = daysUntilLocalEventDate(begin);
  const start = begin.getTime();
  // The same instant can have a different local date and time after travel.
  const offset = begin.getTimezoneOffset();
  const path = eventPath(event);
  const sameStart = previous?.start === start && previous.offset === offset && previous.path === path;
  const dayUnchanged = sameStart && previous.countdown === countdown &&
    previous.day === day && (!day || previous.dayIntact());
  const timeUnchanged = sameStart && previous.time.parentElement === column && previous.timeIntact();
  if (dayUnchanged && timeUnchanged) return;

  // React can restore text inside the same column without changing event data.
  // Check that our actual controls survived, but do not reset an intact toggle.
  let dayIntact = day && previous?.dayIntact;
  const originalDay = day && day === previous?.day && previous.dayIntact() ? previous.originalDay : day?.textContent;
  if (day && !dayUnchanged) {
    knownDays.add(day);
    const relative = relativeEventDayLabel(begin);
    const number = String(begin.getDate());
    dayIntact = setAlternateLabel(day, relative ?? number, relative ? number : laterEventCountdown(begin));
  }

  const label = previous?.time ?? document.createElement('div');
  let timeIntact = previous?.timeIntact;
  if (!timeUnchanged) {
    const { time, alternate } = eventTimeFormatters();
    label.className = 'font-bold';
    if (label.parentElement !== column) column.append(label);
    timeIntact = setAlternateLabel(label, time.format(begin), alternate.format(begin));
  }
  renderedColumns.set(column, { path, start, offset, countdown, day, originalDay, time: label, dayIntact, timeIntact });
}

// Capture before the page opens the dialog, even if a mobile layout wraps the
// button differently or a new card has just replaced an existing card.
document.addEventListener('click', event => {
  if (skipDetail()) return;
  // React can reschedule a mounted event without changing any DOM text.
  // Recheck the binding before activating the link, including keyboard clicks.
  const control = event.target.closest?.('.event-permalink-42events, .event-actions-42events :is(a, button)');
  if (control) {
    const dialog = control.closest(dialogSelector);
    const session = activeDialogs.get(dialog);
    if (!session) return;
    const key = Object.keys(session.controls ?? {}).find(name => session.controls[name] === control);
    refreshDialog(dialog, session);
    if (!control.isConnected) {
      event.preventDefault();
      event.stopPropagation();
      // Only a reschedule of the same event can leave a replacement control.
      session.controls?.[key]?.click();
    }
    return;
  }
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
  // A context-only change need not produce a DOM mutation.
  if (card) enhanceCard(card);
  const data = buttonEvent(button);
  if (data || card) waitForEventDialog(button, data);
}, { capture: true });

function refreshDialogs(records) {
  for (const [dialog, session] of activeDialogs) {
    if (!isVisible(dialog)) {
      releaseDialog(dialog);
      continue;
    }
    if (skipDetail()) continue;
    const card = session.request?.card;
    if (records && !records.some(change => dialog.contains(change.target) || card?.contains(change.target))) continue;
    refreshDialog(dialog, session);
  }
}

function refreshDialog(dialog, session) {
  const current = currentEvent(session.request, session.event);
  if (eventPath(current) !== session.path || normalized(current.name) !== normalized(session.event.name) ||
      !matchesRequest(dialog, current, session.request)) return releaseDialog(dialog);
  const heading = dialog.querySelector('h4');
  // A loading state can temporarily remove the heading while keeping the ID.
  if (!heading && dialogIdentity(dialog, current)) return clearDialogControls(dialog, session);
  if (!heading || normalized(heading.textContent) !== session.title) return releaseDialog(dialog);
  if (!sameEvent(current, session.event)) {
    if (session.request?.card) enhanceCard(session.request.card);
    session.removeActions?.();
    clearDialogTime(dialog);
    session.event = snapshotEvent(current);
  }
  renderDialog(dialog, session);
}

function refreshPage() {
  cancelMidnight();
  refreshDialogs();
  if (skipDetail()) return;
  if (isDemo) document.dispatchEvent(new Event('42events-demo-refresh'));
  document.querySelectorAll('.clear-both').forEach(enhanceCard);
  linkifyVisibleEvents();
  addCalendarButtonForDetailPage();
}

// Limit work to cards affected by a DOM change. No idle polling on other pages.
const observer = new MutationObserver(records => {
  refreshDialogs(records);
  for (const [link, url] of calendarFiles) {
    if (!link.isConnected) {
      URL.revokeObjectURL(url);
      calendarFiles.delete(link);
    }
  }
  if (skipDetail()) return cancelMidnight();
  const cards = new Set();
  let removedCards = false;
  for (const record of records) {
    const target = record.target instanceof Element ? record.target : record.target.parentElement;
    const card = target?.closest('.clear-both');
    if (card) cards.add(card);
    if (midnightTimer !== undefined && !removedCards && !card) {
      for (const node of record.removedNodes) {
        if (node instanceof Element && (node.matches('.clear-both') || node.querySelector('.clear-both'))) {
          removedCards = true;
          break;
        }
      }
    }
    for (const node of record.addedNodes) {
      if (!(node instanceof Element)) continue;
      if (node.matches('.clear-both')) cards.add(node);
      for (const child of node.querySelectorAll('.clear-both')) cards.add(child);
    }
  }
  cards.forEach(enhanceCard);
  if (removedCards && !document.querySelector('.clear-both')) cancelMidnight();
  linkifyVisibleEvents(records);
  if (detailLink || isDetailPage()) addCalendarButtonForDetailPage();
});
observer.observe(document.documentElement, {
  childList: true, subtree: true, characterData: true, attributes: true,
  attributeFilter: ['hidden', 'aria-hidden', 'data-state', 'class', 'style', 'id', 'href', 'data-event-id', 'data-exam-id']
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', refreshPage, { once: true });
} else {
  refreshPage();
}
function refreshAfterNavigation(event) {
  const address = temporaryAddress;
  if (event.isTrusted && address?.url === location.href && !address.entry) {
    // Older engines can deserialize a fresh copy of the router state on Back.
    address.length = history.length;
    try {
      if (JSON.stringify(address.state) === JSON.stringify(history.state)) address.state = history.state;
    } catch { /* Leave unfamiliar state alone. */ }
  }
  if (address?.dialog === null) restoreDialogUrl(null);
  refreshPage();
}
window.addEventListener('popstate', refreshAfterNavigation);
window.addEventListener('pageshow', event => {
  const previous = returningToAgenda;
  returningToAgenda = undefined;
  if (!event.persisted) return;
  // Safari's back-forward cache can also restore the open Intra sheet.
  // Dismiss that sheet via its normal Escape handler, never a registration button.
  if (previous && isVisible(previous)) {
    previous.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  }
  refreshAfterNavigation(event);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) cancelMidnight();
  else refreshPage();
});
})();
