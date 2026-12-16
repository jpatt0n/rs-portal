/* global AudioWorkletProcessor, registerProcessor */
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
