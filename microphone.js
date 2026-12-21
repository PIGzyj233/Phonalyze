(() => {
  const installed = new WeakSet();
  const processor = `
    registerProcessor('phonalyze-pcm', class extends AudioWorkletProcessor {
      constructor(options) {
        super();
        this.block = new Float32Array(options.processorOptions.size);
        this.count = 0;
        this.active = true;
        this.port.onmessage = () => { this.active = false; };
      }
      process(inputs) {
        const channel = inputs[0][0];
        if (!this.active) return false;
        if (!channel) return true;
        for (let i = 0; i < channel.length; i++) {
          this.block[this.count++] = channel[i];
          if (this.count === this.block.length) {
            this.port.postMessage(this.block);
            this.count = 0;
          }
        }
        return true;
      }
    });`;

  async function captureNode(ctx, size) {
    if (ctx.audioWorklet && globalThis.AudioWorkletNode) {
      try {
        if (!installed.has(ctx)) {
          if (globalThis.phonalyzeDesktop) {
            await ctx.audioWorklet.addModule('/engine/worklet.js');
          } else {
            const url = URL.createObjectURL(new Blob([processor], { type: 'text/javascript' }));
            try {
              await ctx.audioWorklet.addModule(url);
            } finally {
              URL.revokeObjectURL(url);
            }
          }
          installed.add(ctx);
        }
        return new AudioWorkletNode(ctx, 'phonalyze-pcm', {
          channelCount: 1, channelCountMode: 'explicit', processorOptions: { size }
        });
      } catch (error) {
        // Some browsers block loading an AudioWorklet module from a local page.
        if (!ctx.createScriptProcessor) throw error;
      }
    }
    return ctx.createScriptProcessor(size, 1, 1);
  }

  globalThis.openMic = async function openMic(ctx, onFrame, onInterrupt, echoCancellation=false) {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('Microphone unavailable', 'NotSupportedError');
    const rate = ctx.sampleRate;
    const size = Math.max(256, 2 ** Math.ceil(Math.log2(rate * 0.015)));
    const detect = PitchEngine.createDetector(rate);
    const history = new Float32Array(size * 4);
    const chunks = [];
    let count = 0, stopped = false, source, node;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation, noiseSuppression: false, autoGainControl: false }
    });
    const tracks = stream.getTracks();

    function stop() {
      if (stopped) return;
      stopped = true;
      for (const track of tracks) {
        track.removeEventListener('ended', interrupt);
        track.stop();
      }
      ctx.removeEventListener('statechange', checkState);
      source?.disconnect();
      node?.disconnect();
      if (node?.port) {
        node.onprocessorerror = node.port.onmessage = node.port.onmessageerror = null;
        node.port.postMessage('stop');
        node.port.close();
      } else if (node) node.onaudioprocess = null;
    }
    function interrupt() {
      if (stopped) return;
      stop();
      onInterrupt();
    }
    function cancel() {
      stop();
      count = chunks.length = 0;
    }
    function checkState() {
      if (ctx.state !== 'running') interrupt();
    }
    function receive(block) {
      if (stopped) return;
      try {
        chunks.push(block);
        count += block.length;
        history.copyWithin(0, block.length);
        history.set(block, history.length - block.length);
        let sum = 0;
        for (let i = 0; i < block.length; i++) sum += block[i] * block[i];
        onFrame({ time: count / rate, ...detect(history), rms: Math.sqrt(sum / block.length) });
      } catch {
        interrupt();
      }
    }

    try {
      node = await captureNode(ctx, size);
      if (ctx.state !== 'running' || !tracks.some(t => t.readyState === 'live')) {
        throw new DOMException('Microphone stopped', 'NotReadableError');
      }
      source = ctx.createMediaStreamSource(stream);
      for (const track of tracks) track.addEventListener('ended', interrupt);
      ctx.addEventListener('statechange', checkState);
      if (node.port) {
        node.port.onmessage = event => receive(event.data);
        node.port.onmessageerror = node.onprocessorerror = interrupt;
      } else {
        node.onaudioprocess = event => receive(event.inputBuffer.getChannelData(0).slice());
      }
      // Keep the graph running. Both processors leave their output silent.
      source.connect(node);
      node.connect(ctx.destination);
    } catch (error) {
      stop();
      throw error;
    }

    return {
      finish() {
        stop();
        const samples = new Float32Array(count);
        let offset = 0;
        for (const chunk of chunks) {
          samples.set(chunk, offset);
          offset += chunk.length;
        }
        cancel();
        return samples;
      },
      cancel
    };
  };
})();
