# 42 Events

See events and exams on your [42 Intra profile](https://profile-v3.intra.42.fr/) in your local time zone, copy event links and prepare calendar entries. This independent extension works with an existing 42 account.

## Safari on iPhone and iPad

The **42 Events** app includes the Safari extension, a setup guide and a demo. It supports iOS 18 and iPadOS 18 or later. To install from source, see [Development](#development).

1. Open **42 Events** and tap **Try the demo** to explore fictional events without signing in.
2. Go to **Settings → Apps → Safari → Extensions → 42 Events** and turn on the extension.
3. Allow access to `profile.intra.42.fr` and `profile-v3.intra.42.fr` when Safari asks.
4. Open your [profile](https://profile-v3.intra.42.fr/) in Safari, sign in and reload. If the link opens in another browser, copy the profile link from the app and paste it into Safari.

Tap a date to switch between the day number and a countdown. Tap a start time or time range to switch between 12-hour and 24-hour clocks. Tap again to switch back.

Open an event and tap its title once to view the original detail page in the same tab. The Safari extension leaves event and exam detail pages untouched. Use **Back** to return to the agenda. The **⋯** menu in the agenda dialog offers two actions.

- **Add to Calendar** opens an iCalendar (`.ics`) file created on your device. Its notes include up to 200 characters of the description and a link to the original event. Review the event and choose a calendar before saving.
- **Copy link** copies the event or exam URL to your clipboard.

The demo in the app uses the system calendar editor (EventKitUI) for sample events only. Cancel to leave your calendar unchanged. Demo subscriptions reset when you close the demo.

## Safari on Mac

On macOS 14 or later, open **42 Events** and choose **Safari Settings…**. Enable **42 Events** under **Extensions** and allow access to the two Intra profile sites. Sign in and reload your profile. Dates and times work as described below. The title opens a new tab. Standalone event and exam pages stay unchanged.

## Chrome and Firefox on desktop

Install from the [Chrome Web Store](https://chromewebstore.google.com/detail/eaepeooggcmbngkdgoepncledkckjokl) or [Firefox Add-ons](https://addons.mozilla.org/addon/42-events/) for Firefox 142 or later. Sign in to Intra and reload your profile.

- Click a time or time range to switch between 12-hour and 24-hour clocks. Click a date to switch between the day number and `Today`, `D-1` or a later countdown. Click again to switch back.
- Click the title in an event dialog to open the detail page in a new tab.
- Use the link button to copy the event URL. The calendar button sends the selected event details to Google Calendar for review. You decide whether to save it.

![Desktop agenda](https://github.com/user-attachments/assets/78640749-f02d-4d2e-a3ac-9f08c14ed6cf)
![Desktop event details](https://github.com/user-attachments/assets/1f509e24-349d-4de6-bb46-85cfd05e45d5)

## Development

Clone the project and run the tests from the repository root with Node.js, npm and Python 3 installed.

```sh
git clone https://github.com/meoooh/42Events.git
cd 42Events
npm ci
npm test
```

The tests cover browser behavior and the demo in jsdom, plus package contents and Xcode resource references in Python.

- **Safari** — Open `safari/IntraEvents.xcodeproj` in Xcode 27.3. Select the `IntraEvents` scheme, choose an iPhone or iPad simulator or device, and run the app. For a physical device, configure signing for both the app and extension targets.
- **Safari on Mac** — Select the `42 Events` scheme and **My Mac**. Use the same team for the app and its extension. For direct distribution archive the app, sign with Developer ID, notarize it and staple the ticket before packaging with `ditto -c -k --keepParent`.
- **Chrome** — Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select the repository root.

The setup apps and extension popups show their installed version and short Git revision. Xcode and the package scripts read the current commit. For an unpacked build, run `python3 scripts/revision.py` after switching commits and reload the extension.

The following optional commands write packages to `dist/`. The Safari ZIP contains only the web extension files. Use the Xcode project to build the iOS or macOS app and its embedded extension.

```sh
python3 scripts/package_safari.py
python3 scripts/package_safari.py --macos
python3 scripts/package_chrome.py
python3 scripts/package_firefox.py
```

## Planned improvements

- [ ] Brave support
- [ ] Downloadable iCalendar files on desktop
- [ ] Support for the [events list](https://profile.intra.42.fr/events)

## Privacy and support

Read the [privacy policy](PRIVACY.md), [report an issue](https://github.com/meoooh/42Events/issues/new) or [contact the maintainer on Intra](https://profile-v3.intra.42.fr/users/hakim2). Include your browser, OS version and steps to reproduce the problem. Keep private event details and account information out of public reports.
