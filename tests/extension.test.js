const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const extensionSource = readFileSync(path.join(root, 'scripts/index.js'), 'utf8');
const fixedNow = '2026-12-16T12:00:00.000Z';

function createExtensionPage({ url = 'https://profile-v3.intra.42.fr/', html = '<!doctype html><html><body></body></html>', clipboardWrite = async () => {} } = {}) {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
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
  window.matchMedia = () => ({ matches: true, addListener() {}, removeListener() {} });
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    value: { writeText: clipboardWrite }
  });
  window.eval(extensionSource);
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
  dateLine.textContent = 'Original date';
  const footer = document.createElement('div');
  footer.className = 'justify-end';
  dialog.append(heading, dateLine, footer);
  document.body.append(dialog);
  return { dialog, heading, dateLine, footer };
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
  assert.equal(window.convertDate(new window.Date('2026-12-17T13:00:00.000Z')), '20261217T130000Z');
  assert.equal(window.convertDate('not a date'), '');
});

test('labels only local today and tomorrow and counts later dates across month and year rollover', (t) => {
  const dom = createExtensionPage();
  closeExtensionPage(t, dom);
  const label = dom.window.relativeEventDayLabel;
  const tooltip = dom.window.relativeEventDayTooltip;

  assert.equal(label(new dom.window.Date(2026, 11, 31, 23), new dom.window.Date(2026, 11, 31, 1)), 'Today');
  assert.equal(label(new dom.window.Date(2027, 0, 1, 0), new dom.window.Date(2026, 11, 31, 23)), 'D-1');
  assert.equal(label(new dom.window.Date(2027, 0, 2), new dom.window.Date(2026, 11, 31)), null);
  assert.equal(tooltip(new dom.window.Date(2027, 0, 2), new dom.window.Date(2026, 11, 31, 23)), 'D-2');
  assert.equal(tooltip(new dom.window.Date(2026, 11, 30), new dom.window.Date(2026, 11, 31)), null);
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
  assert.equal(dayLabel.textContent, 'D-1');
  assert.equal(dayLabel.title, '17');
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
    assert.equal(label.textContent, visible.format(start));
    assert.equal(label.title, alternate.format(start));
    assert.equal(document.querySelector('.day').title, 'D-3');

    const { dateLine } = addDialog(document);
    window.updateDialogTime(event);
    const range = dateLine.querySelector('strong');
    assert.equal(range.textContent, `${visible.format(start)}–${visible.format(end)}`);
    assert.equal(range.title, `${alternate.format(start)}–${alternate.format(end)}`);
  });
}

test('keeps dates after tomorrow numeric and puts their D-n countdown in the title', async (t) => {
  const dom = createExtensionPage({
    html: `<!doctype html><html><body>
      <div class="App"></div>
      <div class="clear-both">
        <div class="w-20 pt-2 pb-4 flex-shrink-0"><span class="day">19</span></div>
      </div>
    </body></html>`
  });
  closeExtensionPage(t, dom);
  const { document } = dom.window;
  const app = document.querySelector('.App');
  app.__reactEventContext = {};
  const reactKey = Object.keys(app)[0];
  document.querySelector('.clear-both')[reactKey] = eventProps({
    id: 'later-event',
    kind: 'event',
    name: 'Later event',
    beginAt: '2026-12-19T13:00:00'
  });

  await wait();

  const dayLabel = document.querySelector('.day');
  assert.equal(dayLabel.textContent, '19');
  assert.equal(dayLabel.title, 'D-3');
});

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
  assert.equal(dateLine.querySelector('strong').title,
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

  second.querySelector('button').click();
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
