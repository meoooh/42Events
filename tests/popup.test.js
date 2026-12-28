const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const file = name => readFileSync(join(__dirname, '..', name), 'utf8');
const source = file('scripts/popup-version.js');
for (const [name, popup, api, manifest] of [
  ['Chrome', 'index.html', 'chrome', 'manifest.json'],
  ['Firefox', 'index.html', 'browser', 'manifest.json'],
  ['Safari', 'safari/Extension/popup.html', 'browser', 'safari/Extension/manifest.json'],
  ['Mac Safari', 'safari/Mac/popup.html', 'browser', 'safari/Extension/manifest.json']
]) {
  test(name + ' popup shows the installed version and short Git revision below the links', async t => {
    const {window} = new JSDOM(file(popup), { runScripts: 'outside-only' });
    t.after(() => window.close());
    const label = window.document.querySelector('footer + #build-version');
    const data = JSON.parse(file(manifest));
    window[api] = {runtime: {getManifest: () => data, getURL: name => 'extension://local/' + name}};
    let url;
    window.fetch = async path => {
      url = path;
      return {ok: true, text: async () => '0abc123\n'};
    };
    await window.eval(source);
    assert.equal(url, 'extension://local/revision.txt');
    assert.equal(label.textContent, data.version + ' (0abc123)');
    window.fetch = async () => { throw new Error('Unpacked checkout'); };
    await window.eval(source);
    assert.equal(label.textContent, data.version);
  });
}
