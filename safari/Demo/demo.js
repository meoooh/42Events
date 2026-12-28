(() => {
  const app = document.querySelector('.App');
  const agenda = document.getElementById('agenda');
  const marks = document.getElementById('marks');
  const all = document.getElementById('all');
  const scores = document.getElementById('scores');
  const pending = document.getElementById('pending');
  const clone = id => document.getElementById(id).content.firstElementChild.cloneNode(true);
  const samples = [
    {
      id: '1001', category: 'Exam', day: 8, hour: 9, minute: 30, duration: 180,
      name: 'Student Exam', location: '2A, 2B', seats: 36, enrolled: 6,
      preview: 'For practice with arrays, strings, sorting and linked lists. Choose one of three problems.',
      description: 'This practice session covers arrays, strings, sorting and linked lists. Choose one of three problems and test your solution with the sample input before handing in your work.',
      reminder: 'Bring your student card and arrive at your assigned room ten minutes before the exam.'
    },
    {
      id: '1002', category: 'Exam', day: 10, hour: 9, minute: 30, duration: 180,
      name: 'Student Exam', location: '2A, 2B', seats: 36, enrolled: 2,
      preview: 'For practice with queues, trees, recursion and graph traversal. Choose one of three problems.',
      description: 'Practice working with queues, trees and graphs. Choose a problem and explain how your solution handles an empty input or a single node.',
      reminder: 'Check the room number before you arrive. Leave personal devices in your locker.'
    },
    {
      id: '1003', category: 'Workshop', day: 10, hour: 15, minute: 30, duration: 90,
      name: 'Creative coding', location: 'Studio A', seats: 24, enrolled: 12,
      description: 'Build a drawing tool that turns a finger movement into a trail of color. Sample project https://example.org/#project',
      reminder: 'Bring your laptop. You can work on your own or with a partner.'
    },
    {
      id: '1004', category: 'Talk', day: 12, hour: 11, minute: 15, duration: 45,
      name: 'Designing for touch', location: 'Hall B', seats: 50, enrolled: 16,
      description: 'Explore how people hold their phones and test where your thumb can reach on different screens.',
      reminder: 'Bring a phone or tablet for the hands-on exercise.'
    },
    {
      id: '1005', category: 'Workshop', day: 0, hour: 18, minute: 0, duration: 60,
      name: 'Live prototyping', location: 'Lab 1', seats: 24, enrolled: 11,
      description: 'Sketch your first interface and test it with a partner. Start with paper, then move to an interactive prototype.',
      reminder: 'Bring a notebook and a pen.'
    },
    {
      id: '1006', category: 'Talk', day: 1, hour: 17, minute: 0, duration: 60,
      name: 'Open source night', location: 'Hall A', seats: 40, enrolled: 20,
      description: 'Meet students who maintain open source projects and learn how to propose your first contribution.',
      reminder: 'Prepare a question for the speakers.'
    }
  ];

  function metadata(event, countdown = '') {
    const meta = clone('meta');
    const hours = Math.floor(event.duration / 60);
    const minutes = event.duration % 60;
    meta.querySelector('.duration').textContent = (hours ? hours + 'h' : '') + (minutes ? minutes + 'm' : '');
    meta.querySelector('.countdown').textContent = countdown;
    meta.querySelector('.location').textContent = event.location;
    meta.querySelector('.capacity').textContent = capacity(event);
    return meta;
  }

  function capacity(event) {
    return `${event.enrolled + Number(event.joined)}/${event.seats}`;
  }

  function openDetails(event, row, trigger) {
    const backdrop = clone('sheet');
    const dialog = backdrop.querySelector('#details');
    const subscribe = dialog.querySelector('#subscribe');
    dialog.dataset.type = event.category;
    dialog.dataset.eventId = event.id;
    dialog.querySelector('.category').textContent = event.category;
    dialog.querySelector('h4').textContent = event.name;
    dialog.querySelector('header').after(metadata(event, row.querySelector('.countdown').textContent));
    dialog.querySelector('.description').textContent = event.description;
    dialog.querySelector('.reminder').textContent = event.reminder;

    function updateSubscription() {
      subscribe.textContent = event.joined ? 'Unsubscribe' : 'Subscribe';
      subscribe.setAttribute('aria-pressed', event.joined);
    }
    updateSubscription();
    subscribe.addEventListener('click', () => {
      event.joined = !event.joined;
      updateSubscription();
      const badge = row.querySelector('.absolute');
      badge.hidden = !event.joined;
      badge.textContent = event.joined ? 'Registered' : '';
      row.querySelector('.capacity').textContent = capacity(event);
      dialog.querySelector('.capacity').textContent = capacity(event);
      dialog.querySelector('#status').textContent = event.joined ? 'Joined in demo.' : 'Left in demo.';
    });

    const dismiss = () => {
      backdrop.remove();
      app.inert = false;
      trigger.focus({ preventScroll: true });
    };
    dialog.querySelector('#done').addEventListener('click', dismiss);
    backdrop.addEventListener('keydown', e => {
      if (e.key === 'Escape') dismiss();
    });
    backdrop.addEventListener('click', e => {
      if (e.target === backdrop) dismiss();
      const link = e.target.closest('a');
      if (link?.hostname === 'example.org') {
        e.preventDefault();
        const note = dialog.querySelector('#sample-link');
        note.querySelector('code').textContent = link.href;
        note.hidden = false;
      }
    });
    app.inert = true;
    document.body.append(backdrop);
    dialog.focus({ preventScroll: true });
  }

  // The host and the extension use the same content script on these fixtures.
  const today = new Date();
  const events = samples.map(sample => {
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() + sample.day,
      sample.hour, sample.minute);
    const event = {
      ...sample,
      kind: sample.category === 'Exam' ? 'exam' : 'event',
      beginAt: start.toISOString(),
      endAt: new Date(start.getTime() + sample.duration * 60000).toISOString(),
      joined: false
    };
    const row = clone('row');
    row.__reactEventContext = { child: { dependencies: { firstContext: { memoizedValue: { event } } } } };
    row.dataset.type = event.category;
    row.querySelector('.day').textContent = start.getDate();
    row.querySelector('.category').textContent = event.category;
    row.querySelector('strong').textContent = event.name;
    row.querySelector('.preview').textContent = event.category === 'Workshop'
      ? `${event.name} · ${event.description}`
      : event.preview || event.description;
    const trigger = row.querySelector('.summary');
    trigger.append(metadata(event));
    trigger.addEventListener('click', () => openDetails(event, row, trigger));
    const mark = document.createElement('li');
    const markTitle = document.createElement('span');
    const status = document.createElement('strong');
    status.textContent = 'Pending';
    mark.append(markTitle, status);
    return { row, event, start, mark, markTitle };
  });

  // Use the shared script's refresh cycle so the demo and its time buttons
  // agree after a local midnight, a time zone change or a cached page restore.
  const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
  const localDay = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
  function setText(node, value) {
    if (node.textContent !== value) node.textContent = value;
  }
  function refreshDates() {
    const currentDay = localDay(new Date());
    // Date formatters capture the device's time zone when created.
    const weekday = new Intl.DateTimeFormat('en', { weekday: 'short' });
    const month = new Intl.DateTimeFormat('en', { month: 'long' });
    const markDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
    const dialog = document.getElementById('details');
    for (const { row, event, start, markTitle } of events) {
      const countdown = relative.format(localDay(start) - currentDay, 'day');
      setText(row.querySelector('.weekday'), weekday.format(start));
      setText(row.querySelector('.month'), month.format(start));
      setText(row.querySelector('.countdown'), countdown);
      if (dialog?.dataset.eventId === event.id) setText(dialog.querySelector('.countdown'), countdown);
      setText(markTitle, `${event.name} · ${markDate.format(start)}`);
    }
  }
  document.addEventListener('42events-demo-refresh', refreshDates);
  refreshDates();

  function show(view) {
    all.setAttribute('aria-pressed', view === all);
    scores.setAttribute('aria-pressed', view === scores);
    marks.hidden = view !== scores;
    agenda.hidden = view === scores;
    if (view === scores) {
      pending.replaceChildren(...events.filter(entry => entry.event.joined).map(entry => entry.mark));
    } else {
      const shown = view === all ? [...events].sort((a, b) => a.start - b.start) : events.slice(0, 4);
      agenda.replaceChildren(...shown.map(entry => entry.row));
    }
  }
  for (const view of [all, scores]) {
    view.addEventListener('click', () => show(view.getAttribute('aria-pressed') === 'true' ? null : view));
  }
  show(null);
})();
