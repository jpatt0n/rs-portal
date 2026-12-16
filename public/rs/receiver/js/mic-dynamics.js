/* global AudioWorkletProcessor, registerProcessor, sampleRate */
// FastEnhancer Base at 48 kHz: 512 samples of overlap and three 128-sample
// blocks of input buffering. Compare the same instant on both channels.
const BASE_DELAY = 896;
const clamp = x => Math.max(0, Math.min(1, x));

class Reactions {
  constructor() {
    this.history = new Float32Array(BASE_DELAY);
    this.offset = 0;
    this.levels = new Float32Array(12);
    this.floor = 0.00002;
    this.minimum = Infinity;
    this.elapsed = 0;
    this.dry = this.wet = this.blend = 0;
  }

  // A laugh can be rejected wholesale by a speech model. Restore some of the
  // aligned original only for sustained bursts above the room's noise floor.
  // Three adjacent 10.7 ms windows exclude isolated keystrokes.
  mix(raw, filtered) {
    let energy = 0;
    for (let i = 0; i < raw.length; i++) energy += raw[i] * raw[i];
    this.levels.copyWithin(0, 1);
    this.levels[11] = energy / raw.length;
    let low = Infinity;
    for (let k = 0; k < 12; k += 4) {
      const a = this.levels;
      low = Math.min(low, (a[k] + a[k + 1] + a[k + 2] + a[k + 3]) / 4);
    }
    // Track the quiet parts quickly, but don't learn a whole phrase as noise.
    this.minimum = Math.min(this.minimum, low);
    if (++this.elapsed === 150) {
      this.floor = this.minimum;
      this.elapsed = 0;
      this.minimum = Infinity;
    }
    if (low < this.floor) this.floor += (low - this.floor) * 0.07;
    const activity = clamp((low / Math.max(0.000003, this.floor) - 2.5) / 4);
    const loss = clamp(1 - 1.55 * Math.sqrt(this.wet / (this.dry + 1e-10)));
    const target = 0.8 * activity * loss;
    const next = this.blend + (target - this.blend) * (target > this.blend ? 0.55 : 0.069);
    let dry = 0, wet = 0;
    for (let i = 0; i < raw.length; i++) {
      const x = this.history[this.offset], y = filtered[i];
      this.history[this.offset] = raw[i];
      this.offset = (this.offset + 1) % BASE_DELAY;
      dry += x * x;
      wet += y * y;
      filtered[i] += (x - y) * (this.blend + (next - this.blend) * i / raw.length);
    }
    this.dry += 0.18 * (dry - this.dry);
    this.wet += 0.18 * (wet - this.wet);
    this.blend = next;
  }
}

class MicrophoneDynamics extends AudioWorkletProcessor {
  constructor() {
    super();
    this.gain = this.limit = 1;
    this.energy = 0;
    this.settings = { volume: 1 };
    this.port.onmessage = ({ data }) => {
      if (data.reactions !== this.settings.reactions) this.reactions = data.reactions ? new Reactions() : null;
      this.settings = data;
    };
  }

  process(inputs, outputs) {
    const out = outputs[0][0];
    const wet = inputs[0][0], raw = inputs[1][0];
    if (!wet) return true;
    out.set(wet);
    if (this.reactions && raw) this.reactions.mix(raw, out);

    const { volume, leveling, limiter } = this.settings;
    const dt = out.length / sampleRate;
    let sum = 0, peak = 0;
    for (const x of out) {
      sum += x * x;
      peak = Math.max(peak, Math.abs(x));
    }
    // RMS over ~150 ms. Hold through pauses. Bound correction to ±9 dB
    // before the user's volume so the slider always has the final say.
    this.energy += (sum / out.length - this.energy) * (1 - Math.exp(-dt / 0.15));
    if (!leveling) this.gain = 1;
    else if (this.energy > 0.0001 && sum / out.length > 0.000032) {
      const goal = Math.min(2.82, Math.max(0.355, 0.071 / Math.sqrt(this.energy)));
      this.gain += (goal - this.gain) * (1 - Math.exp(-dt / (goal < this.gain ? 0.08 : 0.65)));
    }

    // Use the complete render block to catch the first peak of a shout.
    // No additional buffering. Release gradually after the peak.
    const scale = volume * this.gain;
    this.limit = limiter ? Math.min(0.89 / Math.max(peak * scale, 1e-8),
      1 - (1 - this.limit) * Math.exp(-dt / 0.12)) : 1;
    for (let i = 0; i < out.length; i++) out[i] *= scale * this.limit;
    return true;
  }
}
registerProcessor('rs-mic-dynamics', MicrophoneDynamics);

// Instantiated only after pressing Record on the local sound check. No
// encoded files or persistent storage. The output of this tap is silent.
class MicTestRecorder extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.samples = new Float32Array(options.processorOptions.frames);
    this.count = 0;
    this.port.onmessage = () => this.finish();
  }

  finish() {
    if (!this.samples) return;
    this.port.postMessage(this.samples.subarray(0, this.count), [this.samples.buffer]);
    this.samples = null;
  }

  process(inputs) {
    if (!this.samples) return false;
    const input = inputs[0][0];
    if (input) {
      const count = Math.min(input.length, this.samples.length - this.count);
      this.samples.set(input.subarray(0, count), this.count);
      this.count += count;
      if (this.count === this.samples.length) this.finish();
    }
    return !!this.samples;
  }
}
registerProcessor('rs-mic-test', MicTestRecorder);
