const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const extensionSource = readFileSync(path.join(root, 'scripts/index.js'), 'utf8');
// Instrument the closure in jsdom only. Production scripts run in the page
// world, where leaking any of these names could overwrite Intra's own code.
const testSource = extensionSource.replace(/\}\)\(\);\s*$/, `
  Object.assign(window, {
    parseEventDate, convertDate, relativeEventDayLabel, laterEventCountdown,
    parseDateAndDuration, linkifyVisibleEvents, updateDialogTime, waitForEventDialog,
    addCalendarButton, addCalendarButtonForDetailPage, calendarFile, calendarNotes
  });
})();`);
const fixedNow = '2026-12-16T12:00:00.000Z';

function createExtensionPage({
  url = 'https://profile-v3.intra.42.fr/',
  html = '<!doctype html><html><body></body></html>',
  clipboardWrite = async () => {},
  touch = false,
  vendor = 'Google Inc.',
  source = testSource,
  beforeLoad = () => {}
} = {}) {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  // jsdom reports an Apple vendor even when testing the desktop Chrome extension.
  Object.defineProperty(window.navigator, 'vendor', { value: vendor });
  const nativeMutationObserver = window.MutationObserver;
  window.__testObservers = [];
  window.MutationObserver = class TrackedMutationObserver extends nativeMutationObserver {
    constructor(callback) {
      super(callback);
      window.__testObservers.push(this);
    }
  };
  const NativeDate = window.Date;
  window.Date = class FixedDate extends NativeDate {
    constructor(...args) {
      super(...(args.length ? args : [fixedNow]));
    }

    static now() {
      return new NativeDate(fixedNow).getTime();
    }
  };
  window.matchMedia = query => ({ matches: query.includes('pointer: coarse') ? touch : true });
  window.files = new Map();
  let nextFile = 0;
  window.URL.createObjectURL = blob => {
    const url = 'blob:https://profile-v3.intra.42.fr/' + nextFile++;
    window.files.set(url, blob);
    return url;
  };
  window.URL.revokeObjectURL = url => window.files.delete(url);
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: clipboardWrite }
  });
  beforeLoad(window);
  window.eval(source);
  return dom;
}

function eventProps(event) {
  return {
    child: {
      dependencies: {
        firstContext: { memoizedValue: { event } }
      }
    }
  };
}

function addDialog(document, { title = 'Mentorship & demo' } = {}) {
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('data-state', 'open');
  const heading = document.createElement('h4');
  heading.textContent = title;
  const dateLine = document.createElement('p');
  dateLine.setAttribute('data-event-date', '');
  dateLine.textContent = 'Original date';
  const footer = document.createElement('div');
  footer.className = 'justify-end';
  dialog.append(heading, dateLine, footer);
  document.body.append(dialog);
  return { dialog, heading, dateLine, footer };
}

function assertToggle(label, primary, alternate, touch = false) {
  const button = label.querySelector('button.event-alternate-42events');
  assert.equal(button.type, 'button');
  assert.equal(button.tabIndex, 0);
  assert.equal(button.style.minHeight, touch ? '44px' : '');
  if (!touch) assert.equal(button.style.minWidth, '');
  for (const [current, next] of [[primary, alternate], [alternate, primary]]) {
    assert.equal(label.textContent, current);
    assert.equal(label.hasAttribute('title'), false);
    assert.equal(button.hasAttribute('title'), false);
    assert.equal(button.getAttribute('aria-label'), `${current}. Show ${next}`);
    button.click();
  }
  assert.equal(label.textContent, primary);
}

async function wait(ms = 150) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await wait(20);
  }
  assert.ok(predicate(), 'condition did not become true before timeout');
}

function closeExtensionPage(t, dom) {
  t.after(async () => {
    for (const observer of dom.window.__testObservers) observer.disconnect();
    await wait(0);
    dom.window.close();
  });
}

test('parses API event times and serializes Google Calendar dates as UTC', (t) => {
  const dom = createExtensionPage();
  closeExtensionPage(t, dom);
  const { window } = dom;

  assert.equal(window.parseEventDate('2026-12-17T13:00:00').toISOString(), '2026-12-17T13:00:00.000Z');
  assert.equal(window.parseEventDate('2026-12-17T14:00:00+01:00').toISOString(), '2026-12-17T13:00:00.000Z');
  assert.equal(window.convertDate('2026-12-17T13:00:00'), '20261217T130000Z');
  assert.equal(window.convertDate('2026-12-17T14:00:00+01:00'), '20261217T130000Z');
  assert.equal(window.convertDate('2026-12-17T14:00:02.321+0100'), '20261217T130002Z');
  assert.equal(window.convertDate('2026-12-17T13:00'), '20261217T130000Z');
  assert.equal(window.convertDate(new window.Date('2026-12-17T13:00:00.000Z')), '20261217T130000Z');
  assert.equal(window.convertDate('not a date'), '');
});

test('labels only local today and tomorrow and counts later dates across month and year rollover', (t) => {
  const dom = createExtensionPage();
  closeExtensionPage(t, dom);
  const label = dom.window.relativeEventDayLabel;
  const countdown = dom.window.laterEventCountdown;

  assert.equal(label(new dom.window.Date(2026, 11, 31, 23), new dom.window.Date(2026, 11, 31, 1)), 'Today');
  assert.equal(label(new dom.window.Date(2027, 0, 1, 0), new dom.window.Date(2026, 11, 31, 23)), 'D-1');
  assert.equal(label(new dom.window.Date(2027, 0, 2), new dom.window.Date(2026, 11, 31)), null);
  assert.equal(countdown(new dom.window.Date(2027, 0, 2), new dom.window.Date(2026, 11, 31, 23)), 'D-2');
  assert.equal(countdown(new dom.window.Date(2026, 11, 30), new dom.window.Date(2026, 11, 31)), null);
});

test('parses legacy event page times in Berlin winter and summer time', (t) => {
  const dom = createExtensionPage();
  closeExtensionPage(t, dom);
  const parse = dom.window.parseDateAndDuration;

  const winter = parse('December 17, 2026 at 17:00', 'for about 2 hours');
  assert.equal(winter.startDate.toISOString(), '2026-12-17T16:00:00.000Z');
  assert.equal(winter.endDate.toISOString(), '2026-12-17T18:00:00.000Z');

  const summer = parse('August 20, 2026 at 17:00', 'for about 90 hours');
  assert.equal(summer.startDate.toISOString(), '2026-08-20T15:00:00.000Z');
  assert.equal(summer.endDate.toISOString(), '2026-08-24T09:00:00.000Z');

  const defaultDuration = parse('December 17, 2026 at 09:30', 'duration unavailable');
  assert.equal(defaultDuration.endDate.getTime() - defaultDuration.startDate.getTime(), 60 * 60 * 1000);
  assert.equal(parse('not a date', 'for about 2 hours'), null);
  assert.equal(parse('Foo 17, 2026 at 09:30', 'for about 2 hours'), null);
});

test('converts plain URLs in announcements and dialogs while preserving existing links and safe text', (t) => {
  const dom = createExtensionPage({
    html: `<!doctype html><html><body>
      <div class="border-b-2 border-legacy-main"><p>News: https://example.com/a_(b). and www.example.org/info, plus javascript:alert(1).</p></div>
      <div role="dialog"><p>Read https://dialog.example/path.</p><a href="https://kept.example">https://kept.example</a><code> https://code.example </code></div>
      <div class="pb-6 break-words">Event page: https://detail.example/info.</div>
    </body></html>`,
    url: 'https://profile-v3.intra.42.fr/events/123'
  });
  closeExtensionPage(t, dom);
  const { document, linkifyVisibleEvents } = dom.window;
  linkifyVisibleEvents();

  const anchors = [...document.querySelectorAll('a')];
  assert.ok(anchors.some((anchor) => anchor.href === 'https://example.com/a_(b)'));
  assert.ok(anchors.some((anchor) => anchor.href === 'https://www.example.org/info'));
  assert.ok(anchors.some((anchor) => anchor.href === 'https://dialog.example/path'));
  assert.ok(anchors.some((anchor) => anchor.href === 'https://detail.example/info'));
  assert.equal(anchors.filter((anchor) => anchor.href === 'https://kept.example/').length, 1);
  assert.equal(anchors.some((anchor) => anchor.textContent.includes('javascript:alert')), false);
  assert.equal(anchors.some((anchor) => anchor.textContent.includes('code.example')), false);
  for (const anchor of anchors.filter((item) => item.target === '_blank')) {
    assert.equal(anchor.rel, 'noopener noreferrer');
  }
});

test('enhances agenda cards and event dialogs with local times, registration status, calendar details, and a reversible permalink', async (t) => {
  const dom = createExtensionPage({
    html: `<!doctype html><html><body>
      <div class="App"></div>
      <div class="clear-both">
        <div class="w-20 pt-2 pb-4 flex-shrink-0"><span class="day">17</span></div>
        <div class="absolute uppercase">registered</div>
        <div class="open-container"><div><button class="text-white" aria-haspopup="dialog">See More</button></div></div>
      </div>
    </body></html>`
  });
  closeExtensionPage(t, dom);
  const { document, Date: BrowserDate } = dom.window;
  const event = {
    id: '42',
    kind: 'event',
    name: 'Mentorship & demo',
    beginAt: '2026-12-17T13:00:00',
    endAt: '2026-12-17T14:30:00',
    description: 'A'.repeat(205),
    location: 'Room 4C & 4B'
  };
  const app = document.querySelector('.App');
  app.__reactEventContext = {};
  const reactKey = Object.keys(app)[0];
  const owner = document.querySelector('.clear-both');
  owner[reactKey] = eventProps(event);
  document.querySelector('.open-container')[reactKey] = eventProps(event);

  await wait();

  const dayLabel = document.querySelector('.day');
  assertToggle(dayLabel, 'D-1', '17');
  const timeLabel = document.querySelector('.w-20.pt-2.pb-4.flex-shrink-0 .font-bold');
  const expectedLocalTime = new BrowserDate('2026-12-17T13:00:00Z').toLocaleTimeString(undefined, {
    timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit'
  });
  assert.equal(timeLabel.textContent, expectedLocalTime);
  const badge = owner.querySelector(':scope > .absolute.uppercase');
  assert.equal(badge.textContent, '✅ registered');
  assert.equal(badge.style.fontWeight, '700');

  document.querySelector('button[aria-haspopup="dialog"]').click();
  const { dialog, heading, dateLine, footer } = addDialog(document);
  await wait();

  const formattedDate = new BrowserDate('2026-12-17T13:00:00Z').toLocaleDateString(undefined, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
  });
  const formattedStart = new BrowserDate('2026-12-17T13:00:00Z').toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const formattedEnd = new BrowserDate('2026-12-17T14:30:00Z').toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  assert.equal(dateLine.textContent, `${formattedDate} · ${formattedStart}–${formattedEnd}`);

  const permalink = heading.querySelector('.event-permalink-42events');
  assert.equal(permalink.href, 'https://profile.intra.42.fr/events/42');
  assert.equal(permalink.target, '_blank');
  assert.equal(permalink.rel, 'noopener noreferrer');
  assert.equal(dom.window.location.href, 'https://profile-v3.intra.42.fr/events/42');

  const calendarLink = footer.querySelector('a[aria-label="Add to Google Calendar"]');
  assert.ok(calendarLink);
  assert.equal(calendarLink.target, '_blank');
  assert.equal(calendarLink.rel, 'noopener noreferrer');
  const calendarUrl = new URL(calendarLink.href);
  assert.equal(calendarUrl.origin, 'https://calendar.google.com');
  assert.equal(calendarUrl.searchParams.get('action'), 'TEMPLATE');
  assert.equal(calendarUrl.searchParams.get('text'), 'Mentorship & demo');
  assert.equal(calendarUrl.searchParams.get('dates'), '20261217T130000Z/20261217T143000Z');
  assert.equal(calendarUrl.searchParams.get('location'), 'Room 4C & 4B');
  assert.equal(calendarUrl.searchParams.get('details'), `${'A'.repeat(200)}...\n\nSee Detail: https://profile.intra.42.fr/events/42`);

  const copyButton = footer.querySelector('button[aria-label="Copy permalink"]');
  assert.ok(copyButton);
  assert.equal(copyButton.title, 'Copy permalink');
  copyButton.click();
  await wait(0);
  assert.equal(copyButton.getAttribute('aria-label'), 'Permalink copied');

  dialog.setAttribute('data-state', 'closed');
  await wait(0);
  assert.equal(dom.window.location.href, 'https://profile-v3.intra.42.fr/');
});

