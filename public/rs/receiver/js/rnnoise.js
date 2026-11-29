const RNNOISE_WORKLET_PROCESSOR_NAME = '@sapphi-red/web-noise-suppressor/rnnoise';
const WASM_SIMD_PROBE_BYTES = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123,
  3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11
]);

function supportsRnnoiseAudioWorklet() {
  return typeof window !== 'undefined' &&
    typeof window.AudioContext !== 'undefined' &&
    typeof window.AudioWorkletNode !== 'undefined';
}

function supportsWasmSimd() {
  return typeof WebAssembly !== 'undefined' &&
    typeof WebAssembly.validate === 'function' &&
    WebAssembly.validate(WASM_SIMD_PROBE_BYTES);
}

async function fetchWasmBinary(url, signal) {
  const response = await fetch(url, { cache: 'force-cache', signal });
  if (!response.ok) {
    throw new Error(`Failed to load RNNoise wasm from ${url}.`);
  }
  return await response.arrayBuffer();
}


export async function createRnnoiseNode(context, config, signal) {
  if (!supportsRnnoiseAudioWorklet()) throw new Error('AudioWorklet is unavailable.');
  await context.audioWorklet.addModule(config.workletPath);
  const useSimd = config.preferSimd !== false && supportsWasmSimd();
  const wasmPath = useSimd && config.simdWasmPath ? config.simdWasmPath : config.wasmPath;
  const wasmBinary = await fetchWasmBinary(wasmPath, signal);
  if (signal.aborted) throw new Error('Microphone closed.');
  return new AudioWorkletNode(context, RNNOISE_WORKLET_PROCESSOR_NAME, {
    channelCount: 1,
    channelCountMode: 'explicit',
    channelCountInterpretation: 'speakers',
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    processorOptions: { maxChannels: Math.max(1, Math.floor(config.maxChannels || 1)), wasmBinary }
  });
}
