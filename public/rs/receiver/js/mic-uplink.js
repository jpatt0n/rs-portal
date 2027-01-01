/* global AudioWorkletProcessor, registerProcessor, sampleRate */
// Packs mono microphone audio into 5 ms (240-sample at 48 kHz) binary packets for the
// unreliable voice-uplink data channel to bypass WebRTC's fixed NetEQ receive buffer on Unity.
// Packet layout (little-endian): [uint32 seq, uint16 generation, uint16 sampleRateDiv100, int16[N]].
class MicUplinkProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = options?.processorOptions || {};
    this.frames = Math.max(128, opts.frames | 0 || 240);
    this.generation = (opts.generation || 1) & 0xffff;
    this.rateDiv100 = Math.max(1, Math.round(sampleRate / 100)) & 0xffff;
    this.sequence = 0;
    this.active = true;
    this.buf = new Float32Array(this.frames);
    this.pos = 0;
    // A cached, older output module expects the original unwrapped packet.
    this.route = opts.route;
    this.port.onmessage = event => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (Number.isInteger(msg.route)) {
        this.route = msg.route;
        this.pos = 0;
      }
      if (typeof msg.active === 'boolean') {
        if (msg.active && !this.active) {
          this.generation = (this.generation + 1) & 0xffff || 1;
          this.sequence = 0;
        }
        this.active = msg.active;
        this.pos = 0;
      }
    };
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!this.active || !channel) return true;
    for (let i = 0; i < channel.length; i++) {
      this.buf[this.pos++] = channel[i];
      if (this.pos === this.frames) {
        const buffer = new ArrayBuffer(8 + this.frames * 2);
        const view = new DataView(buffer);
        view.setUint32(0, ++this.sequence, true);
        view.setUint16(4, this.generation, true);
        view.setUint16(6, this.rateDiv100, true);
        const pcm = new Int16Array(buffer, 8, this.frames);
        for (let j = 0; j < this.frames; j++) {
          const s = Math.max(-1, Math.min(1, this.buf[j]));
          pcm[j] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
        }
        this.port.postMessage(this.route === undefined ? buffer : { buffer, route: this.route }, [buffer]);
        this.pos = 0;
      }
    }
    return true;
  }
}

registerProcessor('rs-mic-uplink', MicUplinkProcessor);