for (const [locale, alternateCycle] of [['en-GB', 'h12'], ['en-US', 'h23']]) {
  test(`shows the opposite clock format on agenda and dialog times in ${locale}`, async (t) => {
    const dom = createExtensionPage({
      html: `<!doctype html><div class="App"></div>
        <div class="clear-both">
          <div class="w-20 pt-2 pb-4 flex-shrink-0"><span class="day">19</span></div>
        </div>`
    });
    closeExtensionPage(t, dom);
    const { window } = dom;
    const { document } = window;
    // Simulate the browser's default locale without changing the test process.
    window.Intl.DateTimeFormat = class extends window.Intl.DateTimeFormat {
      constructor(locales = locale, options) { super(locales, options); }
    };
    const event = { beginAt: '2026-12-19T16:30:00+01:00', endAt: '2026-12-19T17:30:00Z' };
    document.querySelector('.App').__reactEventContext = {};
    document.querySelector('.clear-both').__reactEventContext = eventProps(event);
    await waitFor(() => document.querySelector('.font-bold'));

    const options = { hour: '2-digit', minute: '2-digit' };
    const visible = new Intl.DateTimeFormat(locale, options);
    const alternate = new Intl.DateTimeFormat(locale, { ...options, hourCycle: alternateCycle });
    const start = new Date(event.beginAt);
    const end = new Date(event.endAt);
    const label = document.querySelector('.font-bold');
    assertToggle(label, visible.format(start), alternate.format(start));
    assertToggle(document.querySelector('.day'), '19', 'D-3');

    const { dateLine } = addDialog(document);
    window.updateDialogTime(event);
    const range = dateLine.querySelector('strong');
    assertToggle(range, `${visible.format(start)}–${visible.format(end)}`,
      `${alternate.format(start)}–${alternate.format(end)}`);
  });
}

for (const [browser, vendor] of [['Chrome', 'Google Inc.'], ['Firefox', ''], ['Safari', 'Apple Computer, Inc.']]) {
  test(`${browser} desktop date and time clicks stay inside the label and preserve other tooltips`, async t => {
    const dom = createExtensionPage({
      vendor,
      html: `<!doctype html><div class="clear-both">
        <div class="w-20 pt-2 pb-4 flex-shrink-0"><span class="day" title="16">16</span></div>
        <a href="/events/1" title="View event">Details</a>
      </div>`
    });
    closeExtensionPage(t, dom);
    const { document } = dom.window;
    const card = document.querySelector('.clear-both');
    card.__reactEventContext = eventProps({ beginAt: '2026-12-16T13:00:00' });
    let bubbled = 0;
    card.addEventListener('click', () => ++bubbled);
    await waitFor(() => card.querySelector('.font-bold button'));
    assertToggle(card.querySelector('.day'), 'Today', '16');
    const time = card.querySelector('.font-bold');
    const original = time.textContent;
    time.querySelector('button').click();
    await wait(0);
    assert.notEqual(time.textContent, original);
    assert.equal(time.hasAttribute('title'), false);
    assert.equal(card.querySelector('a').title, 'View event');
    assert.equal(bubbled, 0);
  });
}

test('formats dialog ranges that cross the local midnight and leaves invalid dates untouched', (t) => {
  const dom = createExtensionPage({
    html: '<!doctype html><html><body><div role="dialog"><h4>Overnight event</h4><p>Keep this line</p></div></body></html>'
  });
  closeExtensionPage(t, dom);
  const { document, updateDialogTime } = dom.window;
  updateDialogTime({ beginAt: '2026-12-17T22:30:00', endAt: '2026-12-17T23:30:00' });
  const dateFormatter = new Intl.DateTimeFormat(undefined, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric'
  });
  const timeFormatter = new Intl.DateTimeFormat(undefined, {
    hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin'
  });
  // Use 12 at midnight even in locales whose default 12-hour clock starts at 0.
  const alternate = new Intl.DateTimeFormat(undefined, {
    hour: '2-digit', minute: '2-digit', hourCycle: timeFormatter.resolvedOptions().hour12 ? 'h23' : 'h12'
  });
  const start = new Date('2026-12-17T22:30:00Z');
  const end = new Date('2026-12-17T23:30:00Z');
  const expectedRange = `${dateFormatter.format(start)} · ${timeFormatter.format(start)}–${dateFormatter.format(end)} ${timeFormatter.format(end)}`;
  const dateLine = document.querySelector('div[role="dialog"] p');
  assert.equal(dateLine.textContent, expectedRange);
  assertToggle(dateLine.querySelector('strong'),
    `${timeFormatter.format(start)}–${dateFormatter.format(end)} ${timeFormatter.format(end)}`,
    `${alternate.format(start)}–${dateFormatter.format(end)} ${alternate.format(end)}`);
  updateDialogTime({ beginAt: 'invalid', endAt: 'invalid' });
  assert.equal(dateLine.textContent, expectedRange);
});

test('agenda click waits for its own dialog instead of modifying another open dialog', async (t) => {
  const dom = createExtensionPage({
    html: `<!doctype html><div class="App"></div>
      <div class="clear-both">
        <div class="w-20 pt-2 pb-4 flex-shrink-0"><span>17</span></div>
        <div class="open-container"><div>
          <button class="text-white" aria-haspopup="dialog" aria-controls="event-dialog">See More</button>
        </div></div>
      </div>`
  });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const event = {
    id: '42', kind: 'event', name: 'Workshop',
    beginAt: '2026-12-17T13:00:00', endAt: '2026-12-17T14:30:00',
    description: 'Bring notes.', location: 'Room 4C'
  };
  document.querySelector('.App').__reactEventContext = {};
  document.querySelector('.clear-both').__reactEventContext = eventProps(event);
  document.querySelector('.open-container').__reactEventContext = eventProps(event);
  await waitFor(() => document.querySelector('.font-bold'));

  const unrelated = addDialog(document, { title: 'Workshop' });
  unrelated.dialog.id = 'other-dialog';
  document.querySelector('button[aria-haspopup="dialog"]').click();
  await wait(180);
  assert.equal(unrelated.footer.querySelector('.event-actions-42events'), null);
  assert.equal(dom.window.location.pathname, '/');

  const own = addDialog(document, { title: 'Workshop' });
  own.dialog.id = 'event-dialog';
  await waitFor(() => own.footer.querySelector('.event-actions-42events'));
  assert.equal(own.heading.querySelector('a').href, 'https://profile.intra.42.fr/events/42');
  assert.equal(unrelated.footer.querySelector('.event-actions-42events'), null);
});

test('superseded agenda clicks cannot later overwrite a different event dialog', async (t) => {
  const card = (id) => `<div class="clear-both">
    <div class="w-20 pt-2 pb-4 flex-shrink-0"><span>17</span></div>
    <div class="open-container"><div>
      <button class="text-white" aria-haspopup="dialog" aria-controls="${id}-dialog">See More</button>
    </div></div></div>`;
  const dom = createExtensionPage({ html: `<!doctype html><div class="App"></div>${card('first')}${card('second')}` });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  document.querySelector('.App').__reactEventContext = {};
  for (const [index, owner] of [...document.querySelectorAll('.clear-both')].entries()) {
    const event = {
      id: String(index + 1), kind: 'event', name: index ? 'Second' : 'First',
      beginAt: '2026-12-17T13:00:00', endAt: '2026-12-17T14:30:00',
      description: '', location: 'Room'
    };
    owner.__reactEventContext = eventProps(event);
    owner.querySelector('.open-container').__reactEventContext = eventProps(event);
  }
  await waitFor(() => document.querySelectorAll('.font-bold').length === 2);
  const [first, second] = document.querySelectorAll('button[aria-haspopup="dialog"]');
  first.click(); // its dialog fails to open promptly
  second.click();
  const shown = addDialog(document, { title: 'Second' });
  shown.dialog.id = 'second-dialog';
  await waitFor(() => shown.footer.querySelector('.event-actions-42events'));
  const calendar = new URL(shown.footer.querySelector('a[aria-label="Add to Google Calendar"]').href);
  assert.equal(calendar.searchParams.get('text'), 'Second');
  assert.equal(dom.window.location.pathname, '/events/2');

  const stale = addDialog(document, { title: 'First' });
  stale.dialog.id = 'first-dialog';
  await wait(180);
  assert.equal(stale.footer.querySelector('.event-actions-42events'), null);
  assert.equal(dom.window.location.pathname, '/events/2');
});

test('without aria-controls, matches only the uniquely titled open event dialog', async (t) => {
  const dom = createExtensionPage();
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const trigger = document.createElement('button');
  const event = {
    id: 'later', kind: 'exam', name: 'Student Exam',
    beginAt: '2026-12-17T13:00:00', endAt: '2026-12-17T15:00:00',
    description: '', location: 'Room'
  };
  const unrelated = addDialog(document, { title: 'Student Exam' });
  const closed = addDialog(document, { title: 'Student Exam' });
  closed.dialog.setAttribute('data-state', 'closed');
  dom.window.waitForEventDialog(trigger, event);
  await wait(180);
  assert.equal(unrelated.footer.querySelector('.event-actions-42events'), null);
  assert.equal(closed.footer.querySelector('.event-actions-42events'), null);
  const own = addDialog(document, { title: 'Student Exam' });
  await waitFor(() => own.footer.querySelector('.event-actions-42events'));
  assert.equal(own.heading.querySelector('a').href, 'https://profile.intra.42.fr/exams/later');
});

test('a page click handler can open the matching dialog synchronously without aria-controls', async (t) => {
  const dom = createExtensionPage({
    html: `<!doctype html><div class="App"><div class="clear-both">
      <div class="w-20 pt-2 pb-4 flex-shrink-0"><span>17</span></div>
      <div><button class="text-white" aria-haspopup="dialog"><span>See More</span></button></div>
    </div></div>`
  });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const event = {
    id: '77', kind: 'event', name: 'Workshop',
    beginAt: '2026-12-17T13:00:00', endAt: '2026-12-17T14:30:00'
  };
  document.querySelector('.App').__reactEventContext = {};
  document.querySelector('.clear-both').__reactEventContext = eventProps(event);
  let opened;
  document.querySelector('button').addEventListener('click', () => {
    opened = addDialog(document, { title: event.name });
  });
  await waitFor(() => document.querySelector('.font-bold'));
  document.querySelector('button span').click();
  await waitFor(() => opened.footer.querySelector('.event-actions-42events'));
  assert.equal(opened.heading.querySelector('a').href, 'https://profile.intra.42.fr/events/77');
});

test('a dialog inside a hidden container cannot receive agenda actions', async (t) => {
  const dom = createExtensionPage();
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const trigger = document.createElement('button');
  dom.window.waitForEventDialog(trigger, { id: '42', name: 'Workshop' });
  const wrapper = document.createElement('div');
  wrapper.hidden = true;
  document.body.append(wrapper);
  const hidden = addDialog(document, { title: 'Workshop' });
  wrapper.append(hidden.dialog);
  await wait(180);
  assert.equal(hidden.footer.querySelector('.event-actions-42events'), null);
  assert.equal(dom.window.location.pathname, '/');
  const visible = addDialog(document, { title: 'Workshop' });
  await waitFor(() => visible.footer.querySelector('.event-actions-42events'));
});

test('a dialog which never opens does not leave an unbounded interval', (t) => {
  const dom = createExtensionPage();
  closeExtensionPage(t, dom);
  const { window } = dom;
  const trigger = window.document.createElement('button');
  let callback;
  let cleared = false;
  window.setInterval = (fn, delay) => {
    assert.equal(delay, 100);
    callback = fn;
    return 99;
  };
  window.clearInterval = (id) => {
    if (id === 99) cleared = true;
  };
  window.waitForEventDialog(trigger, { name: 'Missing dialog' });
  for (let i = 0; i < 99; i++) callback();
  assert.equal(cleared, false);
  callback();
  assert.equal(cleared, true);
});

test('copy permalink reports when the browser denies clipboard access', async (t) => {
  const dom = createExtensionPage({
    html: '<!doctype html><html><body><div role="dialog"><h4>Demo</h4><p>Original date</p><div class="justify-end"></div></div></body></html>',
    clipboardWrite: async () => { throw new Error('clipboard denied'); }
  });
  closeExtensionPage(t, dom);
  const { document, addCalendarButton } = dom.window;

  addCalendarButton({
    id: '42', kind: 'exam', name: 'Student Exam',
    beginAt: '2026-12-17T13:00:00', endAt: '2026-12-17T16:00:00',
    description: 'Bring notes.', location: 'Room 4C'
  });
  const copyButton = document.querySelector('button[aria-label="Copy permalink"]');
  copyButton.click();
  await wait(0);
  assert.equal(copyButton.getAttribute('aria-label'), 'Could not copy permalink. Please try again.');
});

test('preserves explicit minute durations instead of assuming hours', (t) => {
  const dom = createExtensionPage();
  closeExtensionPage(t, dom);
  const parse = dom.window.parseDateAndDuration;
  for (const [duration, minutes] of [
    ['for about 30 minutes', 30],
    ['for 45 minutes', 45],
    ['for about 90 minutes', 90],
    ['for 1 hour and 30 minutes', 90]
  ]) {
    const dates = parse('December 17, 2026 at 17:00', duration);
    assert.equal((dates.endDate - dates.startDate) / 60000, minutes, duration);
  }
});

test('detail calendar actions use the displayed duration in minutes or hours and minutes', async (t) => {
  for (const [path, duration, dates] of [
    ['/events/123', 'for about 30 minutes', '20261217T160000Z/20261217T163000Z'],
    ['/exams/33051', 'for 1 hour and 30 minutes', '20261217T160000Z/20261217T173000Z'],
    ['/events/456', 'duration unavailable', '20261217T160000Z/20261217T180000Z']
  ]) {
    const dom = createExtensionPage({
      url: `https://profile-v3.intra.42.fr${path}`,
      html: `<!doctype html><html><body>
        <h4>Workshop</h4>
        <small>December 17, 2026 at 17:00 ${duration}</small>
        <a href="/events_users">Subscribe</a>
      </body></html>`
    });
    closeExtensionPage(t, dom);
    const { document, addCalendarButtonForDetailPage } = dom.window;
    addCalendarButtonForDetailPage();
    await waitFor(() => document.getElementById('calendar-link-42events'));
    const link = document.getElementById('calendar-link-42events');
    assert.equal(new URL(link.href).searchParams.get('dates'), dates, duration);
  }
});

