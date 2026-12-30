# Noter

Writes down what people say, line by line, in a lined notebook. For lectures, meetings and research interviews.

**Live:** https://aideneichenour.com/Noter/

## What it does

- Writes as you talk, about a second behind, so words have settled by the time they reach the page.
- Labels each voice in a conversation. Click a name to rename that person everywhere, or to move one line to someone else.
- Click any line to edit it, even while recording. Highlight the ones that matter.
- Keeps every page in your browser, with search across all of them.
- Copies the whole page, or downloads it as text, a spreadsheet or a PDF.

## Browsers

| | Writes speech | Labels voices |
| --- | --- | --- |
| Chrome or Edge on a computer | Yes | Yes |
| Safari | Yes, less tested | On a Mac, less tested |
| Phones | Yes | No, because phones rarely let a page use the microphone twice at once |

## How it keeps up

Listening and writing are separate jobs. `js/listener.js` keeps the browser's speech recognition running and restarts it if it stalls. `js/hearing.js` follows its changing guesses, holds on to words the browser drops, and passes a word on once it has held still. The page then writes it, and never takes a written line back, though a word can still be corrected in place.

Browsers stop hearing for a moment whenever speech recognition restarts. In desktop Chrome and Edge, `js/tape.js` keeps up to 40 seconds of sound in memory between the microphone and the recognizer, so whatever was said during a restart is played to the next one. It catches up by skipping silence. If the recognizer goes quiet while someone is talking, the tape rewinds to the last thing it heard.

## How voices are told apart

`js/voice-tracker.js` listens in overlapping 1.5 second windows. A small neural network turns each window into a voiceprint, and similar voiceprints are grouped into people. Groups are worked out again as more is said, so early labels can correct themselves.

On 14 half-minute recordings of real meetings and calls with one to four people, it named the right person for about 92% of the time when one person was talking. The settings were chosen using those same recordings, so expect a little less elsewhere. It struggles with very short replies, people talking over each other, and voices far from the microphone.

## Privacy

Voice labels are worked out on your device, and Noter never saves sound. The short buffer described above is thrown away as it goes. Turning speech into text is done by the browser, and some browsers, including Chrome, send the sound to their own service to do it.

## Run it

There is no build step, but it needs a web server:

```
python3 -m http.server
```

Then open http://localhost:8000. Run the tests with `npm test` (Node 22 or newer).

## Credits

- Voice model: [WeSpeaker](https://github.com/wenet-e2e/wespeaker) CAM++ trained on VoxCeleb, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed here to 8-bit weights to make it smaller.
- [ONNX Runtime Web](https://onnxruntime.ai), MIT.
- [Shantell Sans](https://shantellsans.com) and Schibsted Grotesk, SIL Open Font License 1.1.
