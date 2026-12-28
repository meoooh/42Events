// Only the extension's own popup reads this bundled file. No network requests.
(async () => {
  const runtime = (globalThis.browser ?? globalThis.chrome).runtime;
  const label = document.getElementById('build-version');
  const { version } = runtime.getManifest();
  label.textContent = version;
  try {
    const response = await fetch(runtime.getURL('revision.txt'));
    if (!response.ok) return;
    const revision = (await response.text()).trim();
    if (/^[0-9a-f]{7,12}$/.test(revision)) label.textContent = `${version} (${revision})`;
  } catch {
    // An unpacked source tree can be loaded before generating revision.txt.
  }
})();
