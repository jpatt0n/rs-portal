function read(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

export function loadGain(key) {
  let saved;
  try { saved = JSON.parse(read(key)); } catch { /* Ignore a damaged record. */ }
  const gain = saved?.gain ?? Number(read('lawgiven.micGain') || 100);
  return Number.isFinite(gain) && gain >= 0 && gain <= 200 ? Math.round(gain / 5) * 5 : 100;
}

export function installMicSettings(device, change) {
  const gain = document.getElementById('micGain');
  const warning = document.getElementById('micAudioStatus');
  let key;
  const values = () => ({ volume: Number(gain.value) / 100 });
  function apply() {
    const label = gain.value + '%';
    gain.setAttribute('aria-valuetext', label);
    document.getElementById('micGainValue').value = label;
    change(values());
  }
  function restore() {
    const next = 'lawgiven.mic.v1.' + (device.value || 'default');
    if (key === next) return;
    key = next;
    gain.value = String(loadGain(key));
    apply();
  }
  gain.addEventListener('input', () => {
    try { window.localStorage.setItem(key, JSON.stringify({ gain: Number(gain.value) })); }
    catch { /* The session still works without storage. */ }
    apply();
  });
  function report(suspended) {
    warning.hidden = !suspended;
    warning.textContent = suspended ? 'Audio paused. Tap or press a key to resume.' : '';
  }
  return { values, restore, report };
}
