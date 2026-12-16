import { installTake } from './mic-take.js';

const MONITOR_DELAY_SECONDS = 0.5;
const READY_STATUS_TEXT = 'Please use headphones.\n500ms delay on "Hear myself".';

export function attachLevelMeter(signal, context, meter, readout = null) {
  if (!signal || !context || !meter) return () => {};
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  signal.connect(analyser);

  const samples = new Float32Array(analyser.fftSize);
  let frame = 0;
  let heldDb = -60;
  let holdUntil = 0;

  const draw = now => {
    analyser.getFloatTimeDomainData(samples);
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const abs = Math.abs(samples[i]);
      if (abs > peak) peak = abs;
    }

    const db = peak > 0.0001
      ? Math.max(-60, Math.min(0, Math.round(20 * Math.log10(peak))))
      : -60;

    if (db >= heldDb) {
      heldDb = db;
      holdUntil = (now || 0) + 650;
    } else if ((now || 0) > holdUntil) {
      heldDb = Math.max(db, heldDb - 1.5);
    }

    const levelPct = ((db + 60) / 60 * 100).toFixed(1) + '%';
    const peakPct = ((heldDb + 60) / 60 * 100).toFixed(1) + '%';
    meter.style.setProperty('--level', levelPct);
    meter.style.setProperty('--peak', peakPct);
    meter.dataset.zone = db >= -3 ? 'hot' : db >= -12 ? 'warm' : 'nominal';
    meter.dataset.hot = String(db >= -3);
    meter.setAttribute('aria-valuenow', String(db));
    meter.setAttribute('aria-valuetext', db <= -60 ? 'Quiet' : `${db} decibels below full scale`);
    if (readout) {
      readout.textContent = db <= -60 ? 'Quiet' : `${db} dB`;
    }
    frame = requestAnimationFrame(draw);
  };

  draw(0);

  return () => {
    cancelAnimationFrame(frame);
    try {
      signal.disconnect(analyser);
    } catch {
      // Ignore disconnect errors during teardown.
    }
    resetMeter(meter, readout);
  };
}

export function resetMeter(meter, readout = null) {
  if (!meter) return;
  meter.style.removeProperty('--level');
  meter.style.removeProperty('--peak');
  meter.dataset.zone = 'idle';
  meter.dataset.hot = 'false';
  meter.setAttribute('aria-valuenow', '-60');
  meter.setAttribute('aria-valuetext', 'Idle');
  if (readout) readout.textContent = 'Idle';
}

export function installMicPreview({ listen, record, play, testStatus, meter, readout = null, status, permissionRequest, openStream, createOutput }) {
  let preview = null;

  function disconnectMonitor(current) {
    if (!current?.monitoring || !current.output) return;
    const { signal, context } = current.output;
    try {
      if (current.monitorDelay) {
        signal.disconnect(current.monitorDelay);
        current.monitorDelay.disconnect(context.destination);
      } else {
        signal.disconnect(context.destination);
      }
    } catch {
      // Ignore disconnect errors during teardown.
    }
    current.monitorDelay = null;
    current.monitoring = false;
  }

  function setMonitoring(current, enabled, message = READY_STATUS_TEXT) {
    if (!current?.output) return;
    const { signal, context } = current.output;
    if (enabled && !current.monitoring) {
      if (typeof context.createDelay === 'function') {
        const delay = context.createDelay(1);
        delay.delayTime.value = MONITOR_DELAY_SECONDS;
        signal.connect(delay);
        delay.connect(context.destination);
        current.monitorDelay = delay;
      } else {
        signal.connect(context.destination);
      }
      current.monitoring = true;
    } else if (!enabled && current.monitoring) {
      disconnectMonitor(current);
    }

    listen.disabled = false;
    listen.textContent = current.monitoring ? 'Stop listening' : 'Hear myself';
    listen.setAttribute('aria-pressed', String(Boolean(current.monitoring)));
    listen.classList.toggle('is-monitoring', Boolean(current.monitoring));
    status.textContent = message;
  }

  function stop(message = 'Microphone off.') {
    const previous = preview;
    preview = null;
    if (previous) {
      previous.take?.close();
      disconnectMonitor(previous);
      previous.stopMeter?.();
      previous.stream?.getTracks().forEach(track => track.stop());
      previous.output?.close();
    }

    listen.disabled = true;
    listen.textContent = 'Hear myself';
    listen.setAttribute('aria-pressed', 'false');
    listen.classList.remove('is-monitoring');
    resetMeter(meter, readout);
    status.textContent = message;
  }

  async function start() {
    if (preview) return;
    const current = { monitoring: false, monitorDelay: null };
    preview = current;
    status.textContent = 'Opening microphone...';
    try {
      const permission = await permissionRequest();
      if (preview !== current) return;
      if (permission === false) {
        stop('Allow microphone access in your browser to see the level.');
        return;
      }

      const stream = await openStream();
      if (preview !== current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }

      current.stream = stream;
      const track = stream.getAudioTracks()[0];
      track.addEventListener('ended', () => {
        if (preview === current) stop('Microphone disconnected. Choose another input.');
      });

      const output = createOutput(stream);
      current.output = output;
      if (output.context.state === 'suspended') {
        status.textContent = 'Click anywhere or tap Hear myself to activate the meter.';
      }
      await output.start();
      if (preview !== current) return;

      current.stopMeter = attachLevelMeter(output.signal, output.context, meter, readout);
      if (record && play) {
        try {
          await output.context.audioWorklet.addModule(new URL('./mic-recorder.js', import.meta.url).href);
          if (preview !== current) return;
          current.take = installTake(output, record, play, testStatus, () => setMonitoring(current, false));
        } catch {
          if (preview !== current) return;
          testStatus.textContent = 'Recording unavailable in this browser.';
        }
      }
      setMonitoring(current, false);
    } catch (error) {
      if (preview === current) {
        stop(error.name === 'NotAllowedError'
          ? 'Allow microphone access in your browser to see the level.'
          : 'Microphone unavailable. Check the selected input.');
      }
    }
  }

  listen.addEventListener('click', () => {
    const current = preview;
    if (!current?.output || listen.disabled) return;
    current.take?.cancel();
    setMonitoring(current, !current.monitoring);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) preview?.take?.cancel();
    if (document.hidden && preview?.monitoring) {
      setMonitoring(preview, false);
    }
  });
  window.addEventListener('pagehide', () => stop());
  window.addEventListener('receiver-leave', () => stop());

  return {
    start,
    stop,
    update(settings) {
      preview?.output?.update(settings);
    },
  };
}
