// npm run demo: try the app with a pretend ChatGPT and a small test TV, both on this computer.
//   npm run demo -- --real-tv        the real dobuki.tv, still the pretend ChatGPT
//   npm run demo -- --real-chatgpt   your ChatGPT plan, with the test TV
import { join } from "node:path";
import { homedir } from "node:os";
import { fakeOpenAI } from "../test/fakes.mjs";
import { testTV } from "./test-tv.js";
import { pretendQuiz } from "./pretend.js";

const real = (what) => process.argv.includes("--real-" + what);
process.env.PORT ||= "8378";
// Not the app's own folder: the demo never touches your real sign-ins.
process.env.DOBUKI_HOME ||= join(homedir(), ".config", "dobuki", "demo");
if (!real("tv")) {
  const tv = await testTV(8379).catch((e) => { console.error(e.code === "EADDRINUSE" ? "The demo may already be running." : e.message); process.exit(1); });
  process.env.DOBUKI_TV = tv.url + "/mcp";
  console.log(`Test TV: ${tv.url}  (open it in another window)`);
}
if (!real("chatgpt")) {
  const ai = await fakeOpenAI(pretendQuiz(), { name: "Pretend ChatGPT", port: 8380 });
  process.env.OPENAI_ISSUER = ai.url;
  process.env.OPENAI_API = ai.url + "/v1";
  console.log("ChatGPT: a pretend one, which only knows a 3-question quiz.");
}
await import("../dobuki.js");