test('preserves duration boundaries across adjacent detail metadata elements', async (t) => {
  for (const [duration, end] of [['for about 1 hour', '170000'], ['for 45 minutes', '164500']]) {
    const dom = createExtensionPage({
      url: 'https://profile.intra.42.fr/events/123',
      html: `<!doctype html><h4>Workshop</h4>
        <small>December 17, 2026 at 17:00</small>
        <small>${duration}</small>
        <small>Room 7</small>
        <a href="/events_users">Subscribe</a>`
    });
    closeExtensionPage(t, dom);
    const { document } = dom.window;
    await waitFor(() => document.getElementById('calendar-link-42events'));
    const calendar = new URL(document.getElementById('calendar-link-42events').href);
    assert.equal(calendar.searchParams.get('dates'), `20261217T160000Z/20261217T${end}Z`, duration);
  }
});

test('adds one correctly converted Google Calendar link to both event and exam detail pages', async (t) => {
  for (const { path, title } of [
    { path: '/events/123', title: 'Workshop' },
    { path: '/exams/33051', title: 'Student Exam' }
  ]) {
    const dom = createExtensionPage({
      url: `https://profile-v3.intra.42.fr${path}`,
      html: `<!doctype html><html><body>
        <h4>${title}</h4>
        <small>December 17, 2026 at 17:00 for about 2 hours</small>
        <div class="pb-6 break-words">Bring your laptop and notes.</div>
        <a href="/events_users">Subscribe</a>
      </body></html>`
    });
    closeExtensionPage(t, dom);
    const { document, addCalendarButtonForDetailPage } = dom.window;
    assert.equal(dom.window.location.href, `https://profile-v3.intra.42.fr${path}`);
    addCalendarButtonForDetailPage();
    await waitFor(() => document.getElementById('calendar-link-42events'));

    const calendarLink = document.getElementById('calendar-link-42events');
    assert.ok(calendarLink, `${path}: ${[...document.querySelectorAll('a')].map((link) => link.outerHTML).join(' | ')}`);
    assert.equal(calendarLink.nextElementSibling.textContent, 'Subscribe');
    assert.equal(calendarLink.target, '_blank');
    assert.equal(calendarLink.rel, 'noopener noreferrer');
    const calendarUrl = new URL(calendarLink.href);
    assert.equal(calendarUrl.searchParams.get('action'), 'TEMPLATE');
    assert.equal(calendarUrl.searchParams.get('text'), title);
    assert.equal(calendarUrl.searchParams.get('dates'), '20261217T160000Z/20261217T180000Z');
    assert.equal(calendarUrl.searchParams.get('details'), 'Bring your laptop and notes.');
    assert.equal(calendarUrl.searchParams.has('location'), false, 'unknown room must not be invented');

    addCalendarButtonForDetailPage();
    assert.equal(document.querySelectorAll('#calendar-link-42events').length, 1);
  }
});

test('does not add detail-page actions outside supported event and exam pages', (t) => {
  const dom = createExtensionPage({
    html: '<!doctype html><html><body><h4>Profile</h4><small>December 17, 2026 at 17:00 for about 2 hours</small><a href="/events_users">Subscribe</a></body></html>'
  });
  closeExtensionPage(t, dom);
  dom.window.addCalendarButtonForDetailPage();
  assert.equal(dom.window.document.getElementById('calendar-link-42events'), null);
});

test('toolbar popup provides the supported profile, support, and privacy links', (t) => {
  const popup = new JSDOM(readFileSync(path.join(root, 'index.html'), 'utf8'));
  t.after(() => popup.window.close());
  const { document } = popup.window;
  const profileLink = document.querySelector('a.open');

  assert.equal(profileLink.href, 'https://profile.intra.42.fr/');
  assert.equal(profileLink.target, '_blank');
  assert.equal(profileLink.rel, 'noopener noreferrer');
  assert.ok([...document.querySelectorAll('a')].some((link) => link.href === 'https://github.com/meoooh/42Events/issues'));
  assert.ok([...document.querySelectorAll('a')].some((link) => link.href.endsWith('/PRIVACY.md')));
  assert.match(document.body.textContent, /does not save calendar entries automatically/i);
});

test('nested clicks on agenda buttons use the same event data as a direct button click', async (t) => {
  const dom = createExtensionPage({
    html: `<!doctype html><div class="App"></div>
      <div class="clear-both">
        <div class="w-20 pt-2 pb-4 flex-shrink-0"><span>17</span></div>
        <div class="open-container"><div>
          <button class="text-white" aria-haspopup="dialog"><span>See More</span></button>
        </div></div>
      </div>`
  });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const event = {
    id: '42', kind: 'event', name: 'Workshop',
    beginAt: '2026-12-17T13:00:00', endAt: '2026-12-17T14:30:00',
    description: 'Bring notes.', location: 'Room 4C'
  };
  document.querySelector('.App').__reactEventContext = {};
  document.querySelector('.clear-both').__reactEventContext = eventProps(event);
  document.querySelector('.open-container').__reactEventContext = eventProps(event);
  await waitFor(() => document.querySelector('.font-bold'));

  document.querySelector('button span').click();
  const { heading, footer } = addDialog(document, { title: event.name });
  await waitFor(() => footer.querySelector('a[aria-label="Add to Google Calendar"]'));
  assert.equal(heading.querySelector('.event-permalink-42events').href,
    'https://profile.intra.42.fr/events/42');
  const calendar = new URL(footer.querySelector('a[aria-label="Add to Google Calendar"]').href);
  assert.equal(calendar.searchParams.get('dates'), '20261217T130000Z/20261217T143000Z');
  assert.equal(calendar.searchParams.get('text'), 'Workshop');
});

test('enhances event cards inserted after the initial agenda render without duplicating existing actions', async (t) => {
  const dom = createExtensionPage({ html: '<!doctype html><div class="App"><main></main></div>' });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const app = document.querySelector('.App');
  app.__reactEventContext = {};
  const agenda = app.querySelector('main');
  function addCard(id, name) {
    const event = {
      id, kind: 'event', name,
      beginAt: '2026-12-17T13:00:00', endAt: '2026-12-17T14:30:00',
      description: 'Bring notes.', location: 'Room 4C'
    };
    const card = document.createElement('div');
    card.className = 'clear-both';
    card.innerHTML = `<div class="w-20 pt-2 pb-4 flex-shrink-0"><span>17</span></div>
      <div class="absolute uppercase">registered</div>
      <div class="open-container"><div><button class="text-white" aria-haspopup="dialog">See More</button></div></div>`;
    card.__reactEventContext = eventProps(event);
    card.querySelector('.open-container').__reactEventContext = eventProps(event);
    agenda.append(card);
    return card;
  }
  const first = addCard('42', 'First event');
  await waitFor(() => first.querySelector('.font-bold'));
  const second = addCard('43', 'Later event');
  await waitFor(() => second.querySelector('.font-bold'));
  assert.equal(first.querySelectorAll('.font-bold').length, 1);
  assert.equal(second.querySelectorAll('.font-bold').length, 1);
  assert.equal(second.querySelector('.absolute').textContent, '✅ registered');

  second.querySelector('button[aria-haspopup="dialog"]').click();
  const { heading, footer } = addDialog(document, { title: 'Later event' });
  await waitFor(() => footer.querySelector('a[aria-label="Add to Google Calendar"]'));
  assert.equal(heading.querySelector('.event-permalink-42events').href,
    'https://profile.intra.42.fr/events/43');
  const calendar = new URL(footer.querySelector('a[aria-label="Add to Google Calendar"]').href);
  assert.equal(calendar.searchParams.get('text'), 'Later event');
  await wait(100);
  assert.equal(footer.querySelectorAll('.event-actions-42events').length, 1);
});

test('ignores a non-event clear-both element instead of aborting agenda enhancement', async (t) => {
  const dom = createExtensionPage({
    html: `<!doctype html><div class="App"></div>
      <div class="clear-both">Other layout content</div>
      <div class="clear-both event-card">
        <div class="w-20 pt-2 pb-4 flex-shrink-0"><span>17</span></div>
      </div>`
  });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  document.querySelector('.App').__reactEventContext = {};
  const card = document.querySelector('.event-card');
  card.__reactEventContext = eventProps({ beginAt: '2026-12-17T13:00:00' });
  await waitFor(() => card.querySelector('.font-bold'));
  assert.equal(card.querySelector('span').textContent, 'D-1');
});

test('enhances an existing agenda card when its date column arrives later', async (t) => {
  const dom = createExtensionPage({
    html: '<!doctype html><div class="App"><div class="clear-both"><div class="absolute uppercase">registered</div></div></div>'
  });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  document.querySelector('.App').__reactEventContext = {};
  const card = document.querySelector('.clear-both');
  card.__reactEventContext = eventProps({ beginAt: '2026-12-17T13:00:00' });
  await waitFor(() => card.querySelector('.absolute').textContent === '✅ registered');
  const column = document.createElement('div');
  column.className = 'w-20 pt-2 pb-4 flex-shrink-0';
  column.innerHTML = '<span>17</span>';
  card.prepend(column);
  await waitFor(() => column.querySelector('.font-bold'));
  assert.equal(column.querySelector('span').textContent, 'D-1');
  assert.equal(column.querySelectorAll('.font-bold').length, 1);
});

for (const hide of ['hidden', 'aria-hidden']) {
  test(`closing and reopening the same dialog via ancestor ${hide} restores its permalink`, async (t) => {
    const dom = createExtensionPage({ url: 'https://profile-v3.intra.42.fr/?tab=agenda' });
    closeExtensionPage(t, dom);
    const { document, history, location } = dom.window;
    history.replaceState({ tab: 'agenda' }, '', location.href);
    const wrapper = document.createElement('div');
    document.body.append(wrapper);
    const { dialog, heading, footer } = addDialog(document, { title: 'Workshop' });
    wrapper.append(dialog);
    const trigger = document.createElement('button');
    trigger.setAttribute('aria-controls', 'reused-dialog');
    dialog.id = 'reused-dialog';
    const event = id => ({ id, kind: 'event', name: 'Workshop', beginAt: '2026-12-17T13:00:00', endAt: '2026-12-17T14:00:00' });
    dom.window.waitForEventDialog(trigger, event('1'));
    await waitFor(() => footer.querySelector('.event-actions-42events'));
    assert.equal(location.pathname, '/events/1');
    wrapper.setAttribute(hide, hide === 'hidden' ? '' : 'true');
    await wait(0);
    assert.equal(location.href, 'https://profile-v3.intra.42.fr/?tab=agenda');
    assert.deepEqual(history.state, { tab: 'agenda' });
    dom.window.waitForEventDialog(trigger, event('2'));
    wrapper.removeAttribute(hide);
    await waitFor(() => heading.querySelector('a')?.href.endsWith('/events/2'));
    assert.equal(location.pathname, '/events/2');
    // Real navigation must not be overwritten when the old modal closes.
    history.replaceState({ tab: 'other' }, '', '/other');
    wrapper.setAttribute(hide, hide === 'hidden' ? '' : 'true');
    await wait(0);
    assert.equal(location.pathname, '/other');
    assert.deepEqual(history.state, { tab: 'other' });
  });
}

function assertDesktopActions(footer) {
  const actions = footer.querySelector('.event-actions-42events');
  assert.equal(footer.querySelectorAll('.event-actions-42events').length, 1);
  assert.equal(actions.querySelector('[aria-expanded], [role="group"], [role="menu"], [hidden]'), null);
  const [copy, google, download] = actions.children;
  assert.equal(actions.children.length, 3);
  assert.ok(copy.matches('button[type="button"][aria-label="Copy permalink"]'));
  assert.ok(google.matches('a[aria-label="Add to Google Calendar"]'));
  assert.ok(download.matches('a[aria-label="Download .ics"][download="42-events-84.ics"]'));
  assert.deepEqual([...actions.children].map(element => element.textContent.trim()), ['🔗', '📅', '.ics']);
  for (const control of actions.children) assert.equal(control.tabIndex, 0);
  return { copy, google, download };
}

test('a Windows touchscreen laptop keeps desktop actions and large date buttons', async t => {
  const dom = createExtensionPage({
    touch: true,
    beforeLoad(window) {
      Object.defineProperties(window.navigator, {
        platform: { value: 'Win32' }, maxTouchPoints: { value: 10 }
      });
    },
    html: `<!doctype html><div class="clear-both">
      <div class="w-20 pt-2 pb-4 flex-shrink-0"><span class="day">17</span></div>
      <button aria-haspopup="dialog">Details</button>
    </div>`
  });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const event = { id: 84, name: 'Evening', beginAt: '2026-12-17T17:00:00', endAt: '2026-12-17T19:00:00' };
  const card = document.querySelector('.clear-both');
  card.__reactEventContext = eventProps(event);
  await waitFor(() => card.querySelector('.day button'));
  assertToggle(card.querySelector('.day'), 'D-1', '17', true);
  assert.equal(card.querySelector('.font-bold button').style.minHeight, '44px');
  card.querySelector('[aria-haspopup]').click();
  const { heading, footer } = addDialog(document, { title: event.name });
  footer.innerHTML = '<button>Close</button><button>Subscribe</button>';
  const [close, subscribe] = footer.children;
  await waitFor(() => footer.querySelector('.event-actions-42events'));
  assert.equal(footer.children[1], close);
  assert.equal(footer.children[2], subscribe);
  assert.equal(heading.querySelector('a').target, '_blank');
  const { google, download } = assertDesktopActions(footer);
  assert.equal(google.hostname, 'calendar.google.com');
  assert.equal(download.protocol, 'blob:');
});

