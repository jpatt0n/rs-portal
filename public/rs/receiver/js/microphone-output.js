import { createRnnoiseNode } from './rnnoise.js';

// Both consumers use this output stream. A failed denoiser changes only the input
// to the gain stage, so meters, monitoring and WebRTC keep the same track.
export function createMicrophoneOutput(stream, config, volume, onFallback) {
  let context;
  let denoise = config.enabled;
  try {
    context = new AudioContext({ latencyHint: 'interactive', sampleRate: denoise ? 48000 : undefined });
  } catch (error) {
    if (!denoise) throw error;
    onFallback(error);
    denoise = false;
    context = new AudioContext({ latencyHint: 'interactive' });
  }

  const lifetime = new AbortController();
  let source, gain, output, processor;
  try {
    source = context.createMediaStreamSource(stream);
    gain = context.createGain();
    gain.gain.value = volume;
    output = context.createMediaStreamDestination();
    output.channelCount = 1;
    gain.connect(output);
  } catch (error) {
    void context.close().catch(() => {});
    throw error;
  }

  function onProcessorError() {
    useRawInput(new Error('RNNoise processor failed.'));
  }

  function releaseProcessor() {
    if (!processor) return;
    processor.removeEventListener('processorerror', onProcessorError);
    processor.port.postMessage('destroy');
    processor.disconnect();
    processor = null;
  }

  function useRawInput(error) {
    if (lifetime.signal.aborted) return;
    source.disconnect();
    releaseProcessor();
    source.connect(gain);
    onFallback(error);
  }

  return {
    context,
    stream: output.stream,
    signal: gain,
    setVolume(value) { gain.gain.value = value; },
    async start() {
      if (denoise) {
        try {
          const node = await createRnnoiseNode(context, config, lifetime.signal);
          processor = node;
          if (lifetime.signal.aborted) { releaseProcessor(); return; }
          processor.addEventListener('processorerror', onProcessorError);
          source.connect(processor);
          processor.connect(gain);
        } catch (error) {
          useRawInput(error);
        }
      } else {
        source.connect(gain);
      }
      if (!lifetime.signal.aborted && context.state !== 'running') await context.resume();
    },
    close() {
      lifetime.abort();
      source.disconnect();
      releaseProcessor();
      gain.disconnect();
      output.stream.getTracks().forEach(track => track.stop());
      void context.close().catch(() => {});
    }
  };
}
