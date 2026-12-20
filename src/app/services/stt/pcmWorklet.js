// Runs inside the AudioWorkletGlobalScope (loaded via audioContext.audioWorklet.addModule, see recorder.js) - a separate,
// DOM-free realtime context, not a normal module import site. No app code, no imports: the smallest possible bridge that copies each
// 128-sample block off the audio thread so recording never blocks the UI, then the main thread assembles the full recording.
class PcmRecorderProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0]?.[0]
    if (channel && channel.length) this.port.postMessage(channel.slice(0)) // copy - the engine reuses its buffers between calls
    return true // keep the processor alive for the life of the node
  }
}

registerProcessor('pcm-recorder', PcmRecorderProcessor)
