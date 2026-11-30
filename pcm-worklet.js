class PcmRecorder extends AudioWorkletProcessor {
  constructor({processorOptions} = {}) {
    super();
    const blockSamples = processorOptions?.blockSamples ?? sampleRate * 4;
    this.remote = new Int16Array(blockSamples);
    this.local = processorOptions?.recordMic ? new Int16Array(blockSamples) : null;
    this.used = 0;
    this.samples = 0;
    this.micSquares = 0;
    this.micRanges = [];
    this.micWindow = sampleRate / 10;
    this.previewFrom = 0;
    this.armed = false;
    this.stopped = false;
    this.port.onmessage = ({data}) => {
      if (data === 'begin') this.armed = true;
      if (data !== 'finish' || this.stopped) return;
      this.stopped = true;
      this.emit();
      this.port.postMessage({done: true});
    };
  }

  emit() {
    if (!this.used) return;
    const remote = this.remote.slice(0, this.used).buffer;
    const local = this.local?.slice(0, this.used).buffer || null;
    this.port.postMessage({remote, local, samples: this.samples, micRanges: this.micRanges}, local ? [remote, local] : [remote]);
    this.used = 0;
    this.previewFrom = 0;
    this.micRanges = [];
  }

  emitPreview() {
    const remote = this.remote.slice(this.previewFrom, this.used).buffer;
    const local = this.local?.slice(this.previewFrom, this.used).buffer || null;
    this.previewFrom = this.used;
    this.port.postMessage({preview: true, remote, local, samples: this.samples}, local ? [remote, local] : [remote]);
  }

  process([remote, microphone], [output]) {
    if (this.stopped) return false;
    if (!this.armed) return true;
    const frames = output[0].length;
    for (let i = 0; i < frames; i++) {
      const other = remote[0]?.[i] || 0;
      const mine = microphone[0]?.[i] || 0;
      this.remote[this.used] = Math.max(-1, Math.min(1, other)) * 32767;
      if (this.local) this.local[this.used] = Math.max(-1, Math.min(1, mine)) * 32767;
      this.used++;
      this.micSquares += mine * mine;
      this.samples++;
      if (this.samples % this.micWindow === 0) {
        if (this.micSquares / this.micWindow >= 0.012 ** 2) {
          this.micRanges.push([this.samples - this.micWindow, this.samples]);
        }
        this.micSquares = 0;
      }
      if (this.samples % (sampleRate / 4) === 0) this.emitPreview();
      if (this.used === this.remote.length) this.emit();
    }
    return true;
  }
}

registerProcessor('pcm-recorder', PcmRecorder);
