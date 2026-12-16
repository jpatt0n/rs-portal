// Keep the meter, local preview and WebRTC sender on one gain path.
// The show host isolates each incoming microphone after decoding.
export function createMicrophoneOutput(stream, initial, notify) {
  let context, source, signal, output;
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
    output = context.createMediaStreamDestination();
    output.channelCount = 1;
    source.connect(signal);
    signal.connect(output);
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
    source, input: signal, context, signal, stream: output.stream,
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
      output.stream.getTracks().forEach(track => track.stop());
      void context.close().catch(() => {});
      notify(false);
    }
  };
}