test('Mac Safari links late content only in the open agenda dialog at its temporary URL', async t => {
  const dom = createExtensionPage({ vendor: 'Apple Computer, Inc.' });
  closeExtensionPage(t, dom);
  const { document, history, location, addCalendarButton } = dom.window;
  const { dialog, footer } = addDialog(document);
  addCalendarButton({ id: 84, name: 'Workshop',
    beginAt: '2026-12-17T17:00:00', endAt: '2026-12-17T19:00:00' }, dialog);
  await wait(0);
  assert.equal(location.pathname, '/events/84');

  const notes = document.createElement('p');
  notes.textContent = 'Slides https://example.org/slides';
  footer.before(notes);
  const outside = document.createElement('p');
  outside.className = 'pb-6 break-words';
  outside.textContent = 'https://example.org/outside';
  document.body.append(outside);
  await wait(0);
  assert.equal(notes.querySelector('a')?.href, 'https://example.org/slides');
  assert.equal(outside.querySelector('a'), null);

  const update = document.createTextNode('Pending');
  notes.append(update);
  await wait(0);
  update.data = ' Notes https://example.org/notes';
  await wait(0);
  assert.deepEqual([...notes.querySelectorAll('a')].map(link => link.href),
    ['https://example.org/slides', 'https://example.org/notes']);

  history.pushState({}, '', '/exams/999');
  notes.textContent = 'https://example.org/detail';
  await wait(0);
  assert.equal(notes.querySelector('a'), null);
  dialog.remove();
  await wait(0);
  assert.equal(location.pathname, '/exams/999');
});

for (const [browser, vendor] of [['Chrome', 'Google Inc.'], ['Firefox', ''], ['Mac Safari', 'Apple Computer, Inc.']]) {
  test(`${browser} exposes separate copy, Google Calendar and .ics actions without a menu`, async t => {
    let copied;
    const dom = createExtensionPage({ vendor, clipboardWrite: async value => { copied = value; } });
    closeExtensionPage(t, dom);
    const { window } = dom;
    const { dialog, footer } = addDialog(window.document);
    footer.innerHTML = '<button>Close</button><button>Subscribe</button>';
    const [close, subscribe] = footer.children;
    const clicks = [];
    for (const control of [close, subscribe]) {
      control.addEventListener('click', () => clicks.push(control.textContent));
    }
    const event = { id: 84, kind: 'event', name: 'Evening', location: 'Lab 1', description: 'Bring notes.',
      beginAt: '2026-12-17T17:00:00+01:00', endAt: '2026-12-17T19:00:00+01:00' };
    window.addCalendarButton(event, dialog);
    const { copy, google, download } = assertDesktopActions(footer);
    assert.equal(footer.children.length, 3);
    assert.equal(footer.children[1], close);
    assert.equal(footer.children[2], subscribe);
    const calendar = new URL(google.href);
    assert.equal(calendar.origin, 'https://calendar.google.com');
    assert.equal(calendar.searchParams.get('dates'), '20261217T160000Z/20261217T180000Z');
    assert.equal(google.target, '_blank');
    assert.equal(google.hasAttribute('download'), false);
    assert.equal(download.protocol, 'blob:');
    const blob = window.files.get(download.href);
    assert.match(blob.type, /^text\/calendar/);
    const ics = (await blob.text()).replace(/\r\n /g, '');
    assert.equal(ics.match(/^BEGIN:VEVENT\r?$/gm).length, 1);
    assert.ok(ics.includes('DTSTART:20261217T160000Z\r\nDTEND:20261217T180000Z'));
    assert.ok(ics.includes('URL:https://profile.intra.42.fr/events/84\r\n'));
    assert.ok(ics.includes('SUMMARY:Evening\r\n'));
    assert.ok(ics.includes('LOCATION:Lab 1\r\n'));
    assert.ok(ics.includes('DESCRIPTION:Bring notes.\\n\\nSee Detail: https://profile.intra.42.fr/events/84\r\n'));

    for (const link of [download, google]) {
      link.addEventListener('click', event => {
        event.preventDefault();
        clicks.push(link.getAttribute('aria-label'));
      });
    }
    download.click();
    assert.deepEqual(clicks, ['Download .ics']);
    google.click();
    assert.deepEqual(clicks, ['Download .ics', 'Add to Google Calendar']);
    assert.equal(copied, undefined);
    copy.click();
    await wait(0);
    assert.equal(copied, 'https://profile.intra.42.fr/events/84');
    assert.ok(window.files.has(download.href));
    close.click();
    subscribe.click();
    assert.deepEqual(clicks, ['Download .ics', 'Add to Google Calendar', 'Close', 'Subscribe']);
    dialog.remove();
    await wait(0);
    assert.equal(window.files.size, 0);
  });
}

test('invalid, missing or non-increasing times disable both desktop exports but keep copy', async t => {
  const dom = createExtensionPage();
  closeExtensionPage(t, dom);
  const { window } = dom;
  const { dialog, footer } = addDialog(window.document);
  const start = '2026-12-17T17:00:00Z';
  window.addCalendarButton({ id: 84, name: 'Evening', beginAt: start, endAt: '2026-12-17T18:00:00Z' }, dialog);
  assert.ok(footer.querySelector('a[download]'));
  for (const [beginAt, endAt] of [['invalid', start], [undefined, start], [start, undefined], [start, start],
    ['0', start], ['2026-12', start], ['2026-12-17', start], ['2026-02-29T13:00Z', start],
    ['2026-12-15T24:00:00Z', start], ['2026-12-17T17:00:00.001Z', '2026-12-17T17:00:00.002Z'],
    [start, '2026-12-17T16:00:00Z']]) {
    window.addCalendarButton({ id: 84, name: 'Evening', beginAt, endAt }, dialog);
    await wait(0);
    assert.equal(footer.querySelector('a[download], a[href^="blob:"], a[aria-label="Download .ics"]'), null);
    assert.equal(footer.querySelector('a[href^="https://calendar.google.com"]'), null);
    assert.equal(window.files.size, 0);
    assert.ok(footer.querySelector('button[aria-label="Copy permalink"]'));
  }
});

test('touch titles keep the current tab and leave the agenda URL in its Back entry', (t) => {
  const url = 'https://profile-v3.intra.42.fr/?tab=agenda#today';
  const dom = createExtensionPage({ url, touch: true });
  closeExtensionPage(t, dom);
  const { window } = dom;
  window.history.replaceState({ list: true }, '', url);
  const { dialog, heading } = addDialog(window.document);
  window.addCalendarButton({ id: 123, kind: 'exam', name: 'Student Exam',
    beginAt: '2026-12-17T13:00:00', endAt: '2026-12-17T14:00:00' }, dialog);
  const link = heading.querySelector('a');
  assert.equal(link.href, 'https://profile.intra.42.fr/exams/123');
  assert.equal(link.target, '_self');
  // Suppress jsdom navigation after the extension handles the event.
  link.addEventListener('click', e => e.preventDefault());
  link.dispatchEvent(new window.MouseEvent('click', { metaKey: true, cancelable: true }));
  assert.equal(window.location.pathname, '/exams/123');
  link.click();
  assert.equal(window.location.href, url);
  assert.deepEqual(window.history.state, { list: true });
  let dismissed = 0;
  dialog.addEventListener('keydown', e => { if (e.key === 'Escape') dismissed++; });
  window.dispatchEvent(new window.PageTransitionEvent('pageshow', { persisted: true }));
  window.dispatchEvent(new window.PageTransitionEvent('pageshow', { persisted: true }));
  assert.equal(dismissed, 1);
});

test('the production MAIN-world script leaves page globals intact and idle pages have no timers', async (t) => {
  const pageFunction = () => 'page';
  let timers = 0;
  const page = createExtensionPage({
    source: extensionSource,
    html: '<!doctype html><div class="App"></div>',
    beforeLoad(window) {
      window.convertDate = pageFunction;
      window.setInterval = window.setTimeout = () => ++timers;
    }
  });
  const { window } = page;
  closeExtensionPage(t, page);
  await wait(0);
  assert.equal(window.convertDate, pageFunction);
  assert.equal(window.waitForEventDialog, undefined);
  assert.equal(window.addCalendarButton, undefined);
  assert.equal(timers, 0);
});

test('touch users can swap day, local clock and dialog range labels without opening the event', async (t) => {
  const dom = createExtensionPage({
    touch: true,
    html: `<!doctype html><div class="App"><div class="clear-both">
      <div class="w-20 pt-2 pb-4 flex-shrink-0"><span class="day">17</span></div>
      <div><div><div><button aria-haspopup="dialog"><span>Details</span></button></div></div></div>
    </div></div>`
  });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const card = document.querySelector('.clear-both');
  const event = { id: '84', name: 'Evening', beginAt: '2026-12-17T17:00:00', endAt: '2026-12-17T19:00:00' };
  card.unrelated = 'first enumerable property';
  card.__reactProps$test = {};
  card.__reactFiber$test = eventProps(event);
  let bubbled = 0;
  card.addEventListener('click', () => ++bubbled);
  const options = { hour: '2-digit', minute: '2-digit' };
  const time = new Intl.DateTimeFormat(undefined, options);
  const alternate = new Intl.DateTimeFormat(undefined, {
    ...options, hourCycle: time.resolvedOptions().hour12 ? 'h23' : 'h12'
  });
  const start = new Date(event.beginAt + 'Z');
  const end = new Date(event.endAt + 'Z');
  await waitFor(() => card.querySelector('.font-bold button'));
  assertToggle(card.querySelector('.day'), 'D-1', '17', true);
  assertToggle(card.querySelector('.font-bold'), time.format(start), alternate.format(start), true);
  assert.equal(bubbled, 0);

  card.querySelector('[aria-haspopup] span').click();
  const { dateLine, footer } = addDialog(document, { title: event.name });
  await waitFor(() => dateLine.querySelector('strong button'));
  assertToggle(dateLine.querySelector('strong'),
    `${time.format(start)}–${time.format(end)}`, `${alternate.format(start)}–${alternate.format(end)}`, true);
  const actions = footer.querySelector('.event-actions-42events');
  assert.equal(footer.style.flexWrap, '');
  const toggle = actions.querySelector(':scope > button');
  assert.equal(toggle.style.minHeight, '44px');
  assert.equal(toggle.style.minWidth, '44px');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(dom.window.location.pathname, '/events/84');
});

test('one mobile picker preserves original dialog controls and dismisses without closing the dialog', (t) => {
  const dom = createExtensionPage({ touch: true });
  closeExtensionPage(t, dom);
  const { window } = dom;
  const { dialog, footer } = addDialog(window.document);
  dialog.style.cssText = 'position:fixed;top:40px;max-height:none';
  footer.style.cssText = 'display:flex;justify-content:flex-end';
  footer.innerHTML = '<button>Close</button><button>Subscribe</button>';
  const [close, subscribe] = footer.children;
  const originals = footer.innerHTML;
  const layout = footer.style.cssText;
  let clicked = 0;
  subscribe.addEventListener('click', () => ++clicked);
  const event = { id: '84', name: 'Evening', beginAt: '2026-12-17T17:00:00', endAt: '2026-12-17T19:00:00' };
  window.addCalendarButton(event, dialog);
  window.addCalendarButton(event, dialog);
  assert.equal(footer.style.cssText, layout);
  assert.equal(footer.children.length, 3);
  assert.equal(footer.children[1], close);
  assert.equal(footer.children[2], subscribe);
  assert.equal(close.outerHTML + subscribe.outerHTML, originals);
  const actions = footer.firstChild;
  assert.equal(actions.querySelectorAll(':scope > button').length, 1);
  const toggle = actions.querySelector('button');
  const group = actions.querySelector('[role=group]');
  assert.ok(group.hidden);
  toggle.click();
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(group.hidden, false);
  group.querySelector('button').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.ok(group.hidden);
  assert.equal(window.document.activeElement, toggle);
  toggle.click();
  close.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
  assert.ok(group.hidden);
  toggle.click();
  const calendar = group.querySelector('a');
  calendar.addEventListener('click', event => event.preventDefault());
  calendar.click();
  assert.ok(group.hidden);
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(dialog.style.overflowY, 'auto');
  subscribe.click();
  assert.equal(clicked, 1);
});

