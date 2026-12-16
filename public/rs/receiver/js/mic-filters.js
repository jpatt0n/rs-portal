import { createRnnoiseNode } from './rnnoise.js';

function asset(file) {
  return new URL('../filters/' + file, import.meta.url).href;
}

// Ready means that the engine initialized inside the audio thread, not just
// that the browser loaded its JS. Reuse the receiver's single audio context.
async function studio(context, signal) {
  const [, wasm, weights, exports] = await Promise.all([
    context.audioWorklet.addModule(asset('base/processor.js')),
    import('../filters/base/wasm.js'),
    import('../filters/base/weights.js'),
    import('../filters/base/exports.js')
  ]);
  signal.throwIfAborted();
  const node = new AudioWorkletNode(context, 'fastenhancer-processor', { outputChannelCount: [1] });
  const ready = new Promise((resolve, reject) => {
    node.port.onmessage = ({ data }) => {
      if (data.type === 'ready') resolve();
      if (data.type === 'error') reject(new Error(data.message));
    };
    node.port.postMessage({ type: 'init', modelSize: 1, wasmBytes: wasm.getWasmBytes(),
      weightBytes: weights.getWeightData(), exportMap: exports.exportMap });
    node.port.postMessage({ type: 'start_stats', intervalFrames: 188 });
  });
  return { node, ready, dispose: () => node.port.postMessage({ type: 'destroy' }) };
}

async function prepare(context, mode, config, signal) {
  if (context.sampleRate !== 48000 || !context.audioWorklet) throw new Error('48 kHz worklets unavailable');
  switch (mode) {
    case 'studio':
      return studio(context, signal);
    case 'strong': {
      const { createDeepFilterNetAudioWorklet } = await import('../filters/strong/deepfilternet.js');
      signal.throwIfAborted();
      return createDeepFilterNetAudioWorklet(context, { pauseGateLookaheadFrames: 1 });
    }
    case 'light': {
      const node = await createRnnoiseNode(context, config, signal);
      return { node, dispose: () => node.port.postMessage('destroy') };
    }
    default: throw new Error('Unknown microphone mode');
  }
}

export async function openFilter(context, mode, config, signal, onFailure) {
  const engine = await prepare(context, mode, config, signal);
  const { node } = engine;
  let slow = 0;
  function message({ data }) {
    if (data.type === 'stats') {
      // Require sustained pressure, not a single slow frame during startup.
      slow = data.avgMs > data.budgetMs * 0.65 || data.dropRate > 0.05 ? slow + 1 : 0;
    }
    if (slow >= 2 || data.type === 'error' || data.type === 'process_error' ||
        data.type === 'overload' || (data.type === 'auto_bypass' && data.enabled)) onFailure();
  }
  function dispose() {
    node.port.removeEventListener('message', message);
    node.removeEventListener('processorerror', onFailure);
    engine.dispose();
    node.disconnect();
  }
  signal.addEventListener('abort', dispose, { once: true });
  node.addEventListener('processorerror', onFailure);
  node.port.addEventListener('message', message);
  node.port.start();
  if (signal.aborted) {
    dispose();
    engine.ready?.catch(() => {});
    signal.throwIfAborted();
  }
  await engine.ready;
  signal.throwIfAborted();
  return node;
}
