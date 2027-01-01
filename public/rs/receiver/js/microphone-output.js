// Keep the meter and local preview on one gain path.
// Live WebRTC capture sends the raw microphone track directly (destination: false)
// to avoid WebAudio MediaStreamDestination buffering, forwarding per-input gain to the host.
export function createMicrophoneOutput(stream, initial, notify, { destination = true } = {}) {
  let context, source, signal, output = null;
  try {
    try {
      context = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 });
      source = context.createMediaStreamSource(stream);
    } catch {
      // Some browsers only accept the device rate when connecting a stream.
      void context?.close().catch(() => {});
      context = new AudioContext({ latencyHint: 'interactive' });
      source = context.createMediaStreamSource(stream);
    }
    signal = context.createGain();
    signal.gain.value = initial.volume;
    source.connect(signal);
    if (destination) {
      output = context.createMediaStreamDestination();
      output.channelCount = 1;
      signal.connect(output);
    }
  } catch (error) {
    void context?.close().catch(() => {});
    throw error;
  }

  let closed = false;
  function resumeFromGesture() {
    if (!closed && context.state !== 'running') void context.resume().catch(() => {});
  }
  function report() {
    if (!closed) notify(context.state !== 'running');
  }
  return {
    source, input: signal, context, signal, stream: output?.stream ?? null,
    async start() {
      if (closed) return;
      document.addEventListener('click', resumeFromGesture, true);
      document.addEventListener('keydown', resumeFromGesture, true);
      context.onstatechange = report;
      report();
      if (context.state !== 'running') await context.resume();
    },
    update({ volume }) {
      if (!closed) signal.gain.value = volume;
    },
    close() {
      if (closed) return;
      closed = true;
      context.onstatechange = null;
      document.removeEventListener('click', resumeFromGesture, true);
      document.removeEventListener('keydown', resumeFromGesture, true);
      source.disconnect();
      signal.disconnect();
      output?.stream.getTracks().forEach(track => track.stop());
      void context.close().catch(() => {});
      notify(false);
    }
  };
}

// Streams gain-scaled mono microphone frames from an existing AudioContext to the
// unreliable voice-uplink data channel with 5 ms framing and zero MediaStreamDestination buffering.
export async function attachMicUplink(signal, context, onPacket, { generation = 1, frames = 240, failed } = {}) {
  if (!signal || !context?.audioWorklet || typeof AudioWorkletNode !== 'function') return null;
  await context.audioWorklet.addModule(new URL('./mic-uplink.js?route=1', import.meta.url).href);
  const node = new AudioWorkletNode(context, 'rs-mic-uplink', {
    numberOfInputs: 1,
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: 'explicit',
    processorOptions: { generation, frames, route: 0 }
  });
  let closed = false;
  node.onprocessorerror = () => { if (!closed) failed?.(); };
  let route = 0;
  node.port.onmessage = ({ data }) => {
    // Discard queued work from an earlier route, including private speech
    // delivered by the worklet after the physical key has been released.
    if (!closed && data?.route === route) onPacket(data.buffer);
  };
  signal.connect(node);
  return {
    changeRoute() {
      if (!closed) node.port.postMessage({ route: ++route });
    },
    setActive(active) {
      if (!closed) node.port.postMessage({ active: Boolean(active), route: ++route });
    },
    close() {
      if (closed) return;
      closed = true;
      node.port.onmessage = null;
      try {
        node.port.postMessage({ active: false });
        signal.disconnect(node);
      } catch {
        // Ignore teardown disconnect errors.
      }
      node.disconnect();
    }
  };
}