test('refreshes reused agenda columns and retries hydration even without a DOM change', async (t) => {
  const dom = createExtensionPage({
    touch: true,
    html: `<!doctype html><div class="clear-both">
      <div class="w-20 pt-2 pb-4 flex-shrink-0"><span class="day">16</span></div>
      <strong>First</strong>
    </div>`
  });
  closeExtensionPage(t, dom);
  const card = dom.window.document.querySelector('.clear-both');
  await wait(10);
  card.__reactFiber$test = eventProps({ beginAt: '2026-12-16T13:00:00' });
  await waitFor(() => card.querySelector('.font-bold button'));
  const day = card.querySelector('.day');
  assert.equal(day.textContent, 'Today');
  const firstTime = card.querySelector('.font-bold').textContent;
  card.__reactFiber$test = eventProps({ beginAt: '2026-12-19T15:00:00' });
  card.querySelector('strong').firstChild.data = 'Second';
  await waitFor(() => day.textContent === '19');
  assert.equal(day.textContent, '19');
  assert.notEqual(card.querySelector('.font-bold').textContent, firstTime);
  day.querySelector('button').click();
  await wait(0);
  assert.equal(day.textContent, 'D-3');
  assert.equal(card.querySelectorAll('.font-bold').length, 1);
});

test('detail pages update their Calendar link when SPA navigation reuses the markup', async (t) => {
  const dom = createExtensionPage();
  closeExtensionPage(t, dom);
  const { document, history } = dom.window;
  const link = () => document.getElementById('calendar-link-42events');
  history.pushState({}, '', '/events/1');
  document.body.innerHTML = `<h4>First</h4>
    <small>December 17, 2026 at 17:00 for 1 hour</small>
    <a href="/events_users">Subscribe</a>`;
  await waitFor(link);
  assert.equal(new URL(link().href).searchParams.get('text'), 'First');
  history.pushState({}, '', '/exams/2');
  document.querySelector('h4').firstChild.data = 'Second';
  document.querySelector('small').textContent = 'December 18, 2026 at 17:00 for 15 minutes';
  await waitFor(() => new URL(link().href).searchParams.get('text') === 'Second');
  assert.equal(new URL(link().href).searchParams.get('dates'), '20261218T160000Z/20261218T161500Z');
  assert.equal(document.querySelectorAll('#calendar-link-42events').length, 1);
  history.pushState({}, '', '/');
  document.querySelector('h4').textContent = 'Profile';
  await waitFor(() => !link());
});

test('only packaged demos use sample permalinks and leave the document URL alone', async (t) => {
  for (const url of ['file:///Demo/demo.html', 'safari-web-extension://app/demo.html', 'https://profile.intra.42.fr/demo.html']) {
    const dom = createExtensionPage({ url, html: '<!doctype html><html data-42events-demo><body></body></html>' });
    closeExtensionPage(t, dom);
    const { document, addCalendarButton, location } = dom.window;
    const { dialog, heading, footer } = addDialog(document);
    const realPage = url.startsWith('https:');
    const link = realPage ? 'https://profile.intra.42.fr/exams/1002' : 'https://example.org/#exams/1002';
    addCalendarButton({
      id: '1002', kind: 'exam', name: 'Sample', beginAt: '2026-12-17T13:00:00', endAt: '2026-12-17T14:00:00'
    }, dialog);
    assert.equal(heading.querySelector('a').href, link);
    assert.equal(location.href, realPage ? link : url);
    const calendar = new URL(footer.querySelector(realPage ? 'a[aria-label="Add to Google Calendar"]' : 'a').href);
    if (realPage) assert.ok(calendar.searchParams.get('details').endsWith(link));
    else assert.equal(calendar.protocol, 'blob:');
  }
});

test('history restrictions do not block mobile calendar or copy actions', async (t) => {
  let copied;
  const dom = createExtensionPage({ touch: true, clipboardWrite: async value => { copied = value; } });
  closeExtensionPage(t, dom);
  const { document, history, location, addCalendarButton } = dom.window;
  history.replaceState = () => { throw new dom.window.DOMException('Rate limit', 'SecurityError'); };
  const { dialog, footer } = addDialog(document);
  addCalendarButton({
    id: '84', kind: 'event', name: 'Evening', beginAt: '2026-12-17T17:00:00', endAt: '2026-12-17T19:00:00'
  }, dialog);
  assert.equal(location.pathname, '/');
  assert.equal(new URL(footer.querySelector('a').href).protocol, 'blob:');
  footer.querySelector('button').click();
  footer.querySelector('button[aria-label="Copy permalink"]').click();
  await wait(0);
  assert.equal(copied, 'https://profile.intra.42.fr/events/84');
});

test('mobile calendar notes show a short excerpt and the original link, preserving Unicode', t => {
  const dom = createExtensionPage({ touch: true });
  closeExtensionPage(t, dom);
  const { calendarNotes } = dom.window;
  const url = 'https://profile.intra.42.fr/events/84';
  const text = '한'.repeat(199) + '📆';
  assert.equal(calendarNotes('', url), 'See Detail: ' + url);
  assert.equal(calendarNotes('Short\r\nnote', url), 'Short\nnote\n\nSee Detail: ' + url);
  assert.equal(calendarNotes(text, url), text + '\n\nSee Detail: ' + url);
  assert.equal(calendarNotes(text + 'rest', url), text + '…\n\nSee Detail: ' + url);
});

