// The input sender gates the mic on the physical edge. Only the host can turn
// that silence into a private recording. Every failure stays silent until keyup.
export class DirectorMic {
  constructor(channel, routeChanged) {
    this.channel = channel;
    this.routeChanged = routeChanged;
    this.ready = false;
    this.lastPress = 0;
    this.hold = null;
  }

  send(data, take) {
    const channel = this.channel();
    if (channel?.readyState !== 'open') return false;
    if (take) {
      // The acknowledged prefix is one bounded burst. Allow those bytes
      // only while still queued, retaining the normal live backlog limit.
      take.prefixQueued = Math.min(channel.bufferedAmount, take.prefixQueued);
      if (channel.bufferedAmount - take.prefixQueued > 32768) return false;
    }
    try {
      channel.send(data);
      return true;
    } catch {
      return false;
    }
  }

  available(ready) {
    if (!ready) this.cancel();
    if (ready === this.ready) return;
    this.ready = this.send(ready ? 'command-ready' : 'command-off') && ready;
  }

  press(rate) {
    if (this.hold) return;
    if (!this.ready || !Number.isInteger(rate) || rate < 16000 || rate > 96000) {
      this.hold = { phase: 'blocked' };
      this.routeChanged();
      return;
    }
    const press = this.lastPress = this.lastPress % 0x7fffffff + 1;
    const take = this.hold = {
      phase: 'pending', press, rate, started: performance.now(),
      // One second maximum. Never overwrite the beginning with later speech.
      buffer: new Uint8Array(rate * 2), used: 0, samples: 0, prefixQueued: 0,
      chunkBytes: Math.ceil(rate * 0.04 / 128) * 256
    };
    this.routeChanged();
    if (!this.send('command-press:' + press)) {
      this.hold = { phase: 'blocked' };
      this.routeChanged();
      return;
    }
    take.timeout = setTimeout(() => {
      if (this.hold === take && take.phase === 'pending') this.cancel();
    }, 1000);
  }

  listen(id, press) {
    const take = this.hold;
    const validId = Number.isInteger(id) && id > 0 && id <= 0xffffffff;
    if (take?.phase === 'recording' && take.id === id && take.press === press) return;
    const elapsed = performance.now() - take?.started;
    // Allow one chunk for worklet scheduling. A stalled or incomplete
    // prefix must not turn a partial sentence into an authorized command.
    if (!validId || !this.ready || take?.phase !== 'pending' || press !== take.press ||
        elapsed < 300 || elapsed >= 1000 || take.samples + take.chunkBytes / 2 < elapsed * take.rate / 1000) {
      if (validId && id !== take?.id) this.send('command-cancel:' + id);
      this.cancel();
      return;
    }
    clearTimeout(take.timeout);
    take.phase = 'recording';
    take.id = id;
    // Keep the same worklet stamp across acknowledgement. Packets already
    // queued on its port follow this prefix in order, without a gap.
    take.timeout = setTimeout(() => {
      if (this.hold === take) this.cancel();
    }, 10000 - elapsed);
    if (!this.flush(take, true)) this.cancel();
  }

  packet(buffer) {
    const take = this.hold;
    if (!take || take.phase === 'blocked') return;
    // Worklet packets contain an 8-byte voice header and 128 mono S16 samples.
    const seq = buffer.byteLength === 264 ? new DataView(buffer).getUint32(0, true) : null;
    const pending = take.phase === 'pending';
    const limit = pending ? 1 : 10;
    if (seq === null || (take.next !== undefined && seq !== take.next) ||
        take.samples + 128 > take.rate * limit || performance.now() - take.started >= limit * 1000) {
      this.cancel();
      return;
    }
    take.next = (seq + 1) >>> 0;
    take.buffer.set(new Uint8Array(buffer, 8), take.used);
    take.samples += 128;
    take.used += 256;
    if (!pending && take.used === take.chunkBytes && !this.flush(take)) this.cancel();
  }

  flush(take, prefix = false) {
    for (let offset = 0; offset < take.used; offset += take.chunkBytes) {
      const samples = take.buffer.subarray(offset, Math.min(offset + take.chunkBytes, take.used));
      const buffer = new ArrayBuffer(12 + samples.byteLength);
      const header = new DataView(buffer);
      header.setUint32(0, 0x52534331); // RSC1
      header.setUint32(4, take.id, true);
      header.setUint32(8, take.rate, true);
      new Uint8Array(buffer, 12).set(samples);
      if (!this.send(buffer, take)) return false;
      if (prefix) take.prefixQueued += buffer.byteLength;
    }
    take.used = 0;
    return true;
  }

  finish(take, submit) {
    clearTimeout(take.timeout);
    if (take.phase === 'recording') {
      if (!submit || performance.now() - take.started >= 10000 || !this.flush(take) ||
          !this.send('command-end:' + take.id, take)) this.send('command-cancel:' + take.id);
    }
    this.send('command-release:' + take.press);
  }

  cancel(id) {
    const take = this.hold;
    if (!take || take.phase === 'blocked') return;
    if (take.phase === 'recording' && id !== undefined && id !== take.id) return;
    this.finish(take, false);
    this.hold = { phase: 'blocked' };
    this.routeChanged();
  }

  release() {
    const take = this.hold;
    if (!take) return;
    if (take.phase !== 'blocked') this.finish(take, true);
    this.hold = null;
    this.routeChanged();
  }
}
