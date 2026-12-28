const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const demo = path.join(root, 'safari/Demo');
const page = readFileSync(path.join(demo, 'demo.html'), 'utf8');

function loadDemo(t, url, now = new Date(2026, 11, 31, 12).getTime()) {
  const { window } = new JSDOM(page, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const { document } = window;
  const observers = [];
  window.MutationObserver = class extends window.MutationObserver {
    constructor(callback) {
      super(callback);
      observers.push(this);
    }
  };
  t.after(() => {
    for (const observer of observers) observer.disconnect();
    window.close();
  });

  // Exercise an actual local date rollover, independent of the test time zone.
  const NativeDate = window.Date;
  window.Date = class extends NativeDate {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
    static now() { return now; }
  };
  window.matchMedia = query => ({ matches: /coarse|reduced-motion/.test(query) });
  const clipboard = [];
  Object.defineProperty(window.navigator, 'clipboard', {
    value: { writeText: async value => clipboard.push(value) }
  });
  const previews = [];
  const files = new Map();
  if (window.location.protocol === 'file:') {
    window.webkit = {
      messageHandlers: { previewEvent: { postMessage: payload => previews.push(payload) } }
    };
  } else {
    window.URL.createObjectURL = blob => {
      const link = `blob:null/sample-${files.size}`;
      files.set(link, blob);
      return link;
    };
    window.URL.revokeObjectURL = link => files.delete(link);
  }

  // Same sibling scripts and order as the packaged WKWebView and extension.
  const scripts = [...document.scripts].map(script => script.getAttribute('src'));
  assert.deepEqual(scripts, ['demo.js', 'index.js']);
  assert.ok([...document.scripts].every(script => script.defer && !script.textContent));
  assert.equal(document.querySelector('link').getAttribute('href'), 'demo.css');
  assert.equal(document.querySelector('[src^="http"], [href^="http"]'), null);
  window.eval(readFileSync(path.join(demo, scripts[0]), 'utf8'));
  assert.equal(document.querySelector('.font-bold, .event-actions-42events'), null);
  window.eval(readFileSync(path.join(root, 'scripts', scripts[1]), 'utf8'));
  return { window, document, clipboard, previews, files, setNow(value) { now = value; } };
}

async function waitForElement(document, selector) {
  const deadline = Date.now() + 2000;
  while (!document.querySelector(selector) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const element = document.querySelector(selector);
  assert.ok(element, `Missing ${selector}`);
  return element;
}

for (const url of ['file:///Demo/demo.html', 'safari-web-extension://extension-id/demo.html']) {
  test(`shared script enhances the offline sample at ${url}`, async t => {
    const { window, document, clipboard, previews, files } = loadDemo(t, url);
    assert.doesNotMatch(page, /google/i);
    await waitForElement(document, '.day button');
    const cards = document.querySelectorAll('#agenda li');
    assert.equal(cards.length, 4);
    assert.deepEqual([...cards].map(row => row.querySelector('.day').textContent), ['8', '10', '10', '12']);
    assert.deepEqual([...cards].map(row => row.querySelector('.category').textContent),
      ['Exam', 'Exam', 'Workshop', 'Talk']);
    assert.equal(cards[0].querySelector('strong').textContent, 'Student Exam');
    assert.equal(cards[0].querySelector('.month').textContent, 'January');
    const date = cards[2].querySelector('.day button');
    date.click();
    assert.equal(date.textContent, 'D-10');
    const time = cards[0].querySelector('.font-bold button');
    const oldTime = time.textContent;
    time.click();
    assert.notEqual(time.textContent, oldTime);
    time.click();
    assert.equal(time.textContent, oldTime);
    assert.equal(document.querySelector('#details'), null);

    const sampleTimes = [
      ['exams/1001', new Date(2027, 0, 8, 9, 30), 180],
      ['exams/1002', new Date(2027, 0, 10, 9, 30), 180],
      ['events/1003', new Date(2027, 0, 10, 15, 30), 90]
    ];
    for (const [index, [fragment, start, duration]] of sampleTimes.entries()) {
      const row = cards[index];
      const trigger = row.querySelector('button[aria-haspopup="dialog"]');
      trigger.click();
      const footer = document.querySelector('#details .justify-end');
      const originalButtons = [...footer.querySelectorAll(':scope > button')];
      const originalMarkup = originalButtons.map(button => button.outerHTML);
      const assertOriginalButtons = () => {
        const current = footer.querySelectorAll(':scope > button');
        assert.equal(current.length, 2);
        for (const [i, button] of originalButtons.entries()) {
          assert.equal(current[i], button);
          assert.equal(button.outerHTML, originalMarkup[i]);
        }
      };
      assert.deepEqual(originalButtons.map(b => b.textContent), ['Close', 'Subscribe']);
      const toggle = await waitForElement(document, '.event-actions-42events > button[aria-label="42 Events actions"]');
      const menu = footer.querySelector('.event-actions-42events > span[role="group"]');
      assert.equal(toggle.textContent.trim(), '⋯');
      assert.equal(menu.hidden, true);
      assertOriginalButtons();
      const permalink = `https://example.org/#${fragment}`;
      const anchor = document.querySelector('h4 a');
      assert.equal(anchor.href, permalink);
      assert.equal(window.location.href, url);
      assert.equal(document.querySelectorAll('#details .event-actions-42events').length, 1);
      assert.ok(document.querySelector('.range strong button'));
      anchor.click();
      assert.equal(document.querySelector('#sample-link').hidden, false);
      assert.equal(document.querySelector('#sample-link code').textContent, permalink);
      if (index === 2) {
        const project = document.querySelector('.description a');
        assert.equal(project.href, 'https://example.org/#project');
        project.click();
        assert.equal(document.querySelector('#sample-link code').textContent, project.href);
      }

      toggle.click();
      assert.equal(menu.hidden, false);
      assertOriginalButtons();
      const [calendar, copy] = menu.children;
      assert.equal(menu.children.length, 2);
      assert.ok(calendar.matches('a[aria-label="Add to Calendar"]'));
      assert.equal(calendar.textContent.trim(), 'Add to Calendar');
      assert.ok(copy.matches('button[aria-label="Copy permalink"]'));
      assert.equal(copy.textContent.trim(), 'Copy link');
      assert.doesNotMatch(document.querySelector('#details').outerHTML, /google/i);
      if (window.location.protocol === 'file:') {
        assert.equal(previews.length, index, 'preview requires a tap');
        const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
        calendar.dispatchEvent(click);
        assert.ok(click.defaultPrevented);
        assert.equal(previews.length, index + 1);
        const preview = previews[index];
        assert.equal(preview.title, row.querySelector('strong').textContent);
        assert.equal(preview.location, row.querySelector('.location').textContent);
        assert.ok(preview.notes.includes(document.querySelector('.description').textContent));
        assert.ok(preview.notes.endsWith('\n\nSee Detail: ' + permalink));
        assert.equal(preview.url, permalink);
        assert.equal(preview.start, start.toISOString());
        assert.equal(preview.end, new Date(start.getTime() + duration * 60000).toISOString());
        assert.equal(window.location.href, url);
        assert.equal(menu.hidden, true);
        toggle.click();
      } else {
        const file = files.get(calendar.href);
        assert.ok(file instanceof window.Blob);
        assert.equal(file.type, 'text/calendar;charset=utf-8');
        assert.ok(file.size > 0);
      }
      copy.click();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(clipboard[index], permalink);
      assert.equal(copy.getAttribute('aria-label'), 'Permalink copied');
      assert.equal(menu.hidden, true);
      assert.equal(toggle.textContent.trim(), '✓');
      assertOriginalButtons();

      document.querySelector('#done').click();
      assert.equal(document.querySelector('#details'), null);
      assert.equal(document.activeElement, trigger);
    }
    assert.equal(window.location.href, url);
  });
}

test('demo subscriptions and event marks are local and follow the selected event across views', async t => {
  const { document, window } = loadDemo(t, 'file:///demo.html');
  const all = document.querySelector('#all');
  const marks = document.querySelector('#scores');
  const agenda = document.querySelector('#agenda');
  const firstExam = agenda.firstElementChild;
  const seats = () => firstExam.querySelector('.capacity').textContent;
  assert.equal(seats(), '6/36');
  firstExam.querySelector('.summary').click();
  await waitForElement(document, '.event-actions-42events');
  document.querySelector('#subscribe').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(document.querySelector('#subscribe').textContent, 'Unsubscribe');
  assert.equal(document.querySelector('#details .capacity').textContent, '7/36');
  assert.equal(seats(), '7/36');
  assert.match(firstExam.querySelector('.absolute').textContent, /✅ Registered/);
  document.querySelector('#done').click();
  marks.click();
  assert.ok(agenda.hidden);
  assert.ok(!document.querySelector('#marks').hidden);
  assert.match(document.querySelector('#pending').textContent, /Student Exam · Jan 8Pending/);
  all.click();
  await waitForElement(document, '#agenda li:first-child .font-bold');
  assert.equal(agenda.children.length, 6);
  assert.ok(!agenda.hidden);
  assert.deepEqual([...agenda.querySelectorAll('.day')].slice(0, 2).map(el => el.textContent), ['Today', 'D-1']);
  assert.equal(agenda.children[2], firstExam);
  firstExam.querySelector('.summary').click();
  assert.equal(document.querySelector('#subscribe').getAttribute('aria-pressed'), 'true');
  document.querySelector('#subscribe').click();
  assert.equal(seats(), '6/36');
  assert.ok(firstExam.querySelector('.absolute').hidden);
  document.querySelector('#done').click();
  marks.click();
  assert.equal(document.querySelector('#pending').children.length, 0);
  marks.click();
  assert.equal(agenda.children.length, 4);
  assert.equal(window.location.href, 'file:///demo.html');
});

test('travel updates the demo card, open sheet and pending mark across a year boundary', async t => {
  const previousZone = process.env.TZ;
  t.after(() => {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  });
  process.env.TZ = 'Europe/Berlin';
  const { window, document } = loadDemo(t, 'file:///demo.html', Date.parse('2026-12-24T11:00:00Z'));
  const row = document.querySelector('#agenda li');
  const fields = () => ['.weekday', '.day', '.month', '.countdown'].map(key => row.querySelector(key).textContent);
  await waitForElement(document, '.day button');
  assert.deepEqual(fields(), ['Fri', '1', 'January', 'in 8 days']);
  row.querySelector('.summary').click();
  await waitForElement(document, '#details .event-actions-42events');
  document.querySelector('#subscribe').click();
  process.env.TZ = 'Pacific/Honolulu';
  document.dispatchEvent(new window.Event('visibilitychange'));
  assert.deepEqual(fields(), ['Thu', '31', 'December', 'in 7 days']);
  assert.equal(document.querySelector('#details .countdown').textContent, 'in 7 days');
  assert.equal(document.querySelector('#subscribe').getAttribute('aria-pressed'), 'true');
  document.querySelector('#done').click();
  document.querySelector('#scores').click();
  const pending = document.querySelector('#pending li');
  assert.match(pending.textContent, /Student Exam · Dec 31/);
  process.env.TZ = 'Europe/Berlin';
  window.dispatchEvent(new window.PageTransitionEvent('pageshow', { persisted: true }));
  assert.equal(document.querySelector('#pending li'), pending);
  assert.match(pending.textContent, /Student Exam · Jan 1/);
  assert.deepEqual(fields(), ['Fri', '1', 'January', 'in 8 days']);
});

test('demo countdown rolls over at local midnight without resetting the dialog', async t => {
  const { window, document, setNow } = loadDemo(t, 'safari-web-extension://extension-id/demo.html');
  document.querySelector('#all').click();
  const [first, second] = document.querySelectorAll('#agenda li');
  second.querySelector('.summary').click();
  await waitForElement(document, '#details .event-actions-42events');
  const countdown = document.querySelector('#details .countdown');
  assert.equal(countdown.textContent, 'tomorrow');
  setNow(new Date(2027, 0, 1, 0, 0, 1).getTime());
  document.dispatchEvent(new window.Event('42events-demo-refresh'));
  assert.equal(first.querySelector('.countdown').textContent, 'yesterday');
  assert.equal(second.querySelector('.countdown').textContent, 'today');
  assert.equal(countdown.textContent, 'today');
  const text = countdown.firstChild;
  document.dispatchEvent(new window.Event('42events-demo-refresh'));
  assert.equal(document.querySelector('#details .countdown').firstChild, text);
});

test('default demo accent and category backgrounds keep white labels legible', t => {
  const { window, document } = loadDemo(t, 'file:///demo.html');
  const style = document.createElement('style');
  style.textContent = readFileSync(path.join(demo, 'demo.css'), 'utf8');
  document.head.append(style);
  for (const row of document.querySelectorAll('#agenda li')) {
    const palette = window.getComputedStyle(row);
    for (const name of ['--accent', '--color', '--bar']) {
      const color = palette.getPropertyValue(name).trim();
      const [r, g, b] = color.match(/[0-9a-f]{2}/gi).map(hex => parseInt(hex, 16) / 255)
        .map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4);
      const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      assert.ok(1.05 / (luminance + 0.05) >= 4.5, row.dataset.type + ' ' + name + ' ' + color);
    }
  }
});