test('Safari opens one inline, folded UTC iCalendar event and releases the file when closed', async t => {
  const dom = createExtensionPage({ touch: true });
  closeExtensionPage(t, dom);
  const { window } = dom;
  const { dialog, footer } = addDialog(window.document);
  const event = {
    id: '84', kind: 'exam', name: 'Seminar, room; 1\\2\r\nBEGIN:VEVENT',
    location: 'Lab, West', description: '🌐'.repeat(200) + 'hidden tail',
    beginAt: '2026-12-17T17:00:00+01:00', endAt: '2026-12-17T19:00:00+01:00'
  };
  window.addCalendarButton(event, dialog);
  const link = footer.querySelector('a');
  assert.equal(link.getAttribute('aria-label'), 'Add to Calendar');
  assert.equal(link.hasAttribute('download'), false);
  assert.ok(!footer.innerHTML.includes('google.com'));
  const blob = window.files.get(link.href);
  assert.equal(blob.type, 'text/calendar;charset=utf-8');
  const raw = await blob.text();
  assert.ok(raw.endsWith('END:VCALENDAR\r\n'));
  assert.ok(raw.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  const ics = raw.replace(/\r\n /g, '');
  assert.equal(ics.match(/^BEGIN:VEVENT\r?$/gm).length, 1);
  assert.match(ics, /DTSTART:20261217T160000Z\r\nDTEND:20261217T180000Z/);
  assert.ok(ics.includes('SUMMARY:Seminar\\, room\\; 1\\\\2\\nBEGIN:VEVENT\r\n'));
  assert.ok(ics.includes('LOCATION:Lab\\, West\r\n'));
  const url = 'https://profile.intra.42.fr/exams/84';
  assert.ok(ics.includes('DESCRIPTION:' + '🌐'.repeat(200) + '…\\n\\nSee Detail: ' + url + '\r\nURL:' + url));
  assert.ok(!ics.includes('hidden tail'));
  dialog.remove();
  await wait(0);
  assert.equal(window.files.size, 0);
});

test('the mobile sidebar accepts date taps only on the empty strip over an added label', async t => {
  const dom = createExtensionPage({ touch: true, html:
    '<div class="fixed top-0 flex flex-col items-center z-50 w-20"><button>Menu</button></div>' +
    '<div class="clear-both"><div class="w-20 pt-2 pb-4 flex-shrink-0"><span>17</span></div></div>' });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const strip = document.querySelector('.fixed');
  const card = document.querySelector('.clear-both');
  card.__reactEventContext = eventProps({beginAt: '2026-12-17T13:00:00'});
  await waitFor(() => card.querySelector('button'));
  const button = card.querySelector('button');
  assert.equal(button.textContent, 'D-1');
  document.elementsFromPoint = () => [strip, button];
  strip.querySelector('button').click();
  assert.equal(button.textContent, 'D-1');
  strip.click();
  assert.equal(button.textContent, '17');
  const { dialog } = addDialog(document);
  strip.click();
  assert.equal(button.textContent, '17');
  dialog.remove();
  strip.click();
  assert.equal(button.textContent, 'D-1');
});

test('Safari reserves the entire footer after the calendar sheet expands the toolbar', t => {
  const dom = createExtensionPage({ touch: true });
  closeExtensionPage(t, dom);
  const { window } = dom;
  const { dialog, footer } = addDialog(window.document);
  dialog.style.cssText = 'display:grid;position:fixed;top:40px;max-height:none';
  const body = window.document.createElement('div');
  body.className = 'p-4 overflow-x-scroll max-h-96';
  footer.before(body, window.document.createElement('hr'));
  window.addCalendarButton({ id: 2, kind: 'event', name: 'Workshop',
    beginAt: '2026-12-17T13:00:00', endAt: '2026-12-17T14:00:00' }, dialog);
  assert.equal(body.style.minHeight, '0px');
  assert.equal(body.style.overflowY, 'auto');
  assert.equal(dialog.style.gridTemplateRows, 'max-content max-content minmax(0, 1fr) max-content max-content');
  assert.equal(footer.getAttribute('style'), null);
});

for (const [platform, device] of [
  ['Mobile', {touch: true}],
  ['Mac Safari', {vendor: 'Apple Computer, Inc.'}]
]) {
  test(platform + ' event and exam pages stay unchanged on a fresh load and SPA navigation', async t => {
    const page = '<h4>Workshop</h4><small>January 5, 2027 at 09:30 for 3 hours</small>' +
      '<p class="pb-6 break-words">Visit https://example.org/details</p>' +
      '<a href="/events_users">Subscribe</a>' +
      '<div class="border-b-2 border-legacy-main"><p>https://example.org/notice</p></div>' +
      '<div class="clear-both"><div class="w-20 pt-2 pb-4 flex-shrink-0"><span>5</span></div></div>';
    for (const host of ['profile.intra.42.fr', 'profile-v3.intra.42.fr']) {
      for (const path of ['/events/123?source=profile', '/exams/456#info']) {
        const url = 'https://' + host + path;
        const direct = createExtensionPage({ url, ...device, html: page, source: extensionSource });
        closeExtensionPage(t, direct);
        await wait(0);
        assert.equal(direct.window.__testObservers.length, 0);
        assert.equal(direct.window.document.body.innerHTML, page);
        const spa = createExtensionPage({ ...device, source: extensionSource, url: 'https://' + host + '/' });
        closeExtensionPage(t, spa);
        const { window } = spa;
        window.history.pushState({}, '', path);
        window.document.body.innerHTML = page;
        window.document.querySelector('.clear-both').__reactEventContext = eventProps({beginAt: '2027-01-05T08:30:00'});
        window.dispatchEvent(new window.PopStateEvent('popstate'));
        await wait(0);
        assert.equal(window.document.body.innerHTML, page);
        assert.equal(window.location.href, url);
        assert.equal(window.files.size, 0);
      }
    }
  });
}

test('restores interactive date labels when the page re-renders the same agenda entry', async t => {
  for (const touch of [false, true]) {
    const dom = createExtensionPage({
      touch,
      html: '<!doctype html><div class="clear-both"><div class="w-20 pt-2 pb-4 flex-shrink-0"><span class="day">17</span></div><strong>Event</strong></div>'
    });
    closeExtensionPage(t, dom);
    const card = dom.window.document.querySelector('.clear-both');
    card.__reactFiber$test = eventProps({ id: 84, name: 'Evening', beginAt: '2026-12-17T17:00:00Z' });
    const day = card.querySelector('.day');
    await waitFor(() => day.querySelector('button'));
    day.querySelector('button').click();
    assert.equal(day.textContent, '17');
    card.querySelector('strong').textContent = 'Same event refreshed';
    await wait(0);
    assert.equal(day.textContent, '17', 'unrelated render preserves selected format');
    const time = card.querySelector('.font-bold button');
    // React can write the original day into the same node, not replace the card.
    day.textContent = '17';
    await wait(0);
    assert.ok(day.querySelector('button'), 'day remains clickable after in-place refresh');
    assert.equal(day.textContent, 'D-1');
    assert.equal(card.querySelector('.font-bold button'), time, 'unchanged time control is retained');
    assert.equal(card.querySelectorAll('.font-bold').length, 1);
    day.querySelector('button').click();
    assert.equal(day.textContent, '17');
    assert.equal(card.querySelectorAll('.day button').length, 1);

    // Replacing only the date node also repairs the day without resetting time.
    const replacement = day.cloneNode(false);
    replacement.textContent = '17';
    day.replaceWith(replacement);
    await wait(0);
    assert.ok(replacement.querySelector('button'));
    assert.equal(replacement.textContent, 'D-1');
    assert.equal(card.querySelector('.font-bold button'), time);

    // If the page subsequently refreshes the time column, keep the already
    // selected date representation and restore a single time control.
    replacement.querySelector('button').click();
    const dayButton = replacement.querySelector('button');
    time.parentElement.textContent = 'Original time';
    await wait(0);
    assert.ok(card.querySelector('.font-bold button'));
    assert.notEqual(card.querySelector('.font-bold button'), time);
    assert.equal(replacement.querySelector('button'), dayButton);
    assert.equal(replacement.textContent, '17');
    assert.equal(card.querySelectorAll('.font-bold').length, 1);
  }
});

test('never treats a numeric time label as the missing day during an agenda refresh', async t => {
  const dom = createExtensionPage({
    html: '<!doctype html><div class="clear-both"><div class="w-20 pt-2 pb-4 flex-shrink-0"><span class="day">17</span></div></div>'
  });
  closeExtensionPage(t, dom);
  const card = dom.window.document.querySelector('.clear-both');
  card.__reactFiber$test = eventProps({ beginAt: '2026-12-17T17:00:00Z' });
  await waitFor(() => card.querySelector('.font-bold button'));
  const day = card.querySelector('.day');
  const time = card.querySelector('.font-bold');
  const original = time.textContent;

  // Bound observer feedback so a regression fails instead of starving the test runner.
  let updates = 0;
  const monitor = new dom.window.MutationObserver(() => {
    if (++updates > 4) {
      for (const observer of dom.window.__testObservers) observer.disconnect();
    }
  });
  monitor.observe(time, { childList: true });
  day.remove();
  time.textContent = '17';
  await wait(0);
  assert.ok(updates <= 2, 'the time should settle after one repair');
  assert.equal(time.textContent, original);
  assert.equal(card.querySelectorAll('button').length, 1);
  const button = time.querySelector('button');
  button.click();
  day.textContent = '17';
  time.before(day);
  await wait(0);
  assert.equal(day.textContent, 'D-1');
  assert.equal(time.querySelector('button'), button);
  assert.notEqual(time.textContent, original);
});

test('refreshes the local day and time when returning to the agenda in a different time zone', async t => {
  const previousZone = process.env.TZ;
  t.after(() => {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  });
  process.env.TZ = 'Europe/Berlin';
  const dom = createExtensionPage({
    html: '<!doctype html><div class="clear-both"><div class="w-20 pt-2 pb-4 flex-shrink-0"><span class="day">17</span></div></div>'
  });
  closeExtensionPage(t, dom);
  const { document, Event } = dom.window;
  const card = document.querySelector('.clear-both');
  const beginAt = '2026-12-17T17:00:00Z';
  card.__reactFiber$test = eventProps({ beginAt });
  await waitFor(() => card.querySelector('.font-bold button'));
  const day = card.querySelector('.day');
  const time = card.querySelector('.font-bold');
  for (const [timeZone, expectedDay] of [
    ['Europe/Berlin', 'D-1'], ['Europe/London', 'D-1'], ['Asia/Seoul', '18']
  ]) {
    process.env.TZ = timeZone;
    document.dispatchEvent(new Event('visibilitychange'));
    await wait(0);
    const format = new Intl.DateTimeFormat(undefined, { timeZone, hour: '2-digit', minute: '2-digit' });
    assert.equal(day.textContent, expectedDay);
    assert.equal(time.textContent, format.format(new Date(beginAt)), timeZone);
    assert.equal(card.querySelectorAll('.font-bold button').length, 1);
  }
});

test('legacy detail export uses a single visible event even when other metadata remains mounted', async t => {
  const dom = createExtensionPage({
    url: 'https://profile.intra.42.fr/events/2',
    html: `<section hidden><h4>Previous</h4><small>December 1, 2026 at 06:00 for 1 hour</small>
        <p class="pb-6 break-words">Archive</p><a href="/events_users">Subscribe</a></section>
      <aside><h4>News</h4><small>December 3, 2026 at 11:00</small></aside>
      <section><h4>Talk</h4><small>December 17, 2026 at 5:00 PM</small>
        <small aria-hidden="true">for 2 hours</small><small>for 1 hour, 30 minutes</small>
        <p class="pb-6 break-words">Bring notes</p>
        <div><a href="/events_users">Subscribe</a></div>
        <div style="display:none"><h4>Other</h4><small>for 3 days</small></div>
      </section>`
  });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const link = () => document.querySelector('#calendar-link-42events');
  await waitFor(link);
  const params = new URL(link().href).searchParams;
  assert.equal(params.get('text'), 'Talk');
  assert.equal(params.get('dates'), '20261217T160000Z/20261217T173000Z');
  assert.equal(params.get('details'), 'Bring notes');

  // The host can switch event panels without replacing their contents.
  const [previous, current] = document.querySelectorAll('section');
  previous.hidden = false;
  await waitFor(() => !link(), 500);
  current.hidden = true;
  await waitFor(link);
  assert.equal(new URL(link().href).searchParams.get('text'), 'Previous');
  assert.equal(document.querySelectorAll('#calendar-link-42events').length, 1);
});

test('legacy detail calendar survives changing or removing the subscription control', async t => {
  const dom = createExtensionPage({
    url: 'https://profile-v3.intra.42.fr/exams/1',
    html: `<article><h4>Exam</h4><small>December 17, 2026 at 09:00 for 1 hour</small>
      <p class="pb-6 break-words">Bring a card</p><a href="/events_users">Subscribe</a></article>`
  });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const link = () => document.querySelector('#calendar-link-42events');
  await waitFor(link);
  const original = link().href;
  const control = document.querySelector('a[href="/events_users"]');
  control.textContent = 'Unsubscribe';
  control.href = '/events_users/123';
  await wait(0);
  assert.equal(link()?.href, original);
  control.remove();
  await wait(0);
  assert.equal(link()?.href, original);
  document.querySelector('.pb-6').remove();
  await wait(0);
  const updated = new URL(link().href).searchParams;
  assert.equal(updated.get('text'), 'Exam');
  assert.equal(updated.get('dates'), '20261217T080000Z/20261217T090000Z');
  assert.equal(updated.get('details'), '');
  assert.equal(document.querySelectorAll('#calendar-link-42events').length, 1);
});

test('legacy detail preserves split durations and ignores unrelated metadata', async t => {
  const dom = createExtensionPage({ url: 'https://profile.intra.42.fr/events/2' });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  for (const [parts, end] of [
    [['for 1 hour', 'and 30 minutes'], '173000'],
    [['for', '45 minutes'], '164500'],
    [['for 1 hour,', '30 minutes'], '173000'],
    [['Duration: 45 minutes'], '164500'],
    [['for 1 hour', 'and 5 seconds'], null],
    [['for 1 hour', 'for 2 hours'], null]
  ]) {
    document.body.innerHTML = '<h4>Talk</h4><small>December 17, 2026 at 17:00</small>' +
      parts.map(part => '<small>' + part + '</small>').join('') +
      '<small>42 Berlin</small><small>Seats for students only</small><a href="/events_users">Join</a>';
    await wait(0);
    const link = document.querySelector('#calendar-link-42events');
    assert.equal(link && new URL(link.href).searchParams.get('dates'),
      end && '20261217T160000Z/20261217T' + end + 'Z', parts.join(' / '));
  }
});

test('legacy detail keeps the visible description across subscription layouts', async t => {
  const dom = createExtensionPage({
    url: 'https://profile.intra.42.fr/events/2',
    html: '<main><section><header><h4><span hidden>Old</span>Talk</h4>' +
      '<small>December 17, 2026 at 17:00 for 1 hour<span aria-hidden="true"> and 30 minutes</span></small>' +
      '<a href="/events_users">Subscribe</a></header>' +
      '<p class="pb-6 break-words"><span style="display:none">Old</span>Bring notes</p></section>' +
      '<section id="controls"></section></main>'
  });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const control = document.querySelector('a');
  for (const parent of [control.parentElement, document.getElementById('controls'), null]) {
    if (parent) parent.append(control);
    else control.remove();
    await wait(0);
    const link = document.querySelector('#calendar-link-42events');
    if (parent) assert.equal(link.nextElementSibling, control);
    const params = new URL(link.href).searchParams;
    assert.equal(params.get('text'), 'Talk');
    assert.equal(params.get('details'), 'Bring notes');
    assert.equal(params.get('dates'), '20261217T160000Z/20261217T170000Z');
  }
});

test('legacy detail refuses to combine separate panels or select one by its remaining subscription', async t => {
  const dom = createExtensionPage({ url: 'https://profile.intra.42.fr/events/2' });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const date = '<small>December 17, 2026 at 17:00 for 1 hour</small>';
  for (const html of [
    '<article data-event-id="1"><h4>Old</h4>' + date + '</article>',
    '<article data-exam-id="2"><h4>Exam</h4>' + date + '</article>',
    '<section><h4>Old</h4></section><section>' + date + '</section>',
    '<article><h4>Old</h4>' + date + '</article><article><h4>New</h4>' + date + '<a href="/events_users">Join</a></article>',
    '<article><h4>Old</h4>' + date + '</article><article><h4>New</h4><a href="/events_users">Join</a></article>',
    '<div><h4>Old</h4><small hidden>Old date</small></div><div><h4 hidden>New</h4>' + date + '</div>'
  ]) {
    document.body.innerHTML = html;
    await wait(0);
    assert.equal(document.querySelector('#calendar-link-42events'), null, html);
  }
});

test('legacy location links survive nested changes, row replacement and subscription removal', async t => {
  const dom = createExtensionPage({
    url: 'https://profile.intra.42.fr/events/2',
    html: '<h4>Talk</h4><small>December 17, 2026 at 17:00 for 1 hour</small>' +
      '<div class="meta"><span>Room 7</span></div><p class="pb-6 break-words">Bring notes</p>' +
      '<a href="/events_users">Subscribe</a>'
  });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const location = () => document.querySelector('.meta a')?.pathname;
  await waitFor(() => document.querySelector('#calendar-link-42events'));
  document.querySelector('.meta span').firstChild.data = 'https://example.org/first';
  await waitFor(() => location() === '/first');
  document.querySelector('.meta').outerHTML = '<div class="meta">https://example.org/second</div>';
  await waitFor(() => location() === '/second');
  document.querySelector('[href="/events_users"]').remove();
  await wait(0);
  document.querySelector('.meta').textContent = 'https://example.org/third';
  await waitFor(() => location() === '/third');
  assert.equal(document.querySelectorAll('#calendar-link-42events').length, 1);
});

test('legacy parser handles AM/PM and complete day, hour and minute durations', t => {
  const dom = createExtensionPage();
  closeExtensionPage(t, dom);
  const parse = dom.window.parseDateAndDuration;
  for (const [clock, utc, duration, minutes] of [
    ['12:00 AM', '2026-12-16T23:00:00.000Z', 'for 2 days', 2880],
    ['12:00 pm', '2026-12-17T11:00:00.000Z', 'for 1 hour, 30 minutes', 90],
    ['5:00 PM', '2026-12-17T16:00:00.000Z', 'for about 1 day, 2 hours and 3 minutes', 1563]
  ]) {
    const times = parse('December 17, 2026 at ' + clock, duration);
    assert.equal(times.startDate.toISOString(), utc);
    assert.equal((times.endDate - times.startDate) / 60000, minutes);
  }
});

test('legacy parser refuses impossible or ambiguous wall times and incomplete duration parses', t => {
  const dom = createExtensionPage();
  closeExtensionPage(t, dom);
  const parse = dom.window.parseDateAndDuration;
  for (const date of [
    'February 31, 2026 at 10:00', 'March 29, 2026 at 02:30', 'October 25, 2026 at 02:30',
    'August 20, 2026 at 24:00', 'August 20, 2026 at 13:15 PM', 'August 20, 2026 at 09:60'
  ]) assert.equal(parse(date, 'for 1 hour'), null, date);
  for (const duration of ['for 2 weeks', 'for 1 hour and a half', 'for 30 minutes 5 seconds', 'for 0 minutes']) {
    assert.equal(parse('December 17, 2026 at 17:00', duration), null, duration);
  }
});

function exam(id, overrides = {}) {
  return {
    id, kind: 'exam', name: 'Student Exam', location: 'Room ' + id,
    beginAt: `2026-12-1${id + 6}T13:00:00Z`, endAt: `2026-12-1${id + 6}T15:00:00Z`, ...overrides
  };
}

function examCard(document, event) {
  const card = document.createElement('div');
  card.className = 'clear-both';
  card.innerHTML = '<div class="w-20 pt-2 pb-4 flex-shrink-0"><span class="day">17</span></div>' +
    '<span class="absolute uppercase"></span><button aria-haspopup="dialog">Student Exam</button>';
  card.__reactFiber$test = eventProps(event);
  document.body.append(card);
  return card;
}

test('reused React host node follows both committed branches for the card, URL, Google and ICS', async t => {
  const dom = createExtensionPage({ source: extensionSource });
  closeExtensionPage(t, dom);
  const { document, files } = dom.window;
  const card = examCard(document, exam(1));
  const first = card.__reactFiber$test;
  const second = eventProps(exam(2));
  const root = {};
  first.alternate = second;
  second.alternate = first;
  first.return = { stateNode: root, child: first };
  second.return = { stateNode: root, child: second };
  first.return.alternate = second.return;
  second.return.alternate = first.return;

  for (const [id, branch, expected] of [[1, first, 'D-1'], [2, second, '18'], [1, first, 'D-1']]) {
    root.current = branch.return;
    card.querySelector('.day').textContent = String(16 + id);
    await waitFor(() => card.querySelector('.day button')?.textContent === expected);
    card.querySelector('[aria-haspopup]').click();
    const { dialog, heading, footer } = addDialog(document, { title: 'Student Exam' });
    await waitFor(() => footer.querySelector('a[download]'));
    assert.equal(heading.querySelector('a').pathname, '/exams/' + id);
    const { google, download } = assertDesktopExam(footer);
    assert.equal(google.get('location'), 'Room ' + id);
    assert.equal(google.get('dates'), `2026121${id + 6}T130000Z/2026121${id + 6}T150000Z`);
    assert.ok((await files.get(download.href).text()).includes('LOCATION:Room ' + id + '\r\n'));
    dialog.remove();
    await wait(0);
    assert.equal(files.size, 0);
  }
  root.current = null;
  card.querySelector('[aria-haspopup]').textContent = 'New render';
  await wait(0);
  assert.equal(card.querySelector('.font-bold'), null);
});

function assertDesktopExam(footer) {
  const link = footer.querySelector('a[aria-label="Add to Google Calendar"]');
  const download = footer.querySelector('a[download]');
  assert.ok(link && download);
  return { google: new URL(link.href).searchParams, download };
}

test('a late same-title response cannot reuse the selected exam actions in the same dialog', async t => {
  const dom = createExtensionPage({ source: extensionSource });
  closeExtensionPage(t, dom);
  const { document, files, location } = dom.window;
  examCard(document, exam(1)).querySelector('[aria-haspopup]').click();
  examCard(document, exam(2)).querySelector('[aria-haspopup]').click();
  const { dialog, footer } = addDialog(document, { title: 'Student Exam' });
  footer.insertAdjacentHTML('beforebegin', '<p class="location">Room 2</p>');
  await waitFor(() => footer.querySelector('a[download]'));
  assert.equal(assertDesktopExam(footer).google.get('location'), 'Room 2');
  assert.equal(location.pathname, '/exams/2');

  dialog.innerHTML = '<h4>Student Exam</h4><p class="location">Room 1</p>' +
    '<div class="justify-end"><button>Close</button></div>';
  await wait(0);
  assert.ok(!dialog.querySelector('.event-actions-42events, h4 a, .event-alternate-42events'));
  assert.equal(dialog.querySelector('button').textContent, 'Close');
  assert.equal(files.size, 0);
  assert.equal(location.pathname, '/');
});

test('a replacement trigger on the same card keeps an open exam in sync after rescheduling', async t => {
  const dom = createExtensionPage({ source: extensionSource });
  closeExtensionPage(t, dom);
  const { document, files } = dom.window;
  const card = examCard(document, exam(1));
  const trigger = card.querySelector('[aria-haspopup]');
  trigger.click();
  const { dialog, footer, dateLine } = addDialog(document, { title: 'Student Exam' });
  dialog.dataset.examId = '1';
  await waitFor(() => footer.querySelector('a[download]'));
  const oldFile = footer.querySelector('a[download]').href;
  const oldRange = dateLine.textContent;

  card.__reactFiber$test = eventProps(exam(1, { location: 'Studio', beginAt: '2026-12-17T14:00:00Z' }));
  trigger.replaceWith(trigger.cloneNode(true));
  await wait(0);
  const { google, download } = assertDesktopExam(footer);
  assert.equal(google.get('location'), 'Studio');
  assert.equal(google.get('dates'), '20261217T140000Z/20261217T150000Z');
  assert.notEqual(dateLine.textContent, oldRange);
  assert.ok((await files.get(download.href).text()).includes('DTSTART:20261217T140000Z'));
  assert.ok(!files.has(oldFile));
  assert.equal(files.size, 1);
});

test('a changed exam ID invalidates old exports even while the dialog has no heading', async t => {
  const dom = createExtensionPage({ source: extensionSource });
  closeExtensionPage(t, dom);
  const { document, files, location } = dom.window;
  examCard(document, exam(1)).querySelector('[aria-haspopup]').click();
  const { dialog, heading, footer } = addDialog(document, { title: 'Student Exam' });
  dialog.dataset.examId = '1';
  await waitFor(() => footer.querySelector('a[download]'));
  assert.equal(location.pathname, '/exams/1');
  heading.remove();
  dialog.dataset.examId = '2';
  await wait(0);
  assert.ok(!dialog.querySelector('.event-actions-42events, .event-alternate-42events'));
  assert.equal(files.size, 0);
  assert.equal(location.pathname, '/');
});

test('overlapping same-title requests wait for independent evidence of the selected exam', async t => {
  const dom = createExtensionPage({ source: extensionSource });
  closeExtensionPage(t, dom);
  const { document, location } = dom.window;
  const first = examCard(document, exam(1));
  const second = examCard(document, exam(2));
  first.querySelector('[aria-haspopup]').click();
  second.querySelector('[aria-haspopup]').click();
  const late = addDialog(document, { title: 'Student Exam' });
  await wait(160);
  assert.equal(late.footer.querySelector('a'), null);
  assert.equal(location.pathname, '/');
  late.dialog.dataset.examId = '1';
  const selected = addDialog(document, { title: 'Student Exam' });
  const room = document.createElement('p');
  room.textContent = 'Room 2';
  selected.footer.before(room);
  await waitFor(() => selected.footer.querySelector('a[download]'));
  assert.equal(location.pathname, '/exams/2');
  assert.equal(late.footer.querySelector('a'), null);
  assert.equal(assertDesktopExam(selected.footer).google.get('location'), 'Room 2');
});

test('Intra reuses the centered white date line for the full exam range and restores it on close', async t => {
  const dom = createExtensionPage({ source: extensionSource, vendor: 'Apple Computer, Inc.' });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  examCard(document, exam(1, {
    beginAt: '2027-01-07T13:00:31Z', endAt: '2027-01-07T16:00:31Z'
  })).querySelector('[aria-haspopup]').click();
  const { dialog, heading, dateLine } = addDialog(document, { title: 'Student Exam' });
  heading.className = 'text-center uppercase text-white text-xl';
  dateLine.removeAttribute('data-event-date');
  dateLine.className = 'text-center text-white text-xs';
  const original = 'Thursday, 7 January 2027 at 14:00';
  dateLine.textContent = original;
  const originalNode = dateLine.firstChild;
  await waitFor(() => dialog.querySelector('strong button'));
  assert.equal(heading.nextElementSibling, dateLine);
  assert.equal(dateLine.className, 'text-center text-white text-xs');
  assert.equal(dialog.querySelector('.event-time-42events'), null);
  assert.ok(!dialog.textContent.includes(original));
  const toggle = dateLine.querySelector('strong button');
  const primary = toggle.textContent;
  toggle.click();
  await wait(0);
  assert.notEqual(toggle.textContent, primary);
  assert.equal(dateLine.querySelector('strong button'), toggle);
  dialog.dataset.state = 'closed';
  await waitFor(() => !dateLine.querySelector('button'));
  assert.equal(dateLine.firstChild, originalNode);
  assert.equal(dateLine.textContent, original);
});

test('a late Intra date replaces the temporary centered line without overwriting a notice', async t => {
  const dom = createExtensionPage({ source: extensionSource, touch: true });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  examCard(document, exam(1)).querySelector('[aria-haspopup]').click();
  const { dialog, heading, dateLine: notice } = addDialog(document, { title: 'Student Exam' });
  heading.className = 'text-center text-white';
  notice.removeAttribute('data-event-date');
  notice.className = 'text-center text-white text-xs';
  notice.textContent = 'Bring a photo ID';
  await waitFor(() => dialog.querySelector('.event-time-42events'));
  const temporary = heading.nextElementSibling;
  assert.equal(temporary.querySelector('p').style.textAlign, 'center');
  assert.ok(temporary.querySelector('p').classList.contains('text-white'));
  const dateLine = notice.cloneNode(false);
  dateLine.textContent = 'Donnerstag, 17. Dezember 2026 um 14:00';
  temporary.after(dateLine);
  await waitFor(() => dateLine.querySelector('strong button'));
  assert.ok(!temporary.isConnected);
  assert.equal(dialog.querySelectorAll('strong button').length, 1);
  assert.equal(notice.textContent, 'Bring a photo ID');
});

test('missing date field preserves notices, Close and Subscribe through dialog updates', async t => {
  const dom = createExtensionPage({ source: extensionSource });
  closeExtensionPage(t, dom);
  const { document, files, location } = dom.window;
  examCard(document, exam(1)).querySelector('[aria-haspopup]').click();
  const { dialog, heading, dateLine, footer } = addDialog(document, { title: 'Student Exam' });
  dateLine.remove();
  footer.innerHTML = '<button>Close</button><button>Subscribe</button>';
  const [close, join] = footer.children;
  let joined = false;
  join.onclick = () => { joined = true; };
  await waitFor(() => footer.querySelector('a[download]'));
  const original = footer.querySelector('a[download]');
  const range = dialog.querySelector('strong button');
  range.click();
  const alternate = range.textContent;
  join.click();
  assert.ok(joined && close.isConnected);
  await wait(0);
  assert.equal(dialog.querySelector('strong button'), range);
  assert.equal(range.textContent, alternate);
  assert.equal(footer.querySelector('a[download]'), original);

  heading.textContent = 'Student Exam';
  const notice = document.createElement('p');
  notice.textContent = 'Do not forget your ID';
  dialog.querySelector('.event-time-42events').replaceWith(notice);
  footer.replaceChildren(close, join);
  await waitFor(() => footer.querySelector('a[download]'));
  assert.equal(notice.textContent, 'Do not forget your ID');
  assert.equal(heading.querySelector('a').pathname, '/exams/1');
  assert.equal(dialog.querySelectorAll('strong button').length, 1);
  assert.equal(dialog.querySelectorAll('.event-actions-42events').length, 1);
  assert.equal(files.size, 1);
  assert.ok(!files.has(original.href));
  dialog.dataset.examId = '2';
  await waitFor(() => !footer.querySelector('a[download]'));
  assert.equal(files.size, 0);
  assert.equal(heading.querySelector('a'), null);
  assert.equal(location.pathname, '/');
  assert.ok(close.isConnected && join.isConnected && notice.isConnected);
});

test('bad IDs never create history entries, copy actions or calendar links', async t => {
  const dom = createExtensionPage();
  closeExtensionPage(t, dom);
  const { addCalendarButton, document, location, files } = dom.window;
  const { dialog, heading, footer } = addDialog(document, { title: 'Student Exam' });
  for (const id of [null, undefined, ' ', 'undefined', 0, NaN, -1, '-1', '../123']) {
    addCalendarButton(exam(1, { id }), dialog);
    assert.equal(heading.querySelector('a'), null);
    assert.equal(footer.children.length, 0);
    assert.equal(location.pathname, '/');
    assert.equal(files.size, 0);
  }
});

for (const touch of [false, true]) {
  test(`Safari keeps up with agenda edits under a temporary URL (touch=${touch})`, async t => {
    const dom = createExtensionPage({
      touch, source: extensionSource, vendor: 'Apple Computer, Inc.',
      url: 'https://profile-v3.intra.42.fr/?tab=agenda#today'
    });
    closeExtensionPage(t, dom);
    const { document, location } = dom.window;
    const original = location.href;
    const card = examCard(document, exam(1));
    card.querySelector('[aria-haspopup]').click();
    const { dialog, footer } = addDialog(document, { title: 'Student Exam' });
    await waitFor(() => footer.querySelector('.event-actions-42events'));
    assert.equal(location.pathname, '/exams/1');
    card.querySelector('.w-20').innerHTML = '<span class="day">17</span>';
    card.querySelector('.absolute').textContent = 'Registered';
    await wait(0);
    dialog.hidden = true;
    await wait(0);
    assert.equal(location.href, original);
    assert.equal(card.querySelectorAll('.w-20 button').length, 2);
    assert.equal(card.querySelector('.absolute').textContent, '✅ Registered');
  });
}

test('Safari still owns the agenda entry after following a fragment and going Back', async t => {
  const url = 'https://profile-v3.intra.42.fr/?tab=agenda#today';
  const dom = createExtensionPage({ url, touch: true, source: extensionSource });
  closeExtensionPage(t, dom);
  const { document, history, location } = dom.window;
  history.replaceState({ tab: 'agenda' }, '', url);
  const card = examCard(document, exam(1));
  card.querySelector('[aria-haspopup]').click();
  const { dialog, footer } = addDialog(document, { title: 'Student Exam' });
  await waitFor(() => footer.querySelector('.event-actions-42events'));
  const temporary = location.href;
  assert.deepEqual(history.state, { tab: 'agenda' });
  location.hash = 'sample';
  await wait(20);
  history.back();
  await waitFor(() => location.href === temporary);
  dialog.remove();
  await wait(0);
  assert.equal(location.href, url);
  assert.deepEqual(history.state, { tab: 'agenda' });
  card.querySelector('.w-20').innerHTML = '<span class="day">17</span>';
  await waitFor(() => card.querySelectorAll('.w-20 button').length === 2);
});

test('a Safari retry leaves a new same-URL entry untouched and restores on Back', async t => {
  const dom = createExtensionPage({ vendor: 'Apple Computer, Inc.', source: extensionSource });
  closeExtensionPage(t, dom);
  const { document, history, location } = dom.window;
  examCard(document, exam(1)).querySelector('[aria-haspopup]').click();
  const { dialog, footer } = addDialog(document, { title: 'Student Exam' });
  await waitFor(() => footer.querySelector('a[download]'));
  const replace = history.replaceState.bind(history);
  history.replaceState = () => { throw new dom.window.DOMException('Rate limit', 'SecurityError'); };
  dialog.remove();
  await wait(0);
  history.replaceState = replace;
  history.pushState(null, '', '/exams/1');
  dom.window.dispatchEvent(new dom.window.PopStateEvent('popstate'));
  await wait(150);
  assert.equal(location.pathname, '/exams/1');
  assert.equal(history.state, null);
  history.back();
  await waitFor(() => location.pathname === '/');
  assert.equal(history.state, null);
});

test('Safari respects a real same-URL replacement while the agenda dialog closes', async t => {
  const dom = createExtensionPage({ vendor: 'Apple Computer, Inc.', source: extensionSource });
  closeExtensionPage(t, dom);
  const { document, history, location } = dom.window;
  examCard(document, exam(1)).querySelector('[aria-haspopup]').click();
  const { dialog, footer } = addDialog(document, { title: 'Student Exam' });
  await waitFor(() => footer.querySelector('a[download]'));
  history.replaceState({ page: 'detail' }, '', '/exams/1');
  dialog.remove();
  await wait(0);
  assert.equal(location.pathname, '/exams/1');
  assert.deepEqual(history.state, { page: 'detail' });
});

test('failed Safari restore cannot disable later actions or overwrite a later navigation', async t => {
  const dom = createExtensionPage({ vendor: 'Apple Computer, Inc.', source: extensionSource });
  closeExtensionPage(t, dom);
  const { document, history, location } = dom.window;
  const first = examCard(document, exam(1));
  first.querySelector('[aria-haspopup]').click();
  const shown = addDialog(document, { title: 'Student Exam' });
  await waitFor(() => shown.footer.querySelector('a[download]'));
  const replace = history.replaceState.bind(history);
  let blocked = true;
  history.replaceState = (...args) => {
    if (blocked) throw new dom.window.DOMException('Rate limit', 'SecurityError');
    return replace(...args);
  };
  shown.dialog.remove();
  await wait(0);
  assert.equal(location.pathname, '/exams/1');
  const second = examCard(document, exam(2));
  second.querySelector('[aria-haspopup]').click();
  const next = addDialog(document, { title: 'Student Exam' });
  await waitFor(() => next.footer.querySelector('a[download]'));
  assert.equal(next.heading.querySelector('a').pathname, '/exams/2');
  history.pushState({ actual: true }, '', '/other');
  blocked = false;
  next.dialog.remove();
  await wait(650);
  assert.equal(location.pathname, '/other');
  assert.equal(history.state.actual, true);
});

test('one visible agenda timer counts through a short DST day and stops after the last removal', async t => {
  let now = '2027-03-27T23:00:00Z'; // March 28, midnight CET
  const timers = new Map();
  let next = 0;
  const dom = createExtensionPage({ source: extensionSource, beforeLoad(w) {
    w.Date = class extends w.Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return Date.parse(now); }
    };
    w.setTimeout = (fn, delay) => { timers.set(++next, {fn, delay}); return next; };
    w.clearTimeout = id => timers.delete(id);
  } });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  await wait(0);
  assert.equal(timers.size, 0);
  const first = examCard(document, exam(1, { beginAt: '2027-03-29T13:00:00Z' }));
  const second = examCard(document, exam(2));
  await wait(0);
  assert.equal(timers.size, 1);
  assert.equal(first.querySelector('.day').textContent, 'D-1');
  const timer = [...timers.values()][0];
  assert.equal(timer.delay, 23 * 3600000);
  now = '2027-03-28T22:00:00Z';
  timer.fn();
  await wait(0);
  assert.equal(first.querySelector('.day').textContent, 'Today');
  assert.equal(timers.size, 1);
  first.remove();
  second.remove();
  await wait(0);
  assert.equal(timers.size, 0);
});

