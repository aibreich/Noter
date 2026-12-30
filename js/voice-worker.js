import * as ort from '../vendor/ort.wasm.min.mjs';
import { VoiceTracker } from './voice-tracker.js';

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL('../vendor/', import.meta.url).href;

let voice, turns, tracker, queue = Promise.resolve();

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('model ' + res.status);
  return new Uint8Array(await res.arrayBuffer());
}
async function embed({ data, dims }) {
  const out = await voice.run({ [voice.inputNames[0]]: new ort.Tensor('float32', data, dims) });
  return out[voice.outputNames[0]].data;
}
async function segment(sound) {
  const out = await turns.run({ [turns.inputNames[0]]: new ort.Tensor('float32', sound, [1, 1, sound.length]) });
  return out[turns.outputNames[0]].data;
}
const open = async (name) => ort.InferenceSession.create(await download(new URL(`../models/${name}.onnx`, import.meta.url)), { logSeverityLevel: 3 });
const hear = (pcm) => {
  queue = queue.then(async () => {
    if (await tracker?.push(pcm)) postMessage({ type: 'timeline', timeline: tracker.timeline() });
  }).catch((e) => postMessage({ type: 'error', message: String(e) }));
};

onmessage = ({ data: m }) => {
  if (m.type === 'load') {
    const loading = (async () => { if (!voice) { const both = [open('voices'), open('turns')]; [voice, turns] = [await both[0], await both[1]]; } })();
    queue = loading.then(() => postMessage({ type: 'ready' }), (e) => postMessage({ type: 'error', message: String(e) }));
  } else if (m.type === 'begin') {
    { const mine = new VoiceTracker({ segment, embed }, { max: m.max }); queue = queue.then(() => { tracker = mine; }); }
    if (m.port) m.port.onmessage = (e) => hear(e.data);
  } else if (m.type === 'audio') hear(m.pcm);
  else if (m.type === 'finish') queue = queue.then(() => tracker?.finish()).catch(() => {}).then(() => postMessage({ type: 'finished', timeline: tracker?.timeline() ?? [] }));
};
