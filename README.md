# Dobuki

An open-source app for your computer that connects **your own ChatGPT plan** to anything Dobuki, and lets it react to what happens there.

The first place is [Dobuki TV](https://dobuki.tv), which turns any television or browser into a screen for an AI. Ask for a quiz: the question appears on the TV, you answer with the remote, and the next one comes by itself. Games and other sites can be added.

This is a first version (0.1).

## Start

1. Install [Node.js](https://nodejs.org) 20 or later. Nothing else is needed.
2. Double-click `start-mac.command` or `start-windows.bat`, or run `node dobuki.js`. A page opens at `http://127.0.0.1:8377`.
3. **Connect** the TV with the code on its home screen.
4. **Continue with ChatGPT.** You need a paid plan (Go, Plus, Pro or Business).
5. Ask for something. Keep the program running while you use it.

The page changes with what is on the TV: big buttons when there is a choice to make, player keys during a video. These work without ChatGPT, and for menus that another AI put there. Connections and history are behind ⚙.

On a Mac, the first time, you may have to allow `start-mac.command` in System Settings, Privacy & Security.

## Try it without a TV, or without a plan

Double-click `demo-mac.command` or `demo-windows.bat`, or run `npm run demo`. You get a small test TV in a browser page and a pretend ChatGPT, which only knows a 3-question quiz. It costs nothing and never touches your real sign-ins. One of them can be real:

- `npm run demo -- --real-tv`: the real TV with the pretend ChatGPT
- `npm run demo -- --real-chatgpt`: your ChatGPT plan with the test TV

## Something does not work?

Double-click `check-mac.command` or `check-windows.bat`, or run `npm run check`. It says what works and what does not, and prints no secret. `npm run check -- --ask` also asks ChatGPT one tiny question, which uses a little of your plan.

## What it uses, and what it keeps

- Requests use your ChatGPT plan. Set a limit for this app in [ChatGPT's settings](https://chatgpt.com/settings/usage). No model runs while the app waits for you, only when you write or when something needs an answer.
- It stops by itself after 30 minutes without anything, after 60 reactions in an hour, or when videos follow each other with nobody choosing.
- ChatGPT receives what you write, what the place says (titles, choices, what is on screen when it looks) and your choices there.
- Your sign-ins stay on your computer, in `~/.config/dobuki/credentials.json`, readable only by you. There is no Dobuki account, and nothing about ChatGPT is sent to Dobuki.
- The page answers only to your own computer.

## Make a place

A place is an [MCP](https://modelcontextprotocol.io) server over HTTP, at an address on `dobuki.tv` or `dobuki.net`. Other addresses are refused, because a place's instructions are given to the model. While you make one, `http://localhost:PORT/mcp` works too. (For your own places elsewhere, change `addressOf` in `lib/places.js`.)

- `initialize` gives `instructions`: what this place is, and how to use its tools.
- `tools/list` gives its tools. ChatGPT sees them as one group per place.
- If it needs a sign-in, it answers 401 and describes its OAuth server as MCP says (PKCE, dynamic registration).
- To let ChatGPT react, it offers a tool named **`wait_for_event`**, with a number of `seconds` (45). It answers as soon as something happens, or after that time. Its text is one of these:

```json
{ "event": { "did": "played", "label": "e4" } }
{ "event": { "did": "timer started" }, "answer": false }
{ "event": { "did": "round over" }, "person": false }
{}
```

`event` is anything that describes what happened. `"answer": false` shows it in the app without waking ChatGPT. `"person": false` means that nobody did it: after three in a row, the app stops. `{}` means that nothing happened.

- To let the app's page become its remote, it offers two more tools, which ChatGPT does not see. **`whats_on`** answers `{ "title": "Your move?", "choices": ["Castle", "Attack"] }`, and the page shows them as big buttons (`"choices": []` when there is nothing to choose). **`choose`** gets `{ "choice": "Castle" }` when one is pressed. It must then also be told by `wait_for_event`, as if it had been picked in the place itself.

## Code

| File | |
|---|---|
| `dobuki.js` | the local server and its page |
| `lib/chatgpt.js` | [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source) and requests |
| `lib/places.js` | connecting to places |
| `lib/buddy.js` | asks, waits, reacts |
| `tools/` | the demo, the check, and the test TV: a short example of a place |

`npm test` runs everything against a stand-in for ChatGPT and for the places, and `npm run test:start` starts the double-click files. GitHub runs both on Linux, Mac and Windows at each change.

MIT license. Not affiliated with OpenAI.