test('incomplete card reuse removes stale controls and later accepts a valid start again', async t => {
  const dom = createExtensionPage({ source: extensionSource });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const card = examCard(document, exam(1));
  const column = card.querySelector('.w-20');
  column.insertAdjacentHTML('beforeend', '<span class="weekday"></span><span class="month"></span>');
  await waitFor(() => card.querySelector('.font-bold button'));
  assert.ok(column.querySelector('.month').textContent);
  card.__reactFiber$test = eventProps(exam(2, { beginAt: null }));
  card.querySelector('[aria-haspopup]').textContent = 'Another exam';
  await wait(0);
  assert.equal(card.querySelector('.font-bold'), null);
  assert.equal(card.querySelector('.day button'), null);
  assert.equal(column.textContent, '');
  card.__reactFiber$test = eventProps(exam(2));
  card.querySelector('[aria-haspopup]').textContent = 'Ready';
  await waitFor(() => card.querySelector('.day button')?.textContent === '18');
  assert.equal(card.querySelectorAll('.font-bold').length, 1);
  assert.ok(column.querySelector('.month').textContent);
});

test('unrelated DOM mutations skip text walks and hidden dialogs stay intact until shown', async t => {
  const dom = createExtensionPage({
    source: extensionSource,
    html: '<aside>0</aside><div class="border-b-2 border-legacy-main"><p>Notice</p></div>' +
      '<div role="dialog">Visible</div><div hidden><div role="dialog">https://example.org/hidden</div></div>'
  });
  closeExtensionPage(t, dom);
  const { document, NodeFilter } = dom.window;
  await wait(0);
  const wrapper = document.querySelector('[hidden]');
  assert.equal(wrapper.querySelector('a'), null);
  const walks = [];
  const original = document.createTreeWalker.bind(document);
  document.createTreeWalker = (root, kind, filter) => {
    if (kind === NodeFilter.SHOW_TEXT) walks.push(root);
    return original(root, kind, filter);
  };
  const counter = document.querySelector('aside').firstChild;
  for (let i = 1; i <= 5; i++) {
    counter.data = String(i);
    await wait(0);
  }
  assert.equal(walks.length, 0);
  wrapper.hidden = false;
  await waitFor(() => wrapper.querySelector('a'));
  assert.ok(walks.every(root => wrapper.contains(root)));
  const notice = document.querySelector('.border-b-2 p');
  notice.firstChild.data = 'Updated https://example.org/news';
  await waitFor(() => notice.querySelector('a')?.pathname === '/news');
});

