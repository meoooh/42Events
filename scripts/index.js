/**
 * Waits for an element to appear in the DOM, then runs a callback.
 * @param {string} selector - CSS selector for the element.
 * @param {Function} callback - Function to call when the element appears.
 */
function waitForElement(selector, callback) {
  const interval = setInterval(() => {
    const appElement = document.getElementsByClassName("App")[0];
    if (document.querySelector(selector) && appElement && Object.keys(appElement)[0]) {
      clearInterval(interval);
      callback();
    }
  }, 100);
}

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
  // Profile announcements contain plain text URLs, including on the home page.
  document.querySelectorAll('.border-b-2.border-legacy-main p').forEach(linkifyEventText);
  document.querySelectorAll('div[role="dialog"]').forEach(linkifyEventText);
  if (!/\/(?:events|exams)\/[^/]+/.test(window.location.pathname)) return;
  document.querySelectorAll('.pb-6.break-words').forEach(description => {
    linkifyEventText(description);
    // The event metadata (including location) appears immediately above the body.
    if (description.previousElementSibling) linkifyEventText(description.previousElementSibling);
  });
}

const eventLinkObserver = new MutationObserver(linkifyVisibleEvents);
eventLinkObserver.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
linkifyVisibleEvents();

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

/** Keep the browser's clock format visible and use the other one on hover. */
function eventTimeFormatters() {
  const options = { hour: '2-digit', minute: '2-digit' };
  const time = new Intl.DateTimeFormat(undefined, options);
  const { hour12, timeZone } = time.resolvedOptions();
  const alternate = new Intl.DateTimeFormat(undefined, {
    ...options, timeZone, hourCycle: hour12 ? 'h23' : 'h12'
  });
  return { time, alternate };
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
  range.textContent = formatRange(time);
  range.title = formatRange(alternate);
  dateLine.replaceChildren(document.createTextNode(`${date.format(start)} · `), range);
}

/** Use the same visibility rule when opening and closing an event dialog. */
function isEventDialogOpen(dialog) {
  return dialog.isConnected && dialog.getAttribute('data-state') !== 'closed' &&
    !dialog.closest('[hidden], [aria-hidden="true"]') &&
    dialog.checkVisibility?.({ checkVisibilityCSS: true }) !== false;
}

/** Show the dialog's permalink without navigating away from the list. */
const dialogUrlSessions = new WeakMap();
function syncDialogUrl(dialog, permalink) {
  if (dialogUrlSessions.has(dialog)) return;
  const originalUrl = window.location.href;
  const originalState = window.history.state;
  // History URLs must stay on the current origin, including profile-v3.
  const dialogUrl = new URL(new URL(permalink).pathname, window.location.origin).href;
  window.history.replaceState(originalState, '', dialogUrl);
  currentUrl = dialogUrl;

  const observer = new MutationObserver(() => {
    if (isEventDialogOpen(dialog)) return;
    observer.disconnect();
    dialogUrlSessions.delete(dialog);
    // Do not undo a real navigation that happened while the dialog was open.
    if (window.location.href === dialogUrl) {
      window.history.replaceState(originalState, '', originalUrl);
      currentUrl = originalUrl;
    }
  });
  dialogUrlSessions.set(dialog, observer);
  observer.observe(document.body, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['data-state', 'hidden', 'aria-hidden', 'class', 'style']
  });
}

/**
 * Adds a Google Calendar button to the event dialog.
 * @param {Object} eventObj - Event data.
 */
