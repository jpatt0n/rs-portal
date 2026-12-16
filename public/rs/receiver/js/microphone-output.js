import { openFilter } from './mic-filters.js';

// The monitor, meter and sender keep one stable output through mode changes.
// Preparing a replacement never tears down the mic or renegotiates WebRTC.
export function createMicrophoneOutput(stream, config, initial, notify) {
  let context, source, input, filtered, signal, output, dynamics;
  try {
    try {
      context = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 });
      source = context.createMediaStreamSource(stream);
    } catch {
      // Some browsers only accept the device rate when connecting a stream.
      // Keep the mic and gain usable even when 48 kHz processing is impossible.
      void context?.close().catch(() => {});
      context = new AudioContext({ latencyHint: 'interactive' });
      source = context.createMediaStreamSource(stream);
    }
    input = context.createGain();
    filtered = context.createGain();
    signal = context.createGain();
    output = context.createMediaStreamDestination();
    output.channelCount = 1;
    source.connect(input);
    signal.connect(output);
  } catch (error) {
    void context?.close().catch(() => {});
    throw error;
  }

  let settings = initial;
  let current = null;
  let pending = null;
  let closed = false;

  // Mobile browsers can suspend a live context on admission or interruption.
  // The next gesture can resume either the monitor or the live sender.
  function resumeFromGesture() {
    if (!closed && context.state !== 'running') void context.resume().catch(() => {});
  }

  function report() {
    if (!closed) notify({ active: current?.mode, loading: pending?.mode, dynamics: !!dynamics,
      suspended: context.state !== 'running' });
  }

  function configure() {
    const off = settings.mode === 'off';
    signal.gain.value = dynamics ? 1 : settings.volume;
    dynamics?.port.postMessage({
      volume: settings.volume,
      leveling: !off && settings.leveling,
      limiter: !off && settings.limiter,
      reactions: current?.mode === 'studio' && settings.reactions
    });
    report();
  }

  function bypassDynamics() {
    dynamics?.disconnect();
    dynamics = null;
    filtered.disconnect();
    filtered.connect(signal);
    configure();
  }

  function release() {
    if (!current) return;
    input.disconnect(current.node);
    current.controller?.abort();
    current = null;
  }

  function connect(attempt) {
    release();
    current = attempt;
    input.connect(current.node);
    if (current.mode !== 'off') current.node.connect(filtered);
    configure();
  }

  async function switchTo(mode) {
    pending?.controller.abort();
    pending = null;
    if (closed) return;
    if (current?.mode === mode) {
      configure();
      return;
    }

    const controller = new AbortController();
    const attempt = { mode, controller, node: filtered };
    pending = attempt;
    configure();
    const fallback = mode === 'light' ? 'off' : 'light';
    const fail = () => {
      if (current === attempt) {
        // A failed audio processor outputs silence. Keep the same sender fed
        // while a replacement downloads, even during another mode change.
        connect({ mode: 'off', node: filtered });
        if (!pending && fallback !== 'off') void switchTo(fallback);
      } else if (pending === attempt) controller.abort();
    };
    if (mode !== 'off') {
      const timeout = setTimeout(() => controller.abort(), mode === 'strong' ? 30000 : 4500);
      try {
        const cancelled = new Promise((_, reject) => {
          controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
        });
        attempt.node = await Promise.race([openFilter(context, mode, config, controller.signal, fail), cancelled]);
      } catch {
        controller.abort();
        if (pending === attempt) return switchTo(fallback);
        return;
      } finally {
        clearTimeout(timeout);
      }
      if (closed || pending !== attempt) return;
    }
    pending = null;
    connect(attempt);
  }

  return {
    source, input, context, signal, stream: output.stream,
    async start() {
      if (closed) return;
      document.addEventListener('click', resumeFromGesture, true);
      document.addEventListener('keydown', resumeFromGesture, true);
      context.onstatechange = report;
      if (context.state !== 'running') {
        report();
        await context.resume();
      }
      if (closed) return;
      try {
        await context.audioWorklet.addModule(new URL('./mic-dynamics.js', import.meta.url).href);
        if (closed) return;
        dynamics = new AudioWorkletNode(context, 'rs-mic-dynamics', {
          numberOfInputs: 2, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit'
        });
        dynamics.onprocessorerror = () => { if (!closed) bypassDynamics(); };
        input.connect(dynamics, 0, 1);
        filtered.connect(dynamics).connect(signal);
      } catch {
        if (closed) return;
        bypassDynamics();
      }
      // The much larger Strong model downloads in the background.
      if (settings.mode === 'strong') {
        await switchTo('light');
        if (!closed && settings.mode === 'strong' && !pending) void switchTo('strong');
      } else await switchTo(settings.mode);
    },
    update(next) {
      const changed = next.mode !== settings.mode;
      settings = next;
      if (!current && !pending) return;
      if (changed) void switchTo(settings.mode);
      else configure();
    },
    close() {
      closed = true;
      context.onstatechange = null;
      document.removeEventListener('click', resumeFromGesture, true);
      document.removeEventListener('keydown', resumeFromGesture, true);
      pending?.controller.abort();
      pending = null;
      release();
      for (const node of [source, input, filtered, dynamics, signal]) node?.disconnect();
      output.stream.getTracks().forEach(track => track.stop());
      void context.close().catch(() => {});
      notify(null);
    }
  };
}