test('local weekday, month and open dialog stay in sync when a trip crosses New Year', async t => {
  const prior = process.env.TZ;
  t.after(() => {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  });
  process.env.TZ = 'Europe/Berlin';
  const dom = createExtensionPage({ source: extensionSource, vendor: 'Apple Computer, Inc.' });
  closeExtensionPage(t, dom);
  const { document, Event } = dom.window;
  const event = exam(1, { beginAt: '2026-12-31T21:00:00Z', endAt: '2026-12-31T21:45:00Z' });
  const card = examCard(document, event);
  const column = card.querySelector('.w-20');
  column.innerHTML = '<span class="weekday">Thu</span><span class="day">31</span><span class="month">December</span>';
  card.querySelector('[aria-haspopup]').click();
  const { dateLine, footer } = addDialog(document, { title: event.name });
  await waitFor(() => dateLine.querySelector('strong button'));
  const actions = footer.firstElementChild;
  for (const zone of ['Europe/Berlin', 'Asia/Seoul']) {
    process.env.TZ = zone;
    document.dispatchEvent(new Event('visibilitychange'));
    const date = new Date(event.beginAt);
    const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    assert.equal(column.querySelector('.weekday').textContent, date.toLocaleDateString(undefined, { weekday: 'short' }));
    assert.equal(column.querySelector('.month').textContent, date.toLocaleDateString(undefined, { month: 'long' }));
    assert.equal(column.querySelector('.day').textContent, String(date.getDate()));
    assert.equal(column.querySelector('.font-bold').textContent, time);
    assert.ok(dateLine.textContent.includes(time));
    assert.equal(footer.firstElementChild, actions);
  }
});

test('same exam rescheduled with its sheet open replaces old actions and revokes stale calendar files', async t => {
  const dom = createExtensionPage({ source: extensionSource });
  closeExtensionPage(t, dom);
  const { document, files } = dom.window;
  const event = exam(1);
  const card = examCard(document, event);
  card.querySelector('[aria-haspopup]').click();
  const { footer, dateLine } = addDialog(document, { title: event.name });
  await waitFor(() => footer.querySelector('a[download]'));
  const earlier = footer.querySelector('a[download]').href;
  const oldRange = dateLine.textContent;
  Object.assign(event, { location: 'Studio', beginAt: '2026-12-17T14:00:00Z' });
  card.querySelector('[aria-haspopup]').textContent = 'New start';
  await waitFor(() => dateLine.textContent !== oldRange);
  const { google, download } = assertDesktopExam(footer);
  assert.equal(google.get('location'), 'Studio');
  assert.equal(google.get('dates'), '20261217T140000Z/20261217T150000Z');
  assert.ok((await files.get(download.href).text()).includes('DTSTART:20261217T140000Z'));
  assert.ok(!files.has(earlier));
  assert.equal(files.size, 1);
});

test('a temporary history failure is retried and an invalid mobile interval keeps only Copy', async t => {
  const dom = createExtensionPage({ touch: true, source: extensionSource });
  closeExtensionPage(t, dom);
  const { document, history, location } = dom.window;
  const card = examCard(document, exam(1, { endAt: null }));
  card.querySelector('[aria-haspopup]').click();
  const { dialog, footer } = addDialog(document, { title: 'Student Exam' });
  await waitFor(() => footer.querySelector('[role="group"]'));
  assert.ok(footer.querySelector('button[aria-label="Copy permalink"]'));
  assert.equal(footer.querySelector('a'), null);
  const original = history.replaceState.bind(history);
  let calls = 0;
  history.replaceState = (...args) => {
    if (++calls === 1) throw new dom.window.DOMException('Rate limit', 'SecurityError');
    return original(...args);
  };
  dialog.remove();
  await waitFor(() => location.pathname === '/');
  assert.equal(calls, 2);
});

test('a date column reused for controls and a button next to the heading keep their original events', async t => {
  const dom = createExtensionPage({ source: extensionSource });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const card = examCard(document, exam(1));
  const day = card.querySelector('.day');
  await waitFor(() => day.querySelector('button'));
  const details = document.createElement('button');
  details.textContent = '17';
  let clicks = 0;
  details.onclick = () => clicks++;
  day.replaceChildren(details);
  const month = document.createElement('button');
  month.className = 'month';
  month.textContent = 'Show month';
  day.after(month);
  await wait(0);
  assert.equal(day.firstElementChild, details);
  assert.equal(month.textContent, 'Show month');
  details.click();
  card.querySelector('[aria-haspopup]').click();
  const { dateLine, footer } = addDialog(document, { title: 'Student Exam' });
  const button = document.createElement('button');
  button.className = 'range';
  button.textContent = 'Choose a time';
  button.onclick = () => clicks++;
  dateLine.replaceWith(button);
  await waitFor(() => footer.querySelector('a[download]'));
  assert.equal(button.textContent, 'Choose a time');
  button.click();
  const extra = document.createElement('button');
  extra.onclick = () => clicks++;
  const dialog = footer.closest('[role="dialog"]');
  dialog.querySelector('.event-time-42events p').append(extra);
  await wait(0);
  assert.ok(extra.isConnected);
  assert.equal(dialog.querySelectorAll('.event-time-42events').length, 1);
  extra.click();
  assert.equal(clicks, 3);
});

test('same-ID loading and partial footer updates restore all controls exactly once', async t => {
  const dom = createExtensionPage({ source: extensionSource });
  closeExtensionPage(t, dom);
  const { document, files, location } = dom.window;
  examCard(document, exam(1)).querySelector('[aria-haspopup]').click();
  const { dialog, heading, footer } = addDialog(document, { title: 'Student Exam' });
  dialog.dataset.examId = '1';
  await waitFor(() => footer.querySelector('a[download]'));
  heading.remove();
  await wait(0);
  assert.equal(files.size, 0);
  assert.equal(footer.querySelector('.event-actions-42events'), null);
  dialog.prepend(heading);
  await waitFor(() => footer.querySelector('a[download]'));
  footer.querySelector('a[download]').remove();
  await wait(0);
  assert.equal(location.pathname, '/exams/1');
  assert.equal(assertDesktopExam(footer).google.get('location'), 'Room 1');
  assert.equal(footer.querySelectorAll('.event-actions-42events').length, 1);
  assert.equal(files.size, 1);
});

test('context-only changes are rechecked on open and before a calendar export', async t => {
  const dom = createExtensionPage({ source: extensionSource });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const event = exam(1);
  const card = examCard(document, event);
  await waitFor(() => card.querySelector('.font-bold button'));
  const oldTime = card.querySelector('.font-bold').textContent;
  event.beginAt = '2026-12-17T14:00:00Z';
  card.querySelector('[aria-haspopup]').click();
  assert.notEqual(card.querySelector('.font-bold').textContent, oldTime);
  const { footer } = addDialog(document, { title: event.name });
  await waitFor(() => footer.querySelector('a[download]'));
  const beforeExport = card.querySelector('.font-bold').textContent;
  const dates = [];
  footer.addEventListener('click', e => {
    e.preventDefault();
    dates.push(new URL(e.target.href).searchParams.get('dates'));
  });
  event.beginAt = '2026-12-17T14:30:00Z';
  footer.querySelector('a[aria-label="Add to Google Calendar"]').click();
  assert.deepEqual(dates, ['20261217T143000Z/20261217T150000Z']);
  assert.notEqual(card.querySelector('.font-bold').textContent, beforeExport);
  event.id = 2;
  footer.querySelector('a[aria-label="Add to Google Calendar"]').click();
  assert.equal(dates.length, 1);
  assert.equal(footer.querySelector('a'), null);
});