function addCalendarButton(eventObj, dialog = document.querySelector('div[role="dialog"]')) {
  updateDialogTime(eventObj, dialog);
  if (!dialog) return;
  const permalink = `https://profile.intra.42.fr/${eventObj.kind === 'exam' ? 'exams' : 'events'}/${encodeURIComponent(eventObj.id)}`;
  syncDialogUrl(dialog, permalink);
  const heading = dialog.querySelector('h4');
  if (heading) {
    let titleLink = heading.querySelector('.event-permalink-42events');
    if (!titleLink) {
      titleLink = document.createElement('a');
      titleLink.className = 'event-permalink-42events';
      titleLink.style.cssText = 'color:inherit;text-decoration:none;cursor:pointer';
      titleLink.append(...heading.childNodes);
      heading.append(titleLink);
    }
    titleLink.href = permalink;
    titleLink.target = '_blank';
    titleLink.rel = 'noopener noreferrer';
  }
  const description =
    Array.from(String(eventObj.description ?? '').trim().replaceAll('\r', ''))
      .slice(0, 200).join('') + '...\n\nSee Detail: ' +
    permalink;

  const queryParams = new URLSearchParams({
    action: "TEMPLATE",
    dates: `${convertDate(eventObj.beginAt)}/${convertDate(eventObj.endAt)}`,
    details: description,
    location: eventObj.location,
    text: eventObj.name
  }).toString();

  const footer = dialog.querySelector('.justify-end');
  if (!footer) return;
  footer.querySelector('.event-actions-42events')?.remove();
  const actions = document.createElement('span');
  actions.className = 'event-actions-42events';
  actions.style.cssText = 'display:inline-flex;align-items:center;gap:8px';
  const calendarLink = document.createElement('a');
  calendarLink.className = 'text-4xl';
  calendarLink.href = `https://calendar.google.com/calendar/render?${queryParams}`;
  calendarLink.target = '_blank';
  calendarLink.rel = 'noopener noreferrer';
  calendarLink.textContent = '📅';
  calendarLink.setAttribute('aria-label', 'Add to Google Calendar');
  const copyButton = document.createElement('button');
  copyButton.type = 'button';
  copyButton.className = 'text-4xl';
  copyButton.style.cssText = 'cursor:pointer;display:inline-flex;align-items:center;justify-content:center;width:1.2em;height:1.2em';
  copyButton.textContent = '🔗';
  copyButton.title = 'Copy permalink';
  copyButton.setAttribute('aria-label', 'Copy permalink');
  let feedbackTimer;
  copyButton.addEventListener('click', async () => {
    clearTimeout(feedbackTimer);
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      copyButton.animate(
        [{ transform: 'scale(1)' }, { transform: 'scale(0.85)' }, { transform: 'scale(1)' }],
        { duration: 180, easing: 'ease-out' }
      );
    }
    try {
      await navigator.clipboard.writeText(permalink);
      copyButton.textContent = '✅';
      copyButton.title = 'Permalink copied';
      copyButton.setAttribute('aria-label', 'Permalink copied');
    } catch (error) {
      copyButton.textContent = '🔗';
      copyButton.title = 'Could not copy permalink. Please try again.';
      copyButton.setAttribute('aria-label', copyButton.title);
    }
    feedbackTimer = setTimeout(() => {
      copyButton.textContent = '🔗';
      copyButton.title = 'Copy permalink';
      copyButton.setAttribute('aria-label', 'Copy permalink');
    }, 500);
  });
  actions.append(copyButton, calendarLink);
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

/**
 * Adds Google Calendar button for exams/events pages
 */
