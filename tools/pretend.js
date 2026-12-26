// What the pretend ChatGPT answers in the demo and the self-test: always the same short quiz.
const QUIZ = [["Which planet is the biggest?", "Jupiter", ["Mars", "Jupiter", "Venus"]], ["How many moons does the Earth have?", "One", ["One", "Two", "None"]], ["What is the Sun?", "A star", ["A planet", "A star", "A moon"]]];
const say = (text) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });

export function pretendQuiz() {
  let at = 0, score = 0;
  return ({ input, tools }) => {
    const last = input.at(-1), group = tools[0].name;
    const call = (name, args) => [{ type: "function_call", id: "fc_" + Math.random(), call_id: "call_" + Math.random(), namespace: group, name, arguments: JSON.stringify({ context: "The demo quiz", ...args }) }];
    if (last.type === "function_call_output") return [say(at ? `Question ${at} is on the TV.` : "The quiz is over.")];
    if (!/^\[event\]/.test(last.content)) { at = 0; score = 0; }
    else if (at && last.content.includes(`"label":"${QUIZ[at - 1][1]}"`)) score++;
    if (at === QUIZ.length) { at = 0; return call("show_message", { text: `${score} out of ${QUIZ.length}!` }); }
    const [title, , options] = QUIZ[at++];
    return call("show_choices", { title, options: options.map((label) => ({ label })) });
  };
}
