import * as ort from '../vendor/ort.wasm.min.mjs';
import { VoiceTracker } from './voice-tracker.js';

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('../vendor/', import.meta.url).href;

let session, tracker, queue = Promise.resolve();

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('model ' + res.status);
  return new Uint8Array(await res.arrayBuffer());
}
async function embed({ data, dims }) {
  const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', data, dims) });
  return out[session.outputNames[0]].data;
}
const hear = (pcm) => {
  queue = queue.then(async () => {
    if (await tracker?.push(pcm)) postMessage({ type: 'timeline', timeline: tracker.timeline() });
  }).catch((e) => postMessage({ type: 'error', message: String(e) }));
};

onmessage = ({ data: m }) => {
  if (m.type === 'load') {
    const loading = (async () => { session ??= await ort.InferenceSession.create(await download(new URL('../models/voices.onnx', import.meta.url)), { logSeverityLevel: 3 }); })();
    queue = loading.then(() => postMessage({ type: 'ready' }), (e) => postMessage({ type: 'error', message: String(e) }));
  } else if (m.type === 'begin') {
    { const mine = new VoiceTracker(embed, { max: m.max }); queue = queue.then(() => { tracker = mine; }); }
    if (m.port) m.port.onmessage = (e) => hear(e.data);
  } else if (m.type === 'audio') hear(m.pcm);
  else if (m.type === 'finish') queue.then(() => postMessage({ type: 'finished', timeline: tracker?.timeline() ?? [] }));
};
