const names = { studio: 'Studio', light: 'Light', strong: 'Strong', off: 'Off' };
const help = {
  studio: 'For everyday rooms, fans and typing.',
  light: 'Lower CPU use for slower devices.',
  strong: 'For noisy rooms. Larger download and more delay.',
  off: 'Use with an external processor. Only input volume and echo cancellation stay on.'
};

function read(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

export function loadPreferences(key, enabled) {
  let saved;
  try { saved = JSON.parse(read(key)); } catch { /* Ignore a damaged record. */ }
  const gain = saved?.gain ?? Number(read('lawgiven.micGain') || 100);
  return {
    gain: Number.isFinite(gain) && gain >= 0 && gain <= 200 ? Math.round(gain / 5) * 5 : 100,
    mode: enabled && Object.hasOwn(names, saved?.mode) ? saved.mode : enabled ? 'studio' : 'off',
    limiter: saved?.limiter !== false,
    reactions: saved?.reactions !== false,
    leveling: saved?.leveling === true
  };
}

// One set of controls moves from the join screen into the live settings cog.
export function installMicSettings(device, config, available, change) {
  const byId = id => document.getElementById(id);
  const mode = byId('micMode'), gain = byId('micGain');
  const leveling = byId('micLeveling'), limiter = byId('micLimiter'), reactions = byId('micReactions');
  const summary = byId('micModeSummary'), message = byId('micFilterStatus');
  let key, state;
  const keyForDevice = () => 'lawgiven.mic.v1.' + (device.value || 'default');
  function values() {
    return {
      volume: Number(gain.value) / 100, mode: mode.value,
      leveling: leveling.checked, limiter: limiter.checked, reactions: reactions.checked
    };
  }
  function render() {
    const label = gain.value + '%';
    gain.setAttribute('aria-valuetext', label);
    byId('micGainValue').value = label;
    byId('micModeHelp').textContent = help[mode.value];
    byId('micReactionRow').hidden = mode.value !== 'studio';
    byId('micDynamics').hidden = mode.value === 'off';
    const active = available ? state?.active : 'off';
    const loading = state?.loading;
    const fallback = available && active && !loading && active !== mode.value;
    summary.textContent = loading ? 'Loading ' + names[loading] + '…' : names[active || mode.value] + (fallback ? ' · fallback' : '');
    summary.dataset.fallback = String(!!fallback);
    const warnings = [];
    if (!available) warnings.push('Microphone effects are unavailable in this browser.');
    if (fallback) warnings.push(names[mode.value] + ' unavailable. ' + (active === 'off' ? 'Noise filtering is off.' : 'Using ' + names[active] + '.'));
    if (state?.suspended) warnings.push('Audio paused. Tap or press a key to resume.');
    else if (state?.active && !state.dynamics && mode.value !== 'off') warnings.push('Level and reaction controls unavailable.');
    message.hidden = !warnings.length;
    message.textContent = warnings.join(' ');
    mode.disabled = !available || !config.enabled;
    gain.disabled = !available;
    for (const toggle of [leveling, limiter, reactions]) toggle.disabled = !available || (!!state && !state.dynamics);
  }
  function restore() {
    if (key === keyForDevice()) return;
    key = keyForDevice();
    const prefs = loadPreferences(key, config.enabled);
    mode.value = prefs.mode;
    gain.value = String(prefs.gain);
    leveling.checked = prefs.leveling;
    limiter.checked = prefs.limiter;
    reactions.checked = prefs.reactions;
    render();
    change(values());
  }
  function edit() {
    const { volume, ...prefs } = values();
    try {
      window.localStorage.setItem(key, JSON.stringify({ ...prefs, gain: Math.round(volume * 100) }));
    } catch { /* Storage can be blocked. The session still works. */ }
    render();
    change(values());
  }
  gain.addEventListener('input', edit);
  for (const control of [mode, leveling, limiter, reactions]) control.addEventListener('change', edit);
  return { values, restore, report(value) { state = value; render(); } };
}