function addCalendarButtonForDetailPage() {
  // Only run on exams/events pages
  if (!window.location.href.includes('/exams/') && !window.location.href.includes('/events/')) {
    return;
  }

  const addButton = () => {
    // Check if already added
    if (document.getElementById('calendar-link-42events')) {
      return;
    }

    // Find Subscribe button exactly as shown
    const subscribeBtn = Array.from(document.querySelectorAll('a[href*="/events_users"]'))
      .find((link) => link.textContent.includes('Subscribe'));
    if (!subscribeBtn) return;

    // Extract event data
    const textFrom = (selector, separator = '') =>
      Array.from(document.querySelectorAll(selector), (element) => element.textContent ?? '').join(separator).trim();
    const title = textFrom('h4') || 'Event';
    const dateText = textFrom('small', ' ');
    const description = textFrom('.pb-6.break-words');
    // Legacy detail pages do not expose an event location through our parser.
    // Leave it unset rather than sending an unrelated room to Calendar.

    // Parse date
    const dateMatch = dateText.match(/(\w+ \d+, \d+ at \d+:\d+)/);
    const dateStr = dateMatch ? dateMatch[1] : '';
    const dateInfo = parseDateAndDuration(dateStr, dateText, 120);
    if (!dateInfo) return;

    // Format for Google Calendar
    const formatDate = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

    // Build calendar URL
    const queryParams = new URLSearchParams({
      action: 'TEMPLATE',
      text: title,
      dates: `${formatDate(dateInfo.startDate)}/${formatDate(dateInfo.endDate)}`,
      details: description
    }).toString();

    // Build the link with DOM APIs so page text is never parsed as HTML.
    const calendarLink = document.createElement('a');
    calendarLink.id = 'calendar-link-42events';
    calendarLink.className = 'btn';
    calendarLink.href = `https://calendar.google.com/calendar/render?${queryParams}`;
    calendarLink.target = '_blank';
    calendarLink.rel = 'noopener noreferrer';
    calendarLink.style.fontSize = '2.5em';
    calendarLink.title = 'Add to Google Calendar';
    calendarLink.textContent = '📅';
    subscribeBtn.before(calendarLink);

    console.log('Calendar button added!');
  };

  // Try adding button with retries
  const addButtonAfterPageLoad = () => {
    addButton();
    setTimeout(addButton, 500);
    setTimeout(addButton, 1000);
    setTimeout(addButton, 2000);
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', addButtonAfterPageLoad, { once: true });
  } else {
    addButtonAfterPageLoad();
  }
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

/** Return a countdown tooltip for future events after tomorrow. */
function relativeEventDayTooltip(eventDate, currentDate = new Date()) {
  const daysUntil = daysUntilLocalEventDate(eventDate, currentDate);
  return daysUntil > 1 ? `D-${daysUntil}` : null;
}

// The agenda can be replaced or extended without a full page reload.
const enhancedCards = new WeakSet();
const enhancedButtons = new WeakSet();
const agendaButtonSelector = 'button.text-white[aria-haspopup="dialog"]';

function enhanceAgenda() {
  const appElement = document.getElementsByClassName("App")[0];
  const reactKey = appElement && Object.keys(appElement)[0];
  if (!reactKey) return;
  const { time, alternate } = eventTimeFormatters();

  Array.from(document.getElementsByClassName("clear-both")).forEach((el) => {
    if (enhancedCards.has(el)) return;
    const ftEvent = el[reactKey]?.child?.dependencies?.firstContext?.memoizedValue?.event;
    if (!ftEvent) return;
    const beginAt = parseEventDate(ftEvent.beginAt);

    const dateColumn = el.querySelector("div.w-20.pt-2.pb-4.flex-shrink-0");
    if (dateColumn && Number.isFinite(beginAt.getTime())) {
      const dayLabel = Array.from(dateColumn.children)
        .find((child) => /^\d{1,2}$/.test(child.textContent.trim()));
      const relativeDayLabel = relativeEventDayLabel(beginAt);
      if (dayLabel) {
        if (relativeDayLabel) {
          dayLabel.title = String(beginAt.getDate());
          dayLabel.textContent = relativeDayLabel;
        } else {
          const countdownTooltip = relativeEventDayTooltip(beginAt);
          if (countdownTooltip) dayLabel.title = countdownTooltip;
        }
      }

      const timeLabel = document.createElement('div');
      timeLabel.className = 'font-bold';
      timeLabel.textContent = time.format(beginAt);
      timeLabel.title = alternate.format(beginAt);
      dateColumn.append(timeLabel);
      enhancedCards.add(el);
    }

    // Emphasize the registration badge in the event list.
    const statusBadge = el.querySelector(':scope > .absolute.uppercase');
    if (statusBadge?.textContent.trim().toLowerCase() === 'registered') {
      statusBadge.textContent = `✅ ${statusBadge.textContent.trim()}`;
      statusBadge.style.fontWeight = '700';
    }
  });

  // Attach click handlers after processing the event cards.
  document.querySelectorAll(agendaButtonSelector).forEach((button) => {
    if (enhancedButtons.has(button)) return;
    enhancedButtons.add(button);
    // Record existing dialogs before the page's click handler can open a new one.
    button.addEventListener('click', () => {
      const eventData = button.parentElement?.parentElement?.[reactKey]
        ?.child?.dependencies?.firstContext?.memoizedValue?.event;
      waitForEventDialog(button, eventData);
    }, { capture: true });
  });
}

waitForElement('.clear-both', () => {
  enhanceAgenda();
  const agendaObserver = new MutationObserver(records => {
    const selector = '.clear-both, ' + agendaButtonSelector;
    if (records.some(record => Array.from(record.addedNodes).some(node =>
      node instanceof Element && (
        node.matches(selector) || node.querySelector(selector) ||
        (record.target instanceof Element && record.target.closest('.clear-both'))
      )
    ))) enhanceAgenda();
  });
  agendaObserver.observe(document.documentElement, { childList: true, subtree: true });
});

// Add calendar button for detail pages (exams/events)
console.log('42Events Extension Loaded');
console.log('Initial URL:', window.location.href);

// Run immediately and also after DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', addCalendarButtonForDetailPage);
} else {
  addCalendarButtonForDetailPage();
}

// Also run when URL changes (for SPA navigation)
let currentUrl = window.location.href;
setInterval(() => {
  if (window.location.href !== currentUrl) {
    console.log('URL changed from', currentUrl, 'to', window.location.href);
    currentUrl = window.location.href;
    setTimeout(addCalendarButtonForDetailPage, 500);
  }
}, 1000);
