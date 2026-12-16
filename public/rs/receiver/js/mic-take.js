// Preview only. Play one local take through the same graph as the mic, with
// the physical source disconnected. A new mode can replay the identical take.
export function installTake(output, record, play, status, stopListening) {
  const { context, source, input, signal } = output;
  let take = null;
  let action = null;
  const seconds = 6;

  function show(message) {
    record.disabled = action?.kind === 'playing';
    record.textContent = action?.kind === 'recording' ? 'Stop recording' : take ? 'Record again' : 'Record test';
    play.disabled = !take || action?.kind === 'recording';
    play.textContent = action?.kind === 'playing' ? 'Stop playback' : 'Play test';
    status.textContent = message;
  }

  function cancel() {
    if (!action) return;
    const { kind, node } = action;
    action = null;
    if (kind === 'playing') {
      signal.disconnect(context.destination);
      node.onended = null;
      node.stop();
      source.connect(input);
    } else {
      node.port.onmessage = null;
      node.port.postMessage('stop');
      source.disconnect(node);
    }
    node.disconnect();
    show(take ? 'Replay with any mic setting.' : 'Record up to 6 seconds on this device.');
  }

  function capture() {
    if (action?.kind === 'recording') {
      action.node.port.postMessage('stop');
      return;
    }
    stopListening();
    let node;
    try {
      node = new AudioWorkletNode(context, 'rs-mic-test', {
        channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1],
        processorOptions: { frames: seconds * context.sampleRate }
      });
    } catch {
      show('Recording unavailable in this browser.');
      record.disabled = true;
      return;
    }
    action = { kind: 'recording', node };
    node.port.onmessage = ({ data }) => {
      if (action?.node !== node) return;
      take = data.length ? data : null;
      cancel();
    };
    node.onprocessorerror = () => {
      if (action?.node !== node) return;
      cancel();
      show('Recording failed. Try again.');
    };
    source.connect(node).connect(context.destination);
    show('Recording locally for up to 6 seconds…');
  }

  function replay() {
    if (action) { cancel(); return; }
    if (!take) return;
    stopListening();
    // Silence at either end lets the selected worklet drain its previous input.
    const pad = Math.ceil(context.sampleRate * 0.12);
    const buffer = context.createBuffer(1, take.length + 2 * pad, context.sampleRate);
    buffer.copyToChannel(take, 0, pad);
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.onended = () => { if (action?.node === node) cancel(); };
    action = { kind: 'playing', node };
    source.disconnect(input);
    node.connect(input);
    signal.connect(context.destination);
    node.start();
    show('Playing your test through the current settings.');
  }

  record.addEventListener('click', capture);
  play.addEventListener('click', replay);
  show('Record up to 6 seconds on this device.');
  return {
    cancel,
    close() {
      cancel();
      take = null;
      record.removeEventListener('click', capture);
      play.removeEventListener('click', replay);
      record.disabled = play.disabled = true;
      record.textContent = 'Record test';
      status.textContent = 'Enable your microphone to record.';
    }
  };
}
