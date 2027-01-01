// Offline stand-in for `agy acp` (ACP 1.5.3). Frame shapes come from fixtures/acp-1.5.3.json, copied from a recorded
// probe. It talks only over stdio, writes only the log it is given, and never reaches the network or real AGY.
// Use: require("<this file>")({ log, mode, release }) inside a shim that is passed to createRbfAgy({ executable }).
// A prompt starting `[name]` picks a scenario below; any other prompt gets three text chunks and a normal result.
"use strict";
const fs = require("node:fs");
const fixture = JSON.parse(fs.readFileSync(require("node:path").join(__dirname, "fixtures", "acp-1.5.3.json"), "utf8"));

module.exports = function run(cfg) {
	const modes = new Set(String(cfg.mode || "").split(",").filter(Boolean));
	// `whole`: long texts are logged as they came.
	const longest = modes.has("whole") ? 10_000 : 300;
	const shrink = v => JSON.parse(JSON.stringify(v, (_k, x) => typeof x === "string" && x.length > longest ? `<${x.length} chars>` : x));
	const record = x => fs.appendFileSync(cfg.log, JSON.stringify(x) + "\n");
	let held;
	const write = text => { if (held === undefined) process.stdout.write(text); else held += text; };
	const merge = () => { held = ""; setImmediate(() => { const all = held; held = undefined; write(all); }); };
	const send = frame => { record({ out: shrink(frame) }); write(JSON.stringify(frame) + "\n"); };
	const result = (id, value) => send({ jsonrpc: "2.0", id, result: value });
	const error = (id, code, message = "fake error") => send({ jsonrpc: "2.0", id, error: message === null ? { code } : { code, message } });
	// Mode `ids` is AGY 1.6.0 (probes 2026-12-18): each answer chunk carries its step's id, and steps count my messages too; `session/fork` copies a conversation up to an id, and `session/load` replays one.
	const ids = modes.has("ids"), storeFile = cfg.log + ".conversations.json";
	const store = () => { try { return JSON.parse(fs.readFileSync(storeFile, "utf8")); } catch { return {}; } };
	const keep = all => fs.writeFileSync(storeFile, JSON.stringify(all));
	const opened = (sid, steps = []) => { if (ids) { const all = store(); all[sid] ??= steps; keep(all); } };
	const step = (sid, role, text, same = false) => { const all = store(), steps = all[sid] ??= []; const last = steps.at(-1); if (same && last?.role === role) last.text += text; else steps.push({ role, text, id: "step-" + steps.length }); keep(all); return steps.at(-1).id; };
	const notify = (sessionId, update) => {
		if (ids && update.sessionUpdate === "agent_message_chunk" && update.messageId === undefined) update = { ...update, messageId: step(sessionId, "agent", update.content.text, true) };
		send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update } });
	};
	const sleep = ms => new Promise(r => setTimeout(r, ms));
	// Mode `cmd-overloaded` adds a command whose name Pi's retry check takes for "overloaded", so a refusal that names it carries a word Pi's retry check would take for a server error (the provider writes it apart so Pi starts no retry).
	// pi-21.11: mode `no-compact` lists AGY's commands without `compact`, as an AGY older than 1.5.15 would.
	const commandsUpdate = () => modes.has("no-compact") ? { ...fixture.availableCommands, availableCommands: fixture.availableCommands.availableCommands.filter(c => c.name !== "compact") } : modes.has("cmd-overloaded") ? { ...fixture.availableCommands, availableCommands: [...fixture.availableCommands.availableCommands, { name: "overloaded", description: "A command named like a transient server error." }] } : fixture.availableCommands;
	// An image block of a `session/prompt` is logged by what it is, never by its bytes: its type, `data` length, the sha256 of `data` (the base64 string, as Pi saved it) and the decoded width and height.
	// A test then proves what reached AGY without a megabyte of base64 in the log.
	const sizeOf = buf => {
		if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
		if (buf.length > 10 && buf.toString("latin1", 0, 3) === "GIF") return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
		if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
			for (let i = 2; i + 9 < buf.length;) {
				if (buf[i] !== 0xff) { i++; continue; }
				const marker = buf[i + 1];
				if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
				i += 2 + buf.readUInt16BE(i + 2);
			}
		}
		if (buf.length > 30 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") {
			const kind = buf.toString("latin1", 12, 16);
			if (kind === "VP8X") return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
			if (kind === "VP8 ") return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
			if (kind === "VP8L") { const bits = buf.readUInt32LE(21); return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }; }
		}
		return {};
	};
	const imageRow = b => ({ type: "image", mimeType: b.mimeType, dataLength: String(b.data || "").length, sha256: require("node:crypto").createHash("sha256").update(String(b.data || "")).digest("hex"), ...sizeOf(Buffer.from(String(b.data || ""), "base64")) });
	const logged = m => m && m.params && Array.isArray(m.params.prompt) ? { ...m, params: { ...m.params, prompt: m.params.prompt.map(b => b && b.type === "image" ? imageRow(b) : b) } } : m;
	const waiters = new Map();
	const wakes = { current: null }; // the wake scenario running after a turn, so a session/cancel can stop it
	const wakeGo = require("node:path").join(require("node:path").dirname(cfg.release), "wake-go");
	// A question is also logged by its tool call id, as a plain line a test can wait for: a screen's text repeats whenever Pi redraws it, and the log doesn't.
	const ask = (id, method, params) => new Promise(resolve => { waiters.set(id, resolve); if (method === "elicitation/create") record({ questionAsked: params.toolCallId }); send({ jsonrpc: "2.0", id, method, params }); });
	// One one-choice question, and one permission request for a command, as the scenarios below that hold several requests at once send them.
	const oneQuestion = (sid, toolCallId) => ({
		sessionId: sid, toolCallId, mode: "form", message: "The agent has a question.",
		requestedSchema: { type: "object", properties: { q1: { type: "string", title: "What is your favourite colour?", oneOf: [{ const: "1", title: "(Recommended) Blue" }, { const: "2", title: "Red" }, { const: "3", title: "Green" }] } } },
	});
	// The same question with the write-in AGY pairs with it (`q1_other`), so its form has a field for a note.
	const oneQuestionWithOther = (sid, toolCallId) => {
		const form = oneQuestion(sid, toolCallId);
		form.requestedSchema.properties.q1_other = { type: "string", title: "Other", description: "Optional free-form answer to: What is your favourite colour?" };
		return form;
	};
	const commandRequest = (sid, toolCallId, cmd) => ({ ...fixture.permissionParams, sessionId: sid, toolCall: { ...fixture.permissionParams.toolCall, toolCallId, title: cmd, args: { ...fixture.permissionParams.toolCall.args, CommandLine: cmd }, rawInput: { ...fixture.permissionParams.toolCall.rawInput, CommandLine: cmd } } });

	record({ args: process.argv.slice(2), cwd: process.cwd(), pwd: process.env.PWD });
	// Mode `agy-1.5.14`: the models and thinking levels real AGY 1.5.14 offers (zero-prompt config check of 2026-11-22, agy-1.5.14-noprompt/config-check-output.txt). It starts on Neon at high.
	// The levels depend on the model. An Orchestrator offers none and has no thought_level option at all. A level the current model does not offer is clamped to its highest, as AGY does.
	const m114 = modes.has("agy-1.5.14");
	// The recorded 1.5.3 options hold two Gemini models; Pi now offers only Gemini ones, so the default mode also offers the Gemini ids the tests switch to (AGY 1.5.14's names).
	const EXTRA_GEMINI = [{ value: "gemini-4-neon", name: "Gemini 4 Neon" }, { value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }, { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" }];
	const LEVELS114 = { "gemini-4-neon": ["low", "medium", "high", "xhigh"], "gemini-4-hydrogen": ["low", "medium", "high", "xhigh"], "gemini-4-argon": ["low", "medium", "high"], "gemini-3.8-flash": ["low", "medium", "high"], "claude-opus-5-5": ["low", "medium", "high"], "claude-sonnet-5-5": ["low", "medium", "high"], "gemini-pro-orchestrator-neon": [], "gemini-pro-orchestrator-g1-pro": [], "gpt-oss-120b-medium": [] };
	const state = m114 ? { sessionId: null, model: "gemini-4-neon", thought_level: "high", turn: 0 } : { sessionId: null, model: "gemini-4-argon", thought_level: "medium", turn: 0 };
	// Where a config_option_update echo lands relative to its set_config_option reply (see the `echo:` modes in the header comment of the tests).
	// `echo:same-chunk:<model|thought_level|all>` writes the reply and its echo in one stdout write for the named call (or both), as the client meets them when it reads late: the echo follows its reply on the wire, in the same read.
	const [echoMode, echoArg] = ([...modes].find(x => x.startsWith("echo:")) || "echo:recorded").slice(5).split(":");
	const slowSet = Number(([...modes].find(x => x.startsWith("slow-set:")) || "slow-set:0").slice(9));
	const heldEchoes = [];
	let echoTimers = 0;
	const later = (fn, ms) => { echoTimers++; setTimeout(() => { echoTimers--; fn(); }, ms); };
	let pendingModelEcho = null, beforeReplyDone = false;
	let activePrompt = null;
	// pi-21.15.2: one AGY turn that later prompts join, as real AGY 1.5.30 did on 2026-12-13 (rb-drive agents/v0.x/pi-21.15/agy-steer-test-2026-12-13). A prompt sent while the turn runs closes the prompt open
	// before it 4 ms later with a bare `end_turn`, and AGY answers every message it got in its next reply. While a permission request is open it refuses the new prompt with -32603, and the turn goes on.
	// The `steer-*` scenarios run on it. `st.open` is the prompt AGY answers last; none while AGY carries on by itself after its turn's reply.
	let steer = null, countSent = false;
	const steerTurn = (turn, sid) => {
		turn.settled = true; // session/cancel and the reply belong to the steer turn now, not to this prompt alone
		if (activePrompt === turn) activePrompt = null;
		// Real AGY's first count of a session is 0, sent after the first prompt: Pi compares the next count with it.
		if (!countSent) { countSent = true; notify(sid, { sessionUpdate: "usage_update", used: 0, size: 1048576 }); }
		return steer = { sid, open: turn.id, inbox: [], answered: 0, asking: 0, cancelled: false, done: false, used: 29000, poke: null, cancelDelay: 0, onJoin: null };
	};
	// A step's end, as AGY marks it: a `usage_update` with a changed count. AGY's own steps after its turn carry no `turnUsage`.
	const stepEnd = (st, withTurn = true) => {
		st.used += 150;
		notify(st.sid, { sessionUpdate: "usage_update", used: st.used, size: 1048576, ...(withTurn ? { _meta: { antigravity: { turnUsage: { inputTokens: st.used - 100, outputTokens: 100, cachedReadTokens: 0, cachedWriteTokens: 0, thoughtTokens: 50, totalTokens: st.used } } } } : {}) });
	};
	// Waits `ms`, less on a cancel, and with `forMessage` less when a message AGY hasn't answered arrives.
	const steerWait = (st, ms, forMessage = false) => new Promise(resolve => {
		let timer;
		const done = () => { clearTimeout(timer); if (st.poke === poke) st.poke = null; resolve(); };
		const poke = () => { if (st.cancelled || (forMessage && st.inbox.length > st.answered)) done(); };
		timer = setTimeout(done, Math.max(0, ms));
		st.poke = poke;
		poke();
	});
	const steerAnswer = (st, withTurn = true) => {
		const fresh = st.inbox.slice(st.answered);
		st.answered = st.inbox.length;
		notify(st.sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Got: " + fresh.join(" | ") } });
		stepEnd(st, withTurn);
	};
	const steerEnd = (st, stopReason = "end_turn") => {
		if (st.done) return;
		st.done = true;
		if (steer === st) steer = null;
		if (st.open !== null) { const open = st.open; st.open = null; result(open, { stopReason, usage: fixture.usage }); }
	};
	const cmdStart = (st, toolCallId, cmd, extra = {}) => {
		notify(st.sid, { sessionUpdate: "tool_call", toolCallId, name: "run_command", args: { CommandLine: cmd, ...extra }, status: "in_progress", kind: "execute", title: cmd, rawInput: { CommandLine: cmd, ...extra } });
		notify(st.sid, { sessionUpdate: "tool_call_update", toolCallId, name: "run_command", args: { CommandLine: cmd, ...extra }, status: "in_progress", kind: "execute", title: cmd, rawInput: { CommandLine: cmd, ...extra } });
	};
	// The closing frame repeats the name and command, as real AGY's did; `idOnly` leaves them out.
	const cmdDone = (st, toolCallId, cmd, output, idOnly = false) => notify(st.sid, idOnly ? { sessionUpdate: "tool_call_update", toolCallId, status: "completed", rawOutput: { output, exit_code: 0 } }
		: { sessionUpdate: "tool_call_update", toolCallId, name: "run_command", args: { CommandLine: cmd }, status: "completed", kind: "execute", title: cmd, rawInput: { CommandLine: cmd }, rawOutput: { output, exit_code: 0 }, content: [{ type: "content", content: { type: "text", text: output } }] });
	const askCommand = async (st, askId, toolCallId, cmd) => {
		notify(st.sid, { sessionUpdate: "tool_call_update", toolCallId, name: "run_command", args: { CommandLine: cmd }, status: "pending", kind: "execute", title: cmd, rawInput: { CommandLine: cmd } });
		st.asking++;
		const reply = await ask(askId, "session/request_permission", commandRequest(st.sid, toolCallId, cmd));
		st.asking--;
		record({ permissionReply: reply, toolCallId });
		return reply;
	};
	/** `refimg`: AGY refuses a joining message that carries an image with -32602, 30 ms later, as real AGY did, and its turn goes on. */
	const refuseImages = (joinId, _joined, imgs) => { if (!imgs.length) return; setTimeout(() => error(joinId, -32602, 'Invalid prompt: media[1] mime_type "image/gif" is not supported by model'), 30); return false; };
	const REFUSED_WHILE_ASKING = sid => `Can't add this prompt to session ${sid}: the running prompt is waiting for a permission or question answer; answer it or send session/cancel, then send this prompt again`;
	/** A prompt sent while a steer turn runs joins it. `onJoin` returning false has answered the prompt itself. */
	function steerJoin(st, id, text, images) {
		record({ steerJoin: text, images: images.length });
		if (st.onJoin && st.onJoin(id, text, images) === false) return;
		if (st.asking > 0) return error(id, -32603, REFUSED_WHILE_ASKING(st.sid));
		const before = st.open;
		st.open = id;
		st.inbox.push(text);
		if (before !== null) setTimeout(() => result(before, { stopReason: "end_turn" }), 4);
		st.poke?.();
	}
	// AGY 1.5.14 sends `usage_update` at session start, after each model call and after a model or effort change; mode `usage-updates` makes the fake do the same.
	const usageOn = modes.has("usage-updates");
	// Mode `context-counts`: each session opens with `{ used: 0, size: 1048576 }`, as real AGY 1.5.30 does. A plain prompt (one model call) then gets the next count.
	// Send the count after a turn only once the test writes `after-turn` beside `release`, which it does after Pi has saved the turn. Only the newest turn waits: if a second turn ends before `after-turn` is written, the earlier turn's after-turn count is never sent. `[no-count]` gets none, `[repeat-count]` sends the same count twice.
	const countsOn = modes.has("context-counts");
	let countN = 0;
	const nextCount = (sid, n = ++countN) => notify(sid, { sessionUpdate: "usage_update", used: 30000 + 1000 * n, size: 1048576 });
	const afterTurnFile = require("node:path").join(require("node:path").dirname(cfg.release), "after-turn");
	let afterWaiter = 0;
	const countAfterTurn = async sid => {
		const mine = ++afterWaiter;
		while (afterWaiter === mine && !fs.existsSync(afterTurnFile)) await sleep(10);
		if (afterWaiter !== mine) return;
		try { fs.unlinkSync(afterTurnFile); } catch { return; }
		nextCount(sid);
		record({ countAfterTurn: true });
	};
	const usage = sid => { if (usageOn) notify(sid, fixture.usageUpdate); else if (countsOn) notify(sid, { sessionUpdate: "usage_update", used: 0, size: 1048576 }); };
	const flushEchoes = () => { while (heldEchoes.length) heldEchoes.shift()(); };
	const configOptions = () => m114 ? fixture.sessionNew.configOptions.flatMap(o => o.id === "model" ? [{ ...o, currentValue: state.model, options: Object.keys(LEVELS114).map(value => ({ value, name: value })) }] : o.id === "thought_level" ? (LEVELS114[state.model].length ? [{ ...o, currentValue: state.thought_level, options: LEVELS114[state.model].map(value => ({ value, name: value })) }] : []) : [o]) : fixture.sessionNew.configOptions.map(o => o.id === "model" ? { ...o, currentValue: state.model, options: modes.has("lacks-flash") ? o.options.filter(x => x.value !== "gemini-3.8-flash") : [...o.options, ...EXTRA_GEMINI.filter(x => !o.options.some(y => y.value === x.value))] } : o.id === "thought_level" ? { ...o, currentValue: state.thought_level } : o);

	const compactEnding = ([...modes].find(x => x.startsWith("compact:")) || "compact:ok").slice(8);
	async function prompt(id, params) {
		const text = (params.prompt || []).filter(b => typeof b.text === "string").map(b => b.text).join("\n");
		const images = (params.prompt || []).filter(b => b && b.type === "image").map(imageRow);
		const scenario = text === "/compact" ? "compact" : (/^\[([\w-]+)\]/.exec(text) || [])[1];
		const sid = params.sessionId;
		if (ids) step(sid, "user", text);
		if (steer && !steer.done && steer.sid === sid) return steerJoin(steer, id, text, images);
		const turn = { id, sid, cancelled: false, settled: false, onCancel: null };
		activePrompt = turn;
		const chunk = t => notify(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: t } });
		const end = (stopReason = "end_turn") => {
			if (turn.settled) return;
			turn.settled = true;
			if (activePrompt === turn) activePrompt = null;
			result(id, { stopReason, usage: fixture.usage });
			if (usageOn) setTimeout(() => { usage(sid); record({ usageAfterTurn: true }); }, 5); // between turns
			else if (countsOn && !turn.noCount) void countAfterTurn(sid);
		};
		// pi-21.9: AGY 1.5.32's `invoke_subagent` frames (probe 2026-12-16): one `tool_call` carrying Prompt, Role and TypeName, and its `completed` update 18 ms later, which is the dispatch and not the result.
		const subagentCall = (toolCallId, rawInput, name = "invoke_subagent", status = "in_progress") => notify(sid, { sessionUpdate: "tool_call", toolCallId, name, kind: "other", title: "Run " + name, status, rawInput });
		const subagentUpdate = (toolCallId, status, name = "invoke_subagent") => notify(sid, { sessionUpdate: "tool_call_update", toolCallId, name, kind: "other", title: "Run " + name, status });
		const FILE_READER = { Prompt: "Read the file code.txt and report the code word in it.", Role: "File Reader", TypeName: "research" };
		const VERSION_CHECKER = { Prompt: "Read package.json and report the version field.", Role: "Version Checker", TypeName: "research" };
		// `bypass` is AGY asking to run the command outside its sandbox: BypassSandbox: true in both the arguments and rawInput (Tom's row 64).
		const permCommand = async (toolCallId, title, cmd, afterText, bypass = false) => {
			const extra = bypass ? { BypassSandbox: true } : {};
			const toolCall = { ...fixture.permissionParams.toolCall, toolCallId, title, args: { ...fixture.permissionParams.toolCall.args, CommandLine: cmd, ...extra }, rawInput: { ...fixture.permissionParams.toolCall.rawInput, CommandLine: cmd, ...extra } };
			notify(sid, { sessionUpdate: "tool_call", toolCallId, name: "run_command", status: "in_progress", kind: "execute", title, rawInput: { CommandLine: cmd } });
			notify(sid, { sessionUpdate: "tool_call_update", toolCallId, name: "run_command", status: "pending", kind: "execute", title, rawInput: { CommandLine: cmd } });
			const reply = await ask("1", "session/request_permission", { ...fixture.permissionParams, sessionId: sid, toolCall });
			record({ permissionReply: reply });
			if (turn.settled) return;
			if (reply?.outcome?.outcome === "selected" && reply.outcome.optionId === "allow") {
				notify(sid, { sessionUpdate: "tool_call_update", toolCallId, name: "run_command", status: "in_progress", kind: "execute", title });
				notify(sid, { sessionUpdate: "tool_call_update", toolCallId, name: "run_command", status: "completed", kind: "execute", title, rawInput: { CommandLine: cmd }, rawOutput: { output: "a.txt\nb.txt", exit_code: 0 }, content: [{ type: "content", content: { type: "text", text: "a.txt\nb.txt" } }] });
				chunk(afterText);
				return end();
			}
			notify(sid, { sessionUpdate: "tool_call_update", toolCallId, name: "run_command", status: "failed", kind: "execute", title, rawInput: { CommandLine: cmd } });
			return end();
		};
		try {
			state.turn++;
			flushEchoes(); // echoes held until the prompt arrives (echo:after-prompt, echo:model-after-prompt)
			// A real turn outlasts the echoes of the calls before it, so a turn starts only once the echoes in flight have landed. A test that wants a late echo asks for one (echo:after-prompt, [late-echo]).
			while (echoTimers > 0) await sleep(2);
			if (turn.settled) return;
			// The log shortens a string over 300 characters, so a long prompt (a skill's steps, say) is also logged by its first and last words.
			if (text.length > 300) record({ promptEdges: { length: text.length, head: text.slice(0, 60), tail: text.slice(-40), skillCommand: text.includes("/skill:") } });
			notify(sid, { sessionUpdate: "user_message_chunk", content: { type: "text", text } });
			switch (scenario) {
				// `/compact` as AGY 1.6.1 answers it, from the probes in agents/pi-21.11/test-results/compact-probe-*: `end_turn` with no text and no message id, after one `usage_update` of the summarizing call's size, and the same count again once idle.
				case "compact": {
					turn.noCount = true;
					const sized = () => notify(sid, { sessionUpdate: "usage_update", used: 66196, size: 1048576 });
					const done = () => { end(); setTimeout(sized, 5); };
					sized();
					switch (compactEnding) {
						case "hold":
							while (!turn.settled && !fs.existsSync(cfg.release)) await sleep(10);
							if (turn.settled) return;
							return done();
						case "wake": { done(); await sleep(60); notify(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "On my own." } }); await sleep(20); notify(sid, { sessionUpdate: "usage_update", used: 40000, size: 1048576 }); return; }
						// The endings AGY's /compact has not been seen to give, one for each line of the copy table.
						case "thought": notify(sid, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Summarizing." } }); return done();
						case "newline": chunk("\n\n"); return done();
						case "words": chunk("\nI can't compact this right now."); return done();
						case "words-ansi": chunk("\n\u001b[31mNo\u001b[0m.\n"); return done();
						case "tool": notify(sid, { sessionUpdate: "tool_call", toolCallId: "call_compact", name: "run_command", status: "in_progress", kind: "execute", title: "ls", rawInput: { CommandLine: "ls" } }); return done();
						case "refuse": turn.settled = true; return error(id, -32602, "Invalid prompt: compaction is not available now.");
						case "refuse-none": turn.settled = true; return error(id, -32602, null);
						case "error": turn.settled = true; return error(id, -32603, "Internal error");
						case "max-tokens": return end("max_tokens");
						case "diverge": notify(sid, { sessionUpdate: "config_option_update", configOptions: configOptions().map(o => o.id === "model" ? { ...o, currentValue: "claude-opus-5-5" } : o) }); return done();
						case "die": process.exit(2); return;
						case "hold-die": // stays open until the release file appears, then the process dies
							while (!turn.settled && !fs.existsSync(cfg.release)) await sleep(10);
							if (turn.settled) return;
							process.exit(2); return;
						default: return done();
					}
				}
				case "empty": return end();
				case "thought": notify(sid, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Thinking it over." } }); chunk("Done."); return end();
				case "hold":
					while (!turn.settled && !fs.existsSync(cfg.release)) await sleep(10);
					if (turn.settled) return;
					chunk("Released.");
					return end();
				// pi-21.9: `subagent-hold` sends one subagent, `subagents` two, each dispatch completed 18 ms later; then the turn stays open until the release file appears or Esc cancels it, as AGY 1.5.15 and later hold a turn open until its subagents finish.
				case "subagents": case "subagent-hold": {
					subagentCall("call_sub_1", FILE_READER);
					await sleep(18); subagentUpdate("call_sub_1", "completed");
					if (scenario === "subagents") { await sleep(30); subagentCall("call_sub_2", VERSION_CHECKER); await sleep(18); subagentUpdate("call_sub_2", "completed"); }
					while (!turn.settled && !fs.existsSync(cfg.release)) await sleep(10);
					if (turn.settled) return;
					chunk("The subagents reported.");
					return end();
				}
				case "subagent-maxtokens": subagentCall("call_sub_1", FILE_READER); await sleep(18); subagentUpdate("call_sub_1", "completed"); chunk("cut off"); return end("max_tokens");
				// A subagent call AGY holds for Tom's approval: `pending`, and no update until the release file appears.
				case "subagent-pending": {
					subagentCall("call_sub_1", FILE_READER, "invoke_subagent", "pending");
					while (!turn.settled && !fs.existsSync(cfg.release)) await sleep(10);
					if (turn.settled) return;
					subagentUpdate("call_sub_1", "completed"); chunk("Approved."); return end();
				}
				case "subagent-failed": subagentCall("call_sub_1", FILE_READER); await sleep(18); subagentUpdate("call_sub_1", "failed"); chunk("No subagent started."); return end();
				// The shapes AGY might send one day: a string, an array, a number in place of a name, and another tool whose name only starts like the subagent's.
				case "subagent-odd":
					subagentCall("call_odd_1", "text"); subagentCall("call_odd_2", ["Role"]); subagentCall("call_odd_3", { Role: 5 }); subagentCall("call_odd_4", { Role: "Not a subagent" }, "invoke_subagent_v2");
					await sleep(18); for (const id of ["call_odd_1", "call_odd_2", "call_odd_3"]) subagentUpdate(id, "completed"); subagentUpdate("call_odd_4", "completed", "invoke_subagent_v2");
					chunk("Odd shapes sent."); return end();
				// One subagent, then a frame over the limit: the link to AGY is lost with the turn open and the subagent still working.
				case "subagent-lost": {
					subagentCall("call_sub_1", FILE_READER);
					await sleep(18);
					const head = '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"' + sid + '","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"', tail = '"}}}}';
					write(head + "y".repeat(2 * 1024 * 1024 - Buffer.byteLength(head + tail) + 1) + tail + "\n"); return;
				}
				case "hold-partial":
					chunk("Partial before cancel.");
					while (!turn.settled && !fs.existsSync(cfg.release)) await sleep(10);
					if (turn.settled) return;
					chunk("Released.");
					return end();
				// pi-21.15: `steer-background` says STARTED, ends a step and keeps the turn open for 5 s (rbf-agy-steer-rpc.test.ts times its messages on this 5 s), as AGY does while a background command runs, and answers a
				// message that joins at once. `steer-cancel` says STARTED and, once cancelled, takes 1.8 s to reply.
				case "steer-background": {
					const st = steerTurn(turn, sid);
					chunk("STARTED");
					stepEnd(st);
					const until = Date.now() + 5000;
					while (!st.cancelled && Date.now() < until) {
						await steerWait(st, until - Date.now(), true);
						if (!st.cancelled && st.inbox.length > st.answered) steerAnswer(st);
					}
					if (st.cancelled) return;
					chunk("Background finished.");
					stepEnd(st);
					return steerEnd(st);
				}
				case "steer-cancel": {
					const st = steerTurn(turn, sid);
					st.cancelDelay = 1800;
					chunk("STARTED");
					stepEnd(st);
					while (!st.cancelled) {
						await steerWait(st, 120000, true);
						if (!st.cancelled && st.inbox.length > st.answered) steerAnswer(st);
					}
					return;
				}
				// A command AGY was already allowed to run (`ms=` long, 3 s by default, 10 s for `steer-two`). With a message waiting when it finishes, AGY answers it and starts nothing else; without, its plan goes on with a
				// second command. `ask` asks a question first, `perm` asks for approval first, `idonly` sends a closing frame with only the id, `diverge` has AGY change its own model just after a message joins, `refimg` refuses a message with an image.
				case "steer-command": case "steer-two": {
					const st = steerTurn(turn, sid);
					const ms = Number((/\bms=(\d+)/.exec(text) || [])[1] || (scenario === "steer-two" ? 10000 : 3000)), cmd = "sleep 5 && echo one";
					if (/\bdiverge\b/.test(text)) st.onJoin = () => { setTimeout(() => notify(sid, { sessionUpdate: "config_option_update", configOptions: configOptions().map(o => o.id === "model" ? { ...o, currentValue: "claude-opus-5-5" } : o) }), 20); };
					if (/\brefimg\b/.test(text)) st.onJoin = refuseImages;
					chunk("STARTED");
					stepEnd(st);
					if (/\bask\b/.test(text)) {
						st.asking++;
						record({ elicitationReply: await ask("steer-q-1", "elicitation/create", oneQuestion(sid, "call_steer_q")) });
						st.asking--;
						if (st.cancelled) return;
					}
					cmdStart(st, "call_steer_1", cmd);
					if (/\bperm\b/.test(text)) {
						await askCommand(st, "steer-perm-1", "call_steer_1", cmd);
						if (st.cancelled) return;
						notify(sid, { sessionUpdate: "tool_call_update", toolCallId: "call_steer_1", name: "run_command", args: { CommandLine: cmd }, status: "in_progress", kind: "execute", title: cmd });
					}
					await steerWait(st, ms);
					if (st.cancelled) return;
					cmdDone(st, "call_steer_1", cmd, "one\n", /\bidonly\b/.test(text));
					if (st.inbox.length > st.answered) { steerAnswer(st); return steerEnd(st); }
					chunk("Next.");
					stepEnd(st);
					cmdStart(st, "call_steer_2", "sleep 1 && echo two");
					await steerWait(st, 300);
					if (st.cancelled) return;
					cmdDone(st, "call_steer_2", "sleep 1 && echo two", "two\n");
					if (st.inbox.length > st.answered) steerAnswer(st);
					else { chunk("All done."); stepEnd(st); }
					return steerEnd(st);
				}
				// 20 pieces of text over 2 s, with a title frame and a background command's update after piece 10, then the step's end. Before the first piece: the command list, a title and a zero count, none of them a
				// step, then a quick `ls` whose tool call ends one 50 ms before the text starts. `perm`: after the text, a tool call 3 ms later and its approval request 12 ms after that, as real AGY sends them.
				case "steer-text": {
					const st = steerTurn(turn, sid);
					notify(sid, commandsUpdate());
					notify(sid, { sessionUpdate: "session_info_update", title: "Twenty pieces" });
					notify(sid, { sessionUpdate: "usage_update", used: 0, size: 1048576 });
					await steerWait(st, 400);
					if (st.cancelled) return;
					cmdStart(st, "call_text_ls", "ls");
					cmdDone(st, "call_text_ls", "ls", "a.txt\n");
					await steerWait(st, 50);
					for (let i = 0; i < 20 && !st.cancelled; i++) {
						chunk(`p${i} `);
						if (i === 9) {
							notify(sid, { sessionUpdate: "session_info_update", title: "Twenty pieces, half way" });
							notify(sid, { sessionUpdate: "tool_call_update", toolCallId: "call_bg_text", status: "in_progress", rawOutput: { output: "tick" } });
						}
						await steerWait(st, 100);
					}
					if (st.cancelled) return;
					stepEnd(st);
					if (/\bperm\b/.test(text)) {
						const cmd = "echo after-text";
						await sleep(3);
						notify(sid, { sessionUpdate: "tool_call", toolCallId: "call_text_perm", name: "run_command", args: { CommandLine: cmd }, status: "in_progress", kind: "execute", title: cmd, rawInput: { CommandLine: cmd } });
						await sleep(12);
						await askCommand(st, "steer-text-perm", "call_text_perm", cmd);
						if (st.cancelled) return;
						cmdDone(st, "call_text_perm", cmd, "after-text\n");
					}
					await steerWait(st, 3000, true);
					if (st.cancelled) return;
					if (st.inbox.length > st.answered) steerAnswer(st);
					else { chunk("done"); stepEnd(st); }
					return steerEnd(st);
				}
				// An approval in the moment after Pi lets the turn go. By default AGY asks `askAt=` ms (600) after its command starts, so the request waits for the next message. `after`: AGY asks as the next message
				// arrives and refuses that message with -32603, as real AGY did; once the answer is in, the message is sent again and taken.
				// `second=` ms: AGY asks for a second command's approval that long after the first, while the first may still be open. `move`: AGY changes its own model just before it asks. `refimg`: a message with an image is refused.
				case "steer-approval": {
					const st = steerTurn(turn, sid);
					const cmd = "sleep 1 && echo two";
					chunk("STARTED");
					stepEnd(st);
					cmdStart(st, "call_steer_run", "sleep 3 && echo one");
					let asked;
					if (/\bafter\b/.test(text)) {
						st.onJoin = (joinId) => {
							if (asked) return;
							notify(sid, { sessionUpdate: "tool_call", toolCallId: "call_steer_perm", name: "run_command", args: { CommandLine: cmd }, status: "in_progress", kind: "execute", title: cmd, rawInput: { CommandLine: cmd } });
							asked = askCommand(st, "steer-approval-1", "call_steer_perm", cmd); // the request is on the wire before the refusal
							error(joinId, -32603, REFUSED_WHILE_ASKING(sid));
							return false;
						};
						await steerWait(st, 30000, true);
					}
					else {
						if (/\brefimg\b/.test(text)) st.onJoin = refuseImages;
						await steerWait(st, Number((/\baskAt=(\d+)/.exec(text) || [])[1] || 600));
						if (/\bmove\b/.test(text)) notify(sid, { sessionUpdate: "config_option_update", configOptions: configOptions().map(o => o.id === "model" ? { ...o, currentValue: "claude-opus-5-5" } : o) });
						notify(sid, { sessionUpdate: "tool_call", toolCallId: "call_steer_perm", name: "run_command", args: { CommandLine: cmd }, status: "in_progress", kind: "execute", title: cmd, rawInput: { CommandLine: cmd } });
						asked = askCommand(st, "steer-approval-1", "call_steer_perm", cmd);
					}
					const second = /\bsecond=(\d+)/.exec(text), cmd2 = "sleep 1 && echo three";
					if (second) {
						await sleep(Number(second[1]));
						notify(sid, { sessionUpdate: "tool_call", toolCallId: "call_steer_perm2", name: "run_command", args: { CommandLine: cmd2 }, status: "in_progress", kind: "execute", title: cmd2, rawInput: { CommandLine: cmd2 } });
						asked = Promise.all([asked, askCommand(st, "steer-approval-2", "call_steer_perm2", cmd2)]);
					}
					if (st.cancelled) return;
					await asked;
					if (st.cancelled) return;
					cmdDone(st, "call_steer_perm", cmd, "two\n");
					if (second) cmdDone(st, "call_steer_perm2", cmd2, "three\n");
					await steerWait(st, 3000, true);
					if (st.cancelled) return;
					if (st.inbox.length > st.answered) steerAnswer(st);
					else { chunk("done"); stepEnd(st); }
					return steerEnd(st);
				}
				// After its turn's reply AGY carries on by itself, as in round 2's (d): its background command finishes `gap=` ms (300) later, it ends a step with no `turnUsage`, and it runs a second command `ms=` long (3 s).
				// A message that arrives meanwhile is answered after that command, with its own reply. `perm`: AGY asks to run the second command first. `refimg`: a message with an image is refused.
				case "steer-wake": {
					const st = steerTurn(turn, sid);
					const gap = Number((/\bgap=(\d+)/.exec(text) || [])[1] || 300), ms = Number((/\bms=(\d+)/.exec(text) || [])[1] || 3000);
					cmdStart(st, "call_daemon", "sleep 15 && echo finished", { IsDaemon: true });
					chunk("STARTED");
					stepEnd(st);
					if (st.open !== null) { const open = st.open; st.open = null; result(open, { stopReason: "end_turn", usage: fixture.usage }); }
					await steerWait(st, gap);
					if (st.cancelled) return;
					cmdDone(st, "call_daemon", "sleep 15 && echo finished", "finished\n");
					await steerWait(st, 100);
					if (st.cancelled) return;
					stepEnd(st, false);
					if (/\brefimg\b/.test(text)) st.onJoin = refuseImages;
					cmdStart(st, "call_after", "sleep 10 && echo after");
					if (/\bsub\b/.test(text)) { subagentCall("call_sub_1", FILE_READER); await steerWait(st, 18); subagentUpdate("call_sub_1", "completed"); }
					if (/\bperm\b/.test(text)) {
						await askCommand(st, "steer-wake-perm", "call_after", "sleep 10 && echo after");
						if (st.cancelled) return;
					}
					await steerWait(st, ms);
					if (st.cancelled) return;
					cmdDone(st, "call_after", "sleep 10 && echo after", "after\n");
					const tail = Number((/\btail=(\d+)/.exec(text) || [])[1] || 0); // `tail=`: the turn stays open this long after its last frame
					if (tail) await steerWait(st, tail);
					if (st.cancelled || st.done) return;
					if (st.inbox.length > st.answered) { steerAnswer(st); return steerEnd(st); }
					chunk("DONE");
					stepEnd(st, false);
					return steerEnd(st);
				}
				// A command that says nothing for `ms=` (10 s), then ends AGY's turn on the newest prompt. `steer-refused` also refuses a message with an image (-32602), after two frames of that command unless its text says
				// `noframes`, `refdelay=` ms (30) after it arrives. `endfirst`: AGY finishes its turn as that message arrives, and refuses the image after its reply to the earlier prompt.
				case "steer-silent": case "steer-refused": {
					const st = steerTurn(turn, sid);
					const ms = Number((/\bms=(\d+)/.exec(text) || [])[1] || 10000), cmd = "sleep 10", refDelay = Number((/\brefdelay=(\d+)/.exec(text) || [])[1] || 30);
					if (scenario === "steer-refused") st.onJoin = (joinId, joined, imgs) => {
						if (!imgs.length) return;
						if (!/\bnoframes\b/.test(joined)) for (const n of [1, 2]) notify(sid, { sessionUpdate: "tool_call_update", toolCallId: "call_silent", name: "run_command", status: "in_progress", kind: "execute", title: cmd, rawOutput: { output: `tick ${n}` } });
						if (/\bendfirst\b/.test(text)) { cmdDone(st, "call_silent", cmd, ""); chunk("Silent command finished."); stepEnd(st); steerEnd(st); st.poke?.(); }
						setTimeout(() => error(joinId, -32602, 'Invalid prompt: media[1] mime_type "image/gif" is not supported by model'), refDelay);
						return false;
					};
					chunk("STARTED");
					stepEnd(st);
					cmdStart(st, "call_silent", cmd);
					await steerWait(st, ms);
					if (st.cancelled || st.done) return;
					cmdDone(st, "call_silent", cmd, "");
					if (st.inbox.length > st.answered) steerAnswer(st);
					else { chunk("Silent command finished."); stepEnd(st); }
					return steerEnd(st);
				}
				// pi-21.9: AGY's turn that later prompts join (as `steer-silent`): one subagent after the first step, then silence for `ms=` (10 s) before the answer.
				case "steer-subagent": {
					const st = steerTurn(turn, sid);
					if (/\brefimg\b/.test(text)) st.onJoin = refuseImages;
					// `endfirst`: AGY ends its turn as a message with an image joins (with `endreason=`, that stop reason), then refuses the image 30 ms later.
					if (/\bendfirst\b/.test(text)) st.onJoin = (joinId, _joined, imgs) => { if (!imgs.length) return; steerEnd(st, (/\bendreason=(\w+)/.exec(text) || [])[1]); st.poke?.(); setTimeout(() => error(joinId, -32602, 'Invalid prompt: media[1] mime_type "image/gif" is not supported by model'), 30); return false; };
					// `endask`: AGY ends its turn as an image message joins, asks for approval while waking and refuses the join with -32603; the retried message is refused with -32602, or with `endaskok` accepted. `endasksub`: AGY also sends a second subagent while waking, `endasklate` 150 ms later. `endlate`: AGY ends its turn and sends the second subagent 60 ms in, after the -32603, while Pi's approval dialog is still open. `talks`: AGY says something between the retried message and its refusal.
					if (/\bendask\b/.test(text)) { let n = 0; st.onJoin = (joinId, _joined, imgs) => { if (!imgs.length) return; if (n++) { if (/\bendaskok\b/.test(text)) return; if (/\btalks\b/.test(text)) setTimeout(() => chunk("Still at it."), 10); setTimeout(() => error(joinId, -32602, 'Invalid prompt: media[1] mime_type "image/gif" is not supported by model'), 30); return false; } const reopen = () => { steerEnd(st); st.done = false; st.open = null; steer = st; }; const second = () => { subagentCall("call_sub_2", VERSION_CHECKER); subagentUpdate("call_sub_2", "completed"); }; if (/\bendlate\b/.test(text)) { setTimeout(() => { reopen(); second(); }, 60); void askCommand(st, "end-ask", "call_end_ask", "echo x"); } else { reopen(); if (/\bendasksub\b/.test(text)) second(); else if (/\bendasklate\b/.test(text)) setTimeout(second, 150); void askCommand(st, "end-ask", "call_end_ask", "echo x"); } setTimeout(() => error(joinId, -32603, REFUSED_WHILE_ASKING(sid)), 15); return false; }; }
					const ms = Number((/\bms=(\d+)/.exec(text) || [])[1] || 10000);
					chunk("STARTED");
					stepEnd(st);
					// `askat=`: AGY asks for approval that many ms in, and the turn goes on without waiting for the answer.
					const askAt = Number((/\baskat=(\d+)/.exec(text) || [])[1] || 0);
					if (askAt) setTimeout(() => { if (!st.cancelled && !st.done) void askCommand(st, "ask-at", "call_ask_at", "echo y"); }, askAt);
					subagentCall("call_sub_1", FILE_READER);
					await steerWait(st, 18);
					subagentUpdate("call_sub_1", "completed");
					// `sub2=before`: a second subagent 650 ms in, before the reply at `ms`. `sub2=after`: a second one 300 ms after the reply, as AGY waking again between turns.
					const sub2 = (/\bsub2=(before|after)\b/.exec(text) || [])[1];
					const second = async () => { subagentCall("call_sub_2", VERSION_CHECKER); await sleep(18); subagentUpdate("call_sub_2", "completed"); };
					if (sub2 === "before") { await steerWait(st, 650); if (st.cancelled || st.done) return; await second(); }
					await steerWait(st, sub2 === "before" ? Math.max(0, ms - 650) : ms);
					if (st.cancelled || st.done) return;
					if (st.inbox.length > st.answered) steerAnswer(st);
					else if (/\bmute\b/.test(text)) stepEnd(st); // `mute`: the turn ends with a usage update and no text, so nothing is left to show
					else { chunk("The subagent reported."); stepEnd(st); }
					steerEnd(st);
					if (sub2 === "after") { await sleep(300); await second(); }
					// `wakeperm`: after its reply AGY wakes: it sends the second subagent, asks for approval, and refuses a message with an image that joins meanwhile.
					if (/\bwakeperm\b/.test(text)) { st.done = false; st.open = null; steer = st; st.onJoin = refuseImages; await sleep(300); await second(); await askCommand(st, "wake-perm", "call_wake_perm", "echo wake"); await sleep(5000); steerEnd(st); }
					return;
				}
				case "cancel-wait":
					await new Promise(resolve => { turn.onCancel = resolve; });
					return;
				case "perm":
					return await permCommand(fixture.permissionParams.toolCall.toolCallId, "ls -1", "ls -1", "after permission");
				// A permission request that is never answered: AGY dies when the release file appears, with the request still open (cold review F4).
				case "perm-link-lost": {
					const toolCall = { ...fixture.permissionParams.toolCall, toolCallId: "call_link_lost" };
					notify(sid, { sessionUpdate: "tool_call", toolCallId: "call_link_lost", name: "run_command", status: "in_progress", kind: "execute", title: "ls -1", rawInput: { CommandLine: "ls -1" } });
					void ask("1", "session/request_permission", { ...fixture.permissionParams, sessionId: sid, toolCall });
					while (!fs.existsSync(cfg.release)) await sleep(10);
					process.exit(2);
				}
				case "perm-long": {
					const cmd = Array.from({ length: 200 }, (_, i) => `echo line-${i + 1}`).join("\n");
					return await permCommand("call_perm_long", "long command", cmd, "after long permission");
				}
				case "perm-bypass":
					return await permCommand("call_perm_bypass", "touch out.txt", "touch out.txt", "after bypass permission", true);
				// AGY asks again for the same tool call (a shape row 65 may have had; not confirmed on real AGY): a second request with its own rpc id, sent 150 ms after the first and so while the first dialog is open.
				// The second carries BypassSandbox: true. Each reply is logged with the rpc id it answers.
				case "perm-reask": {
					const toolCallId = "call_perm_reask", cmd = "touch out.txt";
					const mk = bypass => ({ ...fixture.permissionParams.toolCall, toolCallId, title: cmd, args: { ...fixture.permissionParams.toolCall.args, CommandLine: cmd, ...(bypass ? { BypassSandbox: true } : {}) }, rawInput: { ...fixture.permissionParams.toolCall.rawInput, CommandLine: cmd, ...(bypass ? { BypassSandbox: true } : {}) } });
					notify(sid, { sessionUpdate: "tool_call", toolCallId, name: "run_command", status: "in_progress", kind: "execute", title: cmd, rawInput: { CommandLine: cmd } });
					notify(sid, { sessionUpdate: "tool_call_update", toolCallId, name: "run_command", status: "pending", kind: "execute", title: cmd, rawInput: { CommandLine: cmd } });
					const first = ask("1", "session/request_permission", { ...fixture.permissionParams, sessionId: sid, toolCall: mk(false) }).then(reply => { record({ permissionReply: reply, rpcId: "1" }); return reply; });
					await sleep(150);
					const second = ask("2", "session/request_permission", { ...fixture.permissionParams, sessionId: sid, toolCall: mk(true) }).then(reply => { record({ permissionReply: reply, rpcId: "2" }); return reply; });
					const replies = await Promise.all([first, second]);
					if (turn.settled) return;
					if (replies[1]?.outcome?.outcome === "selected" && replies[1].outcome.optionId === "allow") {
						notify(sid, { sessionUpdate: "tool_call_update", toolCallId, name: "run_command", status: "completed", kind: "execute", title: cmd, rawInput: { CommandLine: cmd }, rawOutput: { output: "", exit_code: 0 }, content: [] });
						chunk("after re-ask");
					}
					else notify(sid, { sessionUpdate: "tool_call_update", toolCallId, name: "run_command", status: "failed", kind: "execute", title: cmd, rawInput: { CommandLine: cmd } });
					return end();
				}
				case "perm-escape": {
					const cmd = "echo \x1b[31mred\x1b[0m \u202eevil";
					return await permCommand("call_perm_escape", cmd, cmd, "after escape permission");
				}
				case "perm-two": {
					const mk = (toolCallId, cmd) => ({ ...fixture.permissionParams.toolCall, toolCallId, title: cmd, args: { ...fixture.permissionParams.toolCall.args, CommandLine: cmd }, rawInput: { ...fixture.permissionParams.toolCall.rawInput, CommandLine: cmd } });
					const c1 = mk("call_perm_1", "echo one"), c2 = mk("call_perm_2", "echo two");
					notify(sid, { sessionUpdate: "tool_call", toolCallId: c1.toolCallId, name: "run_command", status: "in_progress", kind: "execute", title: "echo one", rawInput: { CommandLine: "echo one" } });
					notify(sid, { sessionUpdate: "tool_call_update", toolCallId: c1.toolCallId, name: "run_command", status: "pending", kind: "execute", title: "echo one", rawInput: { CommandLine: "echo one" } });
					notify(sid, { sessionUpdate: "tool_call", toolCallId: c2.toolCallId, name: "run_command", status: "in_progress", kind: "execute", title: "echo two", rawInput: { CommandLine: "echo two" } });
					notify(sid, { sessionUpdate: "tool_call_update", toolCallId: c2.toolCallId, name: "run_command", status: "pending", kind: "execute", title: "echo two", rawInput: { CommandLine: "echo two" } });
					const replies = await Promise.all([
						ask("1", "session/request_permission", { ...fixture.permissionParams, sessionId: sid, toolCall: c1 }),
						ask("2", "session/request_permission", { ...fixture.permissionParams, sessionId: sid, toolCall: c2 }),
					]);
					record({ permissionReplies: replies });
					if (turn.settled) return;
					for (const [c, r] of [[c1, replies[0]], [c2, replies[1]]]) {
						const cmd = c.rawInput.CommandLine;
						if (r?.outcome?.outcome === "selected" && r.outcome.optionId === "allow") {
							notify(sid, { sessionUpdate: "tool_call_update", toolCallId: c.toolCallId, name: "run_command", status: "completed", kind: "execute", title: cmd, rawInput: { CommandLine: cmd }, rawOutput: { output: cmd + "\n", exit_code: 0 }, content: [{ type: "content", content: { type: "text", text: cmd + "\n" } }] });
						}
						else {
							notify(sid, { sessionUpdate: "tool_call_update", toolCallId: c.toolCallId, name: "run_command", status: "failed", kind: "execute", title: cmd, rawInput: { CommandLine: cmd } });
						}
					}
					if (replies.some(r => r?.outcome?.outcome === "selected" && r.outcome.optionId === "allow")) chunk("after two permissions");
					return end();
				}
				case "perm-between":
					chunk("Done.");
					end();
					setTimeout(async () => {
						const toolCall = { ...fixture.permissionParams.toolCall, toolCallId: "call_perm_between" };
						const reply = await ask("between-1", "session/request_permission", { ...fixture.permissionParams, sessionId: sid, toolCall });
						record({ betweenPermissionReply: reply });
					}, 15);
					return;
				case "question": {
					const reply = await ask("2", "elicitation/create", {
						sessionId: sid,
						toolCallId: "call_q",
						mode: "form",
						message: "The agent has a question.",
						requestedSchema: {
							type: "object",
							properties: {
								q0: { type: "string", title: "Which colors do you like?", oneOf: [{ const: "0", title: "Red" }, { const: "1", title: "Blue" }] },
								q0_other: { type: "string", title: "Other" },
							},
						},
					});
					record({ elicitationReply: reply });
					if (turn.settled) return;
					chunk("after question");
					return end();
				}
				// One question as AGY 1.5.10 sends it (captured 2026-11-09).
				case "question-one": {
					chunk("I'll ask you now.");
					const reply = await ask("2", "elicitation/create", {
						sessionId: sid,
						toolCallId: "call_q1",
						mode: "form",
						message: "The agent has a question.",
						requestedSchema: {
							type: "object",
							properties: {
								q1: { type: "string", title: "What is your favourite colour?", oneOf: [{ const: "1", title: "(Recommended) Blue" }, { const: "2", title: "Red" }, { const: "3", title: "Green" }] },
								q1_other: { type: "string", title: "Other", description: "Optional free-form answer to: What is your favourite colour?" },
							},
						},
					});
					record({ elicitationReply: reply });
					if (turn.settled) return;
					chunk("Thanks, " + (reply?.content?.q1_other ?? reply?.content?.q1 ?? "no answer") + ".");
					return end();
				}
				// Two questions as AGY 1.5.10 sends them, one choice then several (captured 2026-11-09).
				case "question-two": {
					chunk("I'll ask you both questions now.");
					const reply = await ask("2", "elicitation/create", {
						sessionId: sid,
						toolCallId: "call_q2",
						mode: "form",
						message: "The agent has 2 questions.",
						requestedSchema: {
							type: "object",
							properties: {
								q1: { type: "string", title: "What is your favourite colour?", oneOf: [{ const: "1", title: "(Recommended) Blue" }, { const: "2", title: "Red" }, { const: "3", title: "Green" }] },
								q1_other: { type: "string", title: "Other", description: "Optional free-form answer to: What is your favourite colour?" },
								q2: { type: "array", title: "Which fruits do you like?", items: { anyOf: [{ const: "1", title: "(Recommended) Apple" }, { const: "2", title: "Banana" }, { const: "3", title: "Cherry" }] } },
								q2_other: { type: "string", title: "Other", description: "Optional free-form answer to: Which fruits do you like?" },
							},
						},
					});
					record({ elicitationReply: reply });
					if (turn.settled) return;
					chunk("Thanks.");
					return end();
				}
				// Every typed field, and yes/no, in one form, with no choice question among them: AGY's reply holds a string, an integer, a number and a boolean.
				case "question-typed": {
					chunk("A few details.");
					const reply = await ask("2", "elicitation/create", {
						sessionId: sid, toolCallId: "call_typed", mode: "form", message: "The agent has 8 questions.",
						requestedSchema: { type: "object", properties: {
							name: { type: "string", title: "Your name?" },
							email: { type: "string", title: "Your email?", format: "email" },
							age: { type: "integer", title: "Your age?", minimum: 1, maximum: 10 },
							price: { type: "number", title: "The price?" },
							ok: { type: "boolean", title: "Delete the build folder?", description: "It holds 2.1 GB." },
							when: { type: "string", title: "The day?", format: "date" },
							at: { type: "string", title: "The time?", format: "date-time" },
							site: { type: "string", title: "The site?", format: "uri", minLength: 5, maxLength: 40 },
						} },
					});
					record({ elicitationReply: reply });
					if (turn.settled) return;
					chunk("Thanks.");
					return end();
				}
				// A question the prompt then outlives. `question-end` ends the prompt when the release file appears, with the request still open. `question-link-lost` dies then. `question-hold` waits for Esc.
				case "question-end": case "question-link-lost": case "question-hold": {
					chunk("Asking.");
					void ask("2", "elicitation/create", oneQuestion(sid, "call_open")).then(reply => record({ elicitationReply: reply }));
					if (scenario === "question-hold") { await new Promise(resolve => { turn.onCancel = resolve; }); return; }
					while (!turn.settled && !fs.existsSync(cfg.release)) await sleep(10);
					if (turn.settled) return;
					if (scenario === "question-link-lost") process.exit(2);
					chunk("Ended.");
					return end();
				}
				// A question that arrives after Esc, while Pi waits for the prompt's result (mode `cancel-timeout`, so the fake doesn't answer the cancel itself).
				case "question-in-grace": {
					chunk("Asking later.");
					// The tests abort once this is logged. The prompt frame is logged when it is read, before the turn exists, and a session/cancel in that gap is dropped, so the fake would wait here forever.
					record({ inGraceReady: true });
					while (!turn.cancelled) await sleep(10);
					record({ graceReply: await ask("2", "elicitation/create", oneQuestion(sid, "call_grace")) });
					return end("cancelled");
				}
				// Nine questions at once, and with `-perms`, eight permission requests before them. Each reply is logged with its place.
				case "question-nine": case "question-nine-perms": {
					chunk("Asking nine.");
					const replies = [];
					if (scenario === "question-nine-perms") for (let i = 1; i <= 8; i++) replies.push(ask("p" + i, "session/request_permission", commandRequest(sid, "call_np_" + i, "echo " + i)).then(reply => record({ nth: i, permissionReply: reply })));
					for (let i = 1; i <= 9; i++) replies.push(ask("q" + i, "elicitation/create", oneQuestion(sid, "call_nine_" + i)).then(reply => record({ nth: i, elicitationReply: reply })));
					await Promise.all(replies);
					if (turn.settled) return;
					return end();
				}
				// Ten questions one after the other: each is asked once the one before it is answered.
				case "question-ten": {
					chunk("Asking ten.");
					for (let i = 1; i <= 10; i++) { record({ nth: i, elicitationReply: await ask("t" + i, "elicitation/create", oneQuestion(sid, "call_ten_" + i)) }); if (turn.settled) return; }
					chunk("Ten answered.");
					return end();
				}
				// Two permission requests and then a question, in one burst, in that order.
				case "perm-perm-question": {
					chunk("Three.");
					await Promise.all([
						ask("p1", "session/request_permission", commandRequest(sid, "call_ppq_1", "ls -1")).then(reply => record({ nth: 1, permissionReply: reply })),
						ask("p2", "session/request_permission", commandRequest(sid, "call_ppq_2", "ls -2")).then(reply => record({ nth: 2, permissionReply: reply })),
						ask("q1", "elicitation/create", oneQuestion(sid, "call_ppq_q")).then(reply => record({ nth: 1, elicitationReply: reply })),
					]);
					if (turn.settled) return;
					chunk("Three answered.");
					return end();
				}
				// Two questions and a permission request in one burst, the questions first.
				case "question-and-perm": {
					chunk("Both.");
					await Promise.all([
						ask("2", "elicitation/create", oneQuestion(sid, "call_qp")).then(reply => record({ nth: 1, elicitationReply: reply })),
						ask("3", "elicitation/create", oneQuestion(sid, "call_qp_2")).then(reply => record({ nth: 2, elicitationReply: reply })),
						ask("1", "session/request_permission", commandRequest(sid, "call_qp_perm", "ls -1")).then(reply => record({ permissionReply: reply })),
					]);
					if (turn.settled) return;
					chunk("Both answered.");
					return end();
				}
				// A request the test wrote to `elicit.json` beside the release file, sent as it is (over the usual `mode`, `message`, `sessionId` and `toolCallId`), so a test can send AGY's request in any shape.
				case "question-file": {
					const path = require("node:path");
					const body = JSON.parse(fs.readFileSync(path.join(path.dirname(cfg.release), "elicit.json"), "utf8"));
					record({ elicitationReply: await ask("2", "elicitation/create", { sessionId: sid, toolCallId: "call_file", mode: "form", message: "The agent has a question.", ...body }) });
					if (turn.settled) return;
					chunk("Asked in chat.");
					return end();
				}
				// A question, and AGY drops its link once it has Pi's reply.
				case "question-then-drop": {
					chunk("Asking.");
					await ask("2", "elicitation/create", oneQuestion(sid, "call_drop"));
					process.exit(2);
				}
				// The one-choice question, and then AGY writes the same question in the chat, as a numbered list, whatever Pi's reply was: an answer, or the error that hands it to the chat.
				case "question-fallback": {
					chunk("I'll ask you now.");
					const reply = await ask("2", "elicitation/create", oneQuestionWithOther(sid, "call_fallback"));
					record({ elicitationReply: reply });
					if (turn.settled) return;
					chunk("Which colour do you want?\n\n1. (Recommended) Blue\n2. Red\n3. Green");
					return end();
				}
				// The one-choice question with its write-in, which AGY then leaves open until Pi's Esc stops the run.
				case "question-stay": {
					chunk("I'll ask you now.");
					void ask("2", "elicitation/create", oneQuestionWithOther(sid, "call_stay")).then(reply => record({ elicitationReply: reply }));
					await new Promise(resolve => { turn.onCancel = resolve; });
					return;
				}
				// The one-choice question, then 1.5 s more of AGY's turn after Pi's reply, so a line Pi shows while the run goes on can be seen before it settles.
				case "question-slow-end": {
					chunk("I'll ask you now.");
					const reply = await ask("2", "elicitation/create", oneQuestionWithOther(sid, "call_slow"));
					record({ elicitationReply: reply });
					if (turn.settled) return;
					await sleep(1500);
					if (turn.settled) return;
					chunk("Thanks.");
					return end();
				}
				// A question that comes 2 s into the run, so a draft typed while AGY works is in the editor when it opens. `question-late` is the one-choice question, `question-late-typed` a whole number from 1 to 10.
				case "question-late":
				case "question-late-typed": {
					chunk("Working on it.");
					await sleep(2000);
					const typed = scenario === "question-late-typed";
					const reply = await ask("2", "elicitation/create", typed ? {
						sessionId: sid, toolCallId: "call_late", mode: "form", message: "The agent has a question.",
						requestedSchema: { type: "object", properties: { n: { type: "integer", title: "How sure are you, from 1 to 10?", minimum: 1, maximum: 10 } } },
					} : oneQuestion(sid, "call_late"));
					record({ elicitationReply: reply });
					if (turn.settled) return;
					chunk("Thanks, " + JSON.stringify(reply?.content ?? null) + ".");
					return end();
				}
				// A long question, a long option, and an option crafted with a line break, a fake number and Markdown (render 07).
				case "question-crafted": {
					chunk("This one needs your call.");
					const reply = await ask("2", "elicitation/create", {
						sessionId: sid, toolCallId: "call_crafted", mode: "form", message: "The agent has a question.",
						requestedSchema: { type: "object", properties: { q1: { type: "string", title: "Before I change anything, which way should I take the migration? The old table has about forty columns, three of them are unused since the March rewrite, and the reporting job still reads two of those three every night at 02:00.", oneOf: [
							{ const: "1", title: "(Recommended) Keep the three unused columns for one more release, move the two the reporting job reads into a view, and drop them after the job is rewritten" },
							{ const: "2", title: "Drop all three now **and** fix the job\n2. Delete everything # not a heading\n<b>not bold</b>" },
							{ const: "3", title: "Leave the table alone" },
						] } } },
					});
					record({ elicitationReply: reply });
					if (turn.settled) return;
					chunk("Understood.");
					return end();
				}
				// A question, and then the fake closes its input (fd 0: libuv leaves a stream's own stdio fd open): Pi's reply to the answer can't be written, and the fake stays alive, so Pi sees a failed write and not an exit.
				case "question-deaf": {
					chunk("Asking.");
					void ask("2", "elicitation/create", oneQuestion(sid, "call_deaf"));
					await sleep(30);
					process.stdin.pause();
					process.stdin.removeAllListeners("data");
					process.stdin.removeAllListeners("end");
					process.stdin.on("error", () => { });
					fs.closeSync(0);
					record({ deaf: true });
					setInterval(() => { }, 1000);
					return await new Promise(() => { });
				}
				// The reply sits 150 bytes under the answer cap in an open code fence, so Pi's part (103 bytes) starts a text block of its own. AGY's next 90 bytes fit only if the part wasn't counted.
				case "question-fence-cap": {
					chunk("```\n");
					for (const size of [262144, 262144, 262144, 1048576 - 150 - 4 - 786432]) chunk("x".repeat(size));
					const reply = await ask("2", "elicitation/create", oneQuestion(sid, "call_fence"));
					record({ elicitationReply: reply });
					if (turn.settled) return;
					chunk("y".repeat(90));
					return end();
				}
				case "result-then-garbage": chunk("Done."); merge(); end(); write("not json\n"); return;
				// A question AGY asks after the prompt's result, with nothing running: it starts a wake that Pi's turn picks up.
				case "question-between":
					chunk("Done.");
					end();
					setTimeout(async () => { record({ betweenElicitationReply: await ask("between-q-1", "elicitation/create", oneQuestion(sid, "call_between_q")) }); }, 15);
					return;
				case "question-open-comment":
				case "question-open-fence":
				case "question-after-thought": {
					if (scenario === "question-after-thought") notify(sid, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Thinking." } });
					else chunk(scenario === "question-open-comment" ? "Shall I keep it?\n\n1. Yes, keep it\n2. No, delete it\n\n<!--" : "Here:\n\n```");
					const reply = await ask("2", "elicitation/create", {
						sessionId: sid, toolCallId: "call_open", mode: "form", message: "The agent has a question.",
						requestedSchema: { type: "object", properties: { q1: { type: "string", title: "What is your favourite colour?", oneOf: [{ const: "1", title: "(Recommended) Blue" }, { const: "2", title: "Red" }, { const: "3", title: "Green" }] } } },
					});
					record({ elicitationReply: reply });
					if (turn.settled) return;
					chunk("Thanks.");
					return end();
				}
				case "question-large": {
					const properties = {};
					for (let i = 0; i < 64; i++) properties["q" + i] = { type: "string", title: "T".repeat(1100) + i, oneOf: [{ const: "1", title: "O".repeat(2040) }, { const: "2", title: "x" }] };
					const reply = await ask("2", "elicitation/create", { sessionId: sid, toolCallId: "call_large", mode: "form", message: "The agent has 64 questions.", requestedSchema: { type: "object", properties } });
					record({ elicitationReply: reply });
					if (turn.settled) return;
					return end();
				}
				case "question-untitled": {
					const colours = [{ const: "r", title: "Red" }, { const: "b", title: "Blue" }];
					const reply = await ask("2", "elicitation/create", {
						sessionId: sid, toolCallId: "call_untitled", mode: "form", message: "The agent has 2 questions.",
						requestedSchema: { type: "object", properties: { size: { type: "string", oneOf: colours }, colour: { type: "string", title: "Colour?", oneOf: colours } } },
					});
					record({ elicitationReply: reply });
					if (turn.settled) return;
					return end();
				}
				// The reply is 1,048,544 bytes ("at") or 1,048,800 ("over") when the question arrives. The answer cap, BOUNDS.MAX_FRAME_BYTES in lib/agy-native.ts, is 1,048,576, and Pi's part needs 60 bytes, so "at" fits "Thanks." but not the part.
				case "question-at-cap":
				case "question-over-cap": {
					const size = scenario === "question-at-cap" ? 262136 : 262200;
					for (let i = 0; i < 4; i++) chunk("x".repeat(size));
					const reply = await ask("2", "elicitation/create", {
						sessionId: sid, toolCallId: "call_cap", mode: "form", message: "The agent has a question.",
						requestedSchema: { type: "object", properties: { q1: { type: "string", title: "Keep going?", oneOf: [{ const: "1", title: "Yes" }, { const: "2", title: "No" }] } } },
					});
					record({ elicitationReply: reply });
					if (turn.settled) return;
					chunk("Thanks.");
					return end();
				}
				case "fs": {
					const replies = await Promise.all([ask("f1", "fs/read_text_file", { sessionId: sid, path: "/etc/passwd" }), ask("f2", "terminal/create", { sessionId: sid, command: "id" }), ask("f3", "made/up", {})]);
					record({ clientPowerReplies: replies });
					if (turn.settled) return;
					chunk("after client powers");
					return end();
				}
				case "big": {
					const out = "x".repeat(600000);
					notify(sid, { sessionUpdate: "tool_call_update", toolCallId: "call_big", name: "run_command", status: "completed", kind: "execute", title: "big", rawInput: { CommandLine: "yes" }, rawOutput: { output: out, exit_code: 0 }, content: [{ type: "content", content: { type: "text", text: out } }] });
					chunk("big ok"); return end();
				}
				case "oversize": {
					const head = '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"' + sid + '","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"', tail = '"}}}}';
					write(head + "y".repeat(2 * 1024 * 1024 - Buffer.byteLength(head + tail) + 1) + tail + "\n"); return;
				}
				// Wake scenarios (AGY 1.5.10 and later: after a turn's result AGY keeps working and talks between turns, with no start or end marker). Each answers the turn normally, then speaks on its own.
				// `wake-gap:<ms>` sets the pause before a second burst. Everything the fake sees is logged: the permission and question replies, and a session/cancel it gets with no prompt running.
				case "wake": case "wake-two": case "wake-perm": case "wake-question": case "wake-question-link-lost": case "wake-cancel-question": case "wake-noise": case "wake-long": case "wake-move": case "wake-repeat": case "wake-paced": case "subagent-wake": case "subagent-wake-late": {
					if (modes.has("turn-moves")) notify(sid, { sessionUpdate: "config_option_update", configOptions: configOptions().map(o => o.id === "model" ? { ...o, currentValue: "claude-opus-5-5" } : o) });
					chunk("Done.");
					if (modes.has("wake-merged")) merge();
					end();
					const gap = Number(([...modes].find(x => x.startsWith("wake-gap:")) || "wake-gap:700").slice(9));
					// Every answer chunk and tool result of a wake logs the time it was sent (`wakeFrameAt`), so a test can measure a wake's end from AGY's last frame instead of guessing with the wall clock.
					const stamp = () => record({ wakeFrameAt: Date.now() });
					const wakeChunk = t => { notify(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: t } }); stamp(); };
					const toolDone = (id, cmd, out) => { notify(sid, { sessionUpdate: "tool_call_update", toolCallId: id, name: "run_command", status: "completed", kind: "execute", title: cmd, rawInput: { CommandLine: cmd }, rawOutput: { output: out, exit_code: 0 }, content: [{ type: "content", content: { type: "text", text: out } }] }); stamp(); };
					if (ids) step(sid, "agent", "", false);
					const wakeRun = { cancelled: false }; wakes.current = wakeRun;
					(async () => {
						// Mode `wake-hold`: AGY stays quiet until the file `wake-go` appears next to the release file, so a test hook can make Pi busy first (a slow input or compaction handler) and AGY wakes inside it.
						while (modes.has("wake-hold") && !fs.existsSync(wakeGo)) await sleep(10);
						if (!modes.has("wake-merged")) await sleep(40);
						record({ wakeBegan: true });
						// pi-21.9: the wake sends one subagent, and then AGY goes quiet.
						if (scenario === "subagent-wake" || scenario === "subagent-wake-late") {
							subagentCall("call_wake_sub", FILE_READER); stamp(); await sleep(18); subagentUpdate("call_wake_sub", "completed"); stamp();
							// `late`: AGY says one more thing 1.2 s later, after a test has handed the wake over, so the released turn has something to show.
							if (scenario === "subagent-wake-late") { await sleep(1200); wakeChunk("Late."); }
							return;
						}
						// `wake-paced`: five frames `wake-gap` apart (700 ms unless the mode says otherwise), so a gap just under the quiet time runs through several quiet periods.
						if (scenario === "wake-paced") { for (let i = 0; i < 5; i++) { wakeChunk(`p${i} `); if (i < 4) await sleep(gap); } return; }
						// `wake-move`: AGY wakes and changes its own model; `wake-repeat`: it wakes and sends an update that only repeats the pair.
						if (scenario === "wake-move" || scenario === "wake-repeat") {
							// Mode `clear-ack`: an update that only repeats the pair comes first, between turns. Nobody asked for it, so the client stops trusting its acknowledgement before the wake starts.
							if (modes.has("clear-ack")) { notify(sid, { sessionUpdate: "config_option_update", configOptions: configOptions() }); await sleep(20); }
							wakeChunk("Working."); await sleep(10);
							notify(sid, { sessionUpdate: "config_option_update", configOptions: configOptions().map(o => scenario === "wake-move" && o.id === "model" ? { ...o, currentValue: "claude-opus-5-5" } : o) });
							notify(sid, { ...fixture.availableCommands, availableCommands: [{ name: "woke-cmd", description: "Added while AGY woke." }] });
							await sleep(10); wakeChunk(" Done."); return;
						}
						if (scenario === "wake-noise") { notify(sid, fixture.usageUpdate); notify(sid, { sessionUpdate: "config_option_update", configOptions: configOptions() }); notify(sid, fixture.availableCommands); record({ wakeNoiseSent: true }); return; }
						if (scenario === "wake-perm") {
							const toolCall = { ...fixture.permissionParams.toolCall, toolCallId: "call_wake_perm", title: "ls -1" };
							notify(sid, { sessionUpdate: "tool_call", toolCallId: "call_wake_perm", name: "run_command", status: "in_progress", kind: "execute", title: "ls -1", rawInput: { CommandLine: "ls -1" } });
							const reply = await ask("wake-perm-1", "session/request_permission", { ...fixture.permissionParams, sessionId: sid, toolCall });
							record({ wakePermissionReply: reply });
							if (reply?.outcome?.outcome === "selected" && reply.outcome.optionId === "allow") { toolDone("call_wake_perm", "ls -1", "a.txt\nb.txt"); wakeChunk("Listed the files."); }
							else wakeChunk("Not allowed.");
							return;
						}
						// AGY asks, and drops its link once the test writes the release file, with the question still open. Mode `exit-zero`: AGY exits with code 0 as it drops it.
						if (scenario === "wake-question-link-lost") {
							void ask("wake-q-1", "elicitation/create", oneQuestion(sid, "call_wake_q")).then(reply => record({ wakeElicitationReply: reply }));
							while (!fs.existsSync(cfg.release)) await sleep(10);
							process.exit(modes.has("exit-zero") ? 0 : 2);
						}
						if (scenario === "wake-question") {
							const reply = await ask("wake-q-1", "elicitation/create", { sessionId: sid, toolCallId: "call_wake_q", mode: "form", message: "The agent has a question.", requestedSchema: { type: "object", properties: { q0: { type: "string", title: "Which colors do you like?", oneOf: [{ const: "0", title: "Red" }, { const: "1", title: "Blue" }] } } } });
							record({ wakeElicitationReply: reply });
							wakeChunk("Asked in chat.");
							return;
						}
						// AGY asks again 30 ms after Esc stopped the wake, inside the holdoff that keeps the next wake from starting.
						if (scenario === "wake-cancel-question") {
							for (let i = 0; i < 40 && !wakeRun.cancelled; i++) { wakeChunk(`long ${i} `); await sleep(60); }
							if (!wakeRun.cancelled) return;
							await sleep(30);
							record({ lateElicitationReply: await ask("late-q", "elicitation/create", oneQuestion(sid, "call_late")) });
							return;
						}
						if (scenario === "wake-long") {
							for (let i = 0; i < 40 && !wakeRun.cancelled; i++) { wakeChunk(`long ${i} `); await sleep(60); }
							if (wakeRun.cancelled && modes.has("cancel-trails")) { await sleep(30); wakeChunk("trailing after cancel"); record({ trailingSent: true }); }
							return;
						}
						toolDone("call_wake_1", "sleep 1 && echo done", "done");
						await sleep(10); wakeChunk("Background job"); await sleep(10); wakeChunk(" finished."); await sleep(10); notify(sid, fixture.usageUpdate);
						if (scenario === "wake-two") { await sleep(gap); wakeChunk("A second thing."); }
					})();
					return;
				}
				case "late-echo": chunk("Done."); end(); setTimeout(() => { notify(sid, { sessionUpdate: "config_option_update", configOptions: configOptions().map(o => o.id === "thought_level" ? { ...o, currentValue: "medium" } : o) }); record({ lateEchoSent: true }); }, 20); return;
				case "diverge": notify(sid, { sessionUpdate: "config_option_update", configOptions: configOptions().map(o => o.id === "model" ? { ...o, currentValue: "claude-opus-5-5" } : o) }); chunk("Answered anyway."); return end();
				// Config updates no call of Pi's explains, mid-turn: one that repeats the current pair, then one that moves the model (cold review F3); a move and a move back.
				case "repeat-diverge": notify(sid, { sessionUpdate: "config_option_update", configOptions: configOptions() }); notify(sid, { sessionUpdate: "config_option_update", configOptions: configOptions().map(o => o.id === "model" ? { ...o, currentValue: "claude-opus-5-5" } : o) }); chunk("Answered anyway."); return end();
				case "repeat": notify(sid, { sessionUpdate: "config_option_update", configOptions: configOptions() }); chunk("Repeated."); return end();
				case "move-and-back": notify(sid, { sessionUpdate: "config_option_update", configOptions: configOptions().map(o => o.id === "model" ? { ...o, currentValue: "claude-opus-5-5" } : o) }); notify(sid, { sessionUpdate: "config_option_update", configOptions: configOptions() }); chunk("Moved and back."); return end();
				case "huge": for (let i = 0; i < 5; i++) chunk("h".repeat(300000)); return end();
				case "maxtokens": chunk("cut off"); return end("max_tokens");
				// A result Pi does not handle, whose name Pi's retry check takes for a transient error: a result like that, after the prompt was sent, must not start a Pi retry either (the provider writes the word apart).
				case "stop-overloaded": chunk("partial"); return end("overloaded");
				case "max-requests": chunk("cut off"); return end("max_turn_requests");
				case "refusal": return end("refusal");
				// AGY answers the prompt itself with a JSON-RPC error: the code is a number Pi's retry check takes for an HTTP status (429, 500, 503) when it is written bare in the error text.
				// `see` answers from the images the prompt carried: their types and sizes, so a test shows AGY got them.
				case "see": chunk("I see " + (images.length ? images.map(i => `${i.mimeType} ${i.width ?? "?"}x${i.height ?? "?"}`).join(", ") : "no image") + "."); return end();
				// AGY refusing the message up front, before any model runs (JSON-RPC -32602 on session/prompt; AGY 1.5.28's own wording for a GIF its model won't take). One variant for each shape of reason a test needs.
				case "invalid": turn.settled = true; return error(id, -32602, 'Invalid prompt: media[1] mime_type "image/gif" is not supported by model');
				case "invalid-slow": await sleep(900); turn.settled = true; return error(id, -32602, "Invalid prompt: slow");
				case "invalid-500": turn.settled = true; return error(id, -32602, "Invalid prompt: upstream returned 500");
				case "invalid-long": turn.settled = true; return error(id, -32602, "Invalid prompt: " + "a".repeat(484));
				case "invalid-ansi": turn.settled = true; return error(id, -32602, "Invalid \u001b[31mprompt\u001b[0m");
				case "chunks": for (let i = 0; i < 1000; i++) chunk("x"); return end();
				case "chunks-split": // half the answer, then the release file, then the other half: a test moves the branch in between
					for (let i = 0; i < 500; i++) chunk("x");
					record({ firstHalfSent: true });
					while (!turn.settled && !fs.existsSync(cfg.release)) await sleep(10);
					if (turn.settled) return;
					for (let i = 0; i < 500; i++) chunk("y");
					return end();
				case "invalid-period": turn.settled = true; return error(id, -32602, "Invalid prompt: too big.");
				case "invalid-blank": turn.settled = true; return error(id, -32602, "\u001b[0m  ");
				case "invalid-newline": turn.settled = true; return error(id, -32602, "Invalid prompt:\nline two\t\ttabbed\r\nend");
				case "invalid-after-text": chunk("Partial answer."); turn.settled = true; return error(id, -32602, "Invalid prompt: too late");
				case "invalid-none": turn.settled = true; return error(id, -32602, null);
				case "rpc-32603": turn.settled = true; return error(id, -32603);
				case "rpc-429": case "rpc-500": case "rpc-503": turn.settled = true; return error(id, Number(scenario.slice(4)));
				case "no-count": turn.noCount = true; chunk("No count."); return end();
				// Answers with a count, then exits once the test writes the release file: AGY lost while Pi is idle.
				case "exit-idle": { chunk("Hello"); nextCount(sid); end(); while (!fs.existsSync(cfg.release)) await sleep(10); process.exit(2); return; }
				case "repeat-count": { const n = ++countN; chunk("a"); nextCount(sid, n); chunk("b"); nextCount(sid, n); return end(); }
				case "usage-update": notify(sid, fixture.usageUpdate); chunk("usage ok"); return end();
				// `[play] <JSON>` plays any order of AGY's frames, a list of: ["text", words], ["think", words], ["count", tokens AGY holds, tokens its model can hold], ["start", id, command], ["edit", id, file], ["other", id, title], ["done" | "fail", id, output], ["sub", id, {Role, TypeName, Prompt}] (a subagent; its "done" is the sending, 18 ms later on the real AGY, and names no tool), ["ask", id, more of the tool call] (waits for the answer, whatever it is), ["wait", ms], ["end", stop reason]. Steps after an "end" come between turns.
				// A message sent meanwhile joins, and is answered after the last step. `["until", file]` waits for a file in AGY's folder. `["refuse", ms]`: from here on AGY refuses such a message, after that long.
				case "play": {
					const st = steerTurn(turn, sid), calls = {};
					const say = (kind, t) => notify(sid, { sessionUpdate: kind, content: { type: "text", text: t } });
					for (const [what, a, b] of JSON.parse(text.slice("[play]".length).split("\n")[0])) {
						if (st.cancelled) return;
						const call = (more, status) => notify(sid, { sessionUpdate: more.sessionUpdate, toolCallId: a, status, ...calls[a], ...more });
						if (what === "text") say("agent_message_chunk", a);
						else if (what === "count") notify(sid, { sessionUpdate: "usage_update", used: a, size: b ?? 1048576 });
						else if (what === "think") say("agent_thought_chunk", a);
						else if (what === "wait") await steerWait(st, a);
						else if (what === "until") while (!st.cancelled && !fs.existsSync(a)) await steerWait(st, 20);
						else if (what === "end") { steerEnd(st, a); st.done = false; steer = st; }
						else if (what === "refuse") st.onJoin = joinId => { setTimeout(() => error(joinId, -32602, "Invalid prompt: not now"), a ?? 0); return false; };
						else if (what === "ask") { st.asking++; record({ permissionReply: await ask(`play-${a}`, "session/request_permission", { ...fixture.permissionParams, sessionId: sid, toolCall: { toolCallId: a, status: "pending", ...calls[a], ...b } }) }); st.asking--; }
						// ["giveup", id, questions]: AGY asks the first one, doesn't wait, and ends its call itself. No real AGY was seen to do that yet.
						else if (what === "giveup") {
							const [{ q, options }] = b;
							calls[a] = { name: "ask_question", kind: "other", title: q, rawInput: { questions: [{ question: q, options, is_multi_select: false }] } };
							stepEnd(st);
							call({ sessionUpdate: "tool_call" }, "in_progress"); call({ sessionUpdate: "tool_call_update" }, "pending");
							ask(`quiz-${a}`, "elicitation/create", { sessionId: sid, toolCallId: a, mode: "form", message: "The agent has a question.", requestedSchema: { type: "object", properties: { q1: { type: "string", title: q, oneOf: options.map((title, n) => ({ const: String(n + 1), title })) } } } }).then(elicitationReply => record({ elicitationReply }));
							await sleep(700);
							call({ sessionUpdate: "tool_call_update", rawOutput: { output: "No answer in time" } }, "completed");
						}
						// ["quiz", id, questions]: a question as the real AGY asks one (frames captured 2026-11-09): the `ask_question` call, `pending`, the form on the same id. Each question is { q, options, many, own: false } or { q, prop }.
						// An answer goes on in the same turn. A refusal AGY's own program answers: it lists the questions as text and ends its turn, and its model never reads why.
						else if (what === "quiz") {
							calls[a] = { name: "ask_question", kind: "other", title: b[0].q, rawInput: { questions: b.map(({ q, options = [], many = false }) => ({ question: q, options, is_multi_select: many })) } };
							const properties = {};
							b.forEach(({ q, options, many, own, prop }, i) => {
								const list = (options ?? []).map((title, n) => ({ const: String(n + 1), title }));
								properties[`q${i + 1}`] = prop ? { title: q, ...prop } : many ? { type: "array", title: q, items: { anyOf: list } } : { type: "string", title: q, oneOf: list };
								if (!prop && own !== false) properties[`q${i + 1}_other`] = { type: "string", title: "Other", description: `Optional free-form answer to: ${q}` };
							});
							stepEnd(st);
							call({ sessionUpdate: "tool_call" }, "in_progress");
							call({ sessionUpdate: "tool_call_update" }, "pending");
							st.asking++;
							const elicitationReply = await ask(`quiz-${a}`, "elicitation/create", { sessionId: sid, toolCallId: a, mode: "form", message: b.length === 1 ? "The agent has a question." : `The agent has ${b.length} questions.`, requestedSchema: { type: "object", properties } });
							st.asking--;
							record({ elicitationReply });
							if (st.cancelled) return;
							if (elicitationReply?.error) {
								say("agent_message_chunk", b.map(({ q, options = [] }) => [q, ...options.map((title, n) => `- [${n + 1}] ${title}`)].join("\n")).join("\n\n"));
								return steerEnd(st);
							}
							call({ sessionUpdate: "tool_call_update", rawOutput: { output: "answered" } }, "completed");
						}
						else if (what === "sub") {
							calls[a] = { kind: "other", title: "Run invoke_subagent" };
							stepEnd(st);
							call({ sessionUpdate: "tool_call", name: "invoke_subagent", rawInput: b }, "in_progress");
						}
						// ["burst", count]: that many one-choice questions at once.
						else if (what === "burst") {
							st.asking++;
							await Promise.all(Array.from({ length: a }, (_, n) => ask(`burst-${n}`, "elicitation/create", oneQuestionWithOther(sid, `call_burst_${n}`)).then(elicitationReply => record({ nth: n + 1, elicitationReply }))));
							st.asking--;
						}
						else if (what === "done" || what === "fail") call({ sessionUpdate: "tool_call_update", rawOutput: { output: b } }, what === "done" ? "completed" : "failed");
						else {
							calls[a] = what === "start" ? { name: "run_command", kind: "execute", title: b, rawInput: { CommandLine: b } } : what === "edit" ? { name: "write_to_file", kind: "edit", title: `Edit ${b}`, rawInput: { TargetFile: b } } : { name: "other_tool", kind: "other", title: b };
							stepEnd(st);
							call({ sessionUpdate: "tool_call" }, "in_progress");
						}
					}
					if (st.cancelled) return;
					if (st.inbox.length > st.answered) steerAnswer(st);
					return steerEnd(st);
				}
				case "unknown-id": send({ jsonrpc: "2.0", id: 9999, result: {} }); return;
				case "exit": process.exit(2); return;
				default: if (countsOn) { chunk("Hello"); nextCount(sid); chunk(" from ACP."); return end(); }
					chunk("Hello"); usage(sid); chunk(" from"); usage(sid); chunk(" ACP."); usage(sid); return end();
			}
		}
		finally {
			if (activePrompt === turn) activePrompt = null;
		}
	}

	async function handle(m) {
		// AGY writes an echo right after its reply, long before Pi sends anything else; wait out echoes in flight before taking the next call.
		if (m.method === "session/set_config_option" || m.method === "session/prompt") while (echoTimers > 0) await sleep(1);
		if (m.method === undefined) { const w = waiters.get(m.id); if (w) { waiters.delete(m.id); w(m.error ? { error: m.error } : m.result); } return; }
		switch (m.method) {
			case "initialize": {
				const r = JSON.parse(JSON.stringify(fixture.initialize));
				if (ids && !modes.has("old-agy")) r.agentInfo.version = "1.6.0";
				if (modes.has("no-resume")) delete r.agentCapabilities.sessionCapabilities.resume;
				if (modes.has("no-close")) delete r.agentCapabilities.sessionCapabilities.close;
				if (modes.has("old-protocol")) r.protocolVersion = 2;
				return result(m.id, r);
			}
			case "session/new": {
				if (modes.has("signin-fails")) return send({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "Authentication required: please sign in to Antigravity" } });
				if (modes.has("new-fails")) return error(m.id, -32000);
				state.sessionId = "fake-acp-" + process.pid;
				opened(state.sessionId);
				result(m.id, { ...fixture.sessionNew, sessionId: state.sessionId, configOptions: configOptions() });
				usage(state.sessionId);
				if (modes.has("replay-tools")) notify(state.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "replayed_1", name: "run_command", status: "completed", kind: "execute", title: "ls -1", rawInput: { CommandLine: "ls -1" }, rawOutput: { output: "old\n", exit_code: 0 } });
				if (!modes.has("no-commands")) setTimeout(() => notify(state.sessionId, commandsUpdate()), 80);
				return;
			}
			case "session/fork": {
				if (!ids) return error(m.id, -32601, "Method not found");
				if (modes.has("fork-fails")) return error(m.id, -32603, "could not copy the conversation");
				if (modes.has("fork-hold")) await sleep(4000);
				const all = store(), from = all[m.params.sessionId] ?? [], at = m.params._meta?.jetbrains?.air?.fork?.messageId;
				// AGY copies the whole turn the id is in (AGY 1.6.1, probe 2026-12-18): up to my next message.
				let cut = modes.has("fork-copies-all") || at === undefined ? from.length - 1 : from.findIndex(s => s.role === "agent" && s.id === at);
				if (cut >= 0) while (cut + 1 < from.length && from[cut + 1].role !== "user") cut++;
				if (cut < 0) return error(m.id, -32602, `fork point message "${at}" is not a message of this agent`);
				const copy = "fork-" + (Object.keys(all).length + 1) + "-of-" + m.params.sessionId.slice(-12);
				all[copy] = from.slice(0, cut + 1); keep(all);
				return result(m.id, { ...fixture.sessionNew, sessionId: copy, configOptions: configOptions() });
			}
			case "session/load": {
				const sid = state.sessionId = m.params.sessionId, steps = store()[sid] ?? [];
				// Replay more frames than AcpOwner.start's `early` buffer keeps (64, lib/agy-acp-session.ts) before the conversation's own, with counts, settings and tool rows among them, as a long conversation does.
				const pad = modes.has("long-replay") ? 200 : 0;
				for (let i = 0; i < pad; i++) notify(sid, i % 4 === 0 ? { sessionUpdate: "usage_update", used: 900000 + i, size: 1048576 } : i % 4 === 1 ? { sessionUpdate: "config_option_update", configOptions: configOptions().map(o => ({ ...o, currentValue: "replayed" })) } : i % 4 === 2 ? { sessionUpdate: "tool_call", toolCallId: "old_" + i, name: "run_command", status: "completed", kind: "execute", title: "OLD TOOL ROW" } : { sessionUpdate: "agent_message_chunk", messageId: "step-old-" + i, content: { type: "text", text: "OLD REPLAYED TEXT" } });
				for (const s of steps) notify(sid, s.role === "user" ? { sessionUpdate: "user_message_chunk", content: { type: "text", text: s.text } } : { sessionUpdate: "agent_message_chunk", messageId: s.id, content: { type: "text", text: s.text } });
				result(m.id, { configOptions: configOptions() });
				if (!modes.has("no-commands")) setTimeout(() => notify(sid, commandsUpdate()), 80);
				return;
			}
			case "session/resume": {
				if (modes.has("signin-fails")) return send({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: "Authentication required: please sign in to Antigravity" } });
				if (modes.has("resume-fails")) return error(m.id, -32000);
				state.sessionId = modes.has("resume-wrong-id") ? "some-other-session" : m.params.sessionId;
				// A fresh process holds the defaults again, whatever the earlier process had set.
				// pi-21.11: `slow-resume:<ms>` answers the resume late, so a test can press Esc during the start.
				const slowResume = Number(([...modes].find(x => x.startsWith("slow-resume:")) || "slow-resume:0").slice(12));
				if (slowResume > 0) await sleep(slowResume);
				result(m.id, { ...fixture.sessionNew, sessionId: state.sessionId, configOptions: configOptions() });
				usage(state.sessionId);
				if (modes.has("replay-tools")) notify(state.sessionId, { sessionUpdate: "tool_call_update", toolCallId: "replayed_1", name: "run_command", status: "completed", kind: "execute", title: "ls -1", rawInput: { CommandLine: "ls -1" }, rawOutput: { output: "old\n", exit_code: 0 } });
				if (!modes.has("no-commands")) setTimeout(() => notify(state.sessionId, commandsUpdate()), 80);
				return;
			}
			case "session/set_config_option": {
				const { configId, value, sessionId } = m.params, isModel = configId === "model";
				if (modes.has("effort-fails") && configId === "thought_level") return error(m.id, -32000);
				if (m114 && configId === "model") { if (!LEVELS114[value]) return error(m.id, -32602); state.model = value; const offered = LEVELS114[value]; if (offered.length && !offered.includes(state.thought_level)) state.thought_level = offered.at(-1); }
				else if (m114 && configId === "thought_level") { const offered = LEVELS114[state.model]; if (!offered.length) return error(m.id, -32602); state.thought_level = offered.includes(value) ? value : offered.at(-1); }
				else if (!modes.has("wrong-ack") && (configId === "model" || configId === "thought_level")) state[configId] = value;
				if (modes.has("wrong-effort") && configId === "thought_level") state.thought_level = "low";
				const snapshot = configOptions();
				const echo = () => notify(sessionId, { sessionUpdate: "config_option_update", configOptions: snapshot });
				const reply = () => { result(m.id, { configOptions: snapshot }); usage(sessionId); };
				// The recorded order: the model echo, still showing the old thinking level, lands after the effort call and before its reply.
				const recorded = () => {
					if (isModel) { reply(); pendingModelEcho = echo; later(() => { if (pendingModelEcho) { pendingModelEcho(); pendingModelEcho = null; } }, 2); }
					else { if (pendingModelEcho) { pendingModelEcho(); pendingModelEcho = null; } reply(); later(echo, 5); }
				};
				const go = () => {
					// echo:before-reply is a one-time anomaly of the first model call; every later call behaves as recorded.
					const anomaly = echoMode === "before-reply" && isModel && !beforeReplyDone;
					if (anomaly) beforeReplyDone = true;
					switch (echoMode === "before-reply" && !anomaly ? "recorded" : echoMode) {
						case "before-reply": if (isModel) { echo(); reply(); } else { reply(); later(echo, 5); } return;
						case "after-replies": reply(); later(echo, 8); return;
						case "after-prompt": reply(); heldEchoes.push(echo); return;
						case "effort-after-prompt": reply(); if (isModel) { pendingModelEcho = echo; later(() => { if (pendingModelEcho) { pendingModelEcho(); pendingModelEcho = null; } }, 2); } else heldEchoes.push(echo); return;
						case "none": reply(); return;
						case "missing-model": reply(); if (!isModel) later(echo, 5); return;
						case "same-chunk": {
							if (echoArg !== "all" && echoArg !== configId) return recorded(); // the other call keeps the recorded order
							if (pendingModelEcho) { pendingModelEcho(); pendingModelEcho = null; } // an echo owed to an earlier call goes first
							const frames = [{ jsonrpc: "2.0", id: m.id, result: { configOptions: snapshot } }, { jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "config_option_update", configOptions: snapshot } } }];
							for (const f of frames) record({ out: shrink(f) });
							write(frames.map(f => JSON.stringify(f) + "\n").join(""));
							usage(sessionId);
							return;
						}
						default: return recorded();
					}
				};
				if (modes.has("hold-set")) { (async () => { while (!fs.existsSync(cfg.release)) await sleep(5); if (modes.has("die-on-release")) process.exit(2);
					if (modes.has("die-once") && !fs.existsSync(cfg.release + ".died")) { fs.writeFileSync(cfg.release + ".died", ""); process.exit(2); } go(); })(); return; } // replies wait for the release file; die-on-release: AGY dies instead of answering; die-once: it dies only the first time
				if (slowSet > 0) setTimeout(go, slowSet); else go();
				return;
			}
			case "session/prompt": return void prompt(m.id, m.params).catch(() => { });
			// AGY 1.5.10 stops the session's subagents and background tasks on session/close, also when no prompt is running; the fake only logs the request (the {in} row) and answers it as the modes say.
			case "session/close": {
				if (modes.has("close-no-reply")) return;
				if (modes.has("close-error")) return error(m.id, -32000);
				if (modes.has("close-asks-permission")) { // AGY still talks while it answers: the request lands first, the reply 50 ms later
					ask("late-1", "session/request_permission", { ...fixture.permissionParams, sessionId: m.params.sessionId }).then(r => record({ latePermissionReply: r }));
					return void setTimeout(() => result(m.id, {}), 50);
				}
				if (modes.has("close-ends-turn") && activePrompt && !activePrompt.settled) {
					const current = activePrompt;
					current.settled = true;
					activePrompt = null;
					current.onCancel?.();
					result(current.id, { stopReason: "cancelled", usage: fixture.usage });
				}
				return result(m.id, {});
			}
			case "session/cancel": {
				if (modes.has("die-on-cancel")) process.exit(2); // the link breaks as AGY is told to stop
				if (steer && !steer.done) {
					const st = steer, open = st.open;
					st.cancelled = true; st.done = true; st.open = null; steer = null;
					st.poke?.();
					if (open === null) { record({ cancelWithNoPrompt: true }); return; }
					if (modes.has("cancel-timeout")) return;
					const reply = () => result(open, { stopReason: modes.has("cancel-end-turn") ? "end_turn" : "cancelled", usage: fixture.usage });
					if (st.cancelDelay) setTimeout(reply, st.cancelDelay); else reply();
					return;
				}
				if (!activePrompt || activePrompt.settled) { record({ cancelWithNoPrompt: true }); if (wakes.current) wakes.current.cancelled = true; }
				if (activePrompt && !activePrompt.settled) {
					activePrompt.cancelled = true;
					if (!modes.has("cancel-timeout")) {
						const current = activePrompt;
						current.onCancel?.();
						const reply = () => {
							if (current.settled) return;
							current.settled = true;
							if (activePrompt === current) activePrompt = null;
							result(current.id, { stopReason: "cancelled", usage: fixture.usage });
						};
						if (current.cancelDelay) setTimeout(reply, current.cancelDelay); else reply();
					}
				}
				return;
			}
			default: return error(m.id, -32601);
		}
	}

	let buf = "";
	// An answer is dealt with before the next frame, also when one read brings both: otherwise a message right behind an approval is refused as if AGY still waited for it.
	const frames = [];
	let reading = false;
	const readOn = () => {
		reading = false;
		while (frames.length) {
			const m = frames.shift();
			record({ in: shrink(logged(m)) });
			handle(m);
			if (m.method === undefined && frames.length) { reading = true; setImmediate(readOn); return; }
		}
	};
	process.stdin.on("data", d => {
		buf += d;
		let i;
		while ((i = buf.indexOf("\n")) >= 0) { frames.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); }
		if (!reading) readOn();
	});
	process.stdin.on("end", () => {
		record({ eof: true });
		if (modes.has("hold-pipe")) {
			require("node:child_process").spawn("/bin/sleep", ["3"], { detached: true, stdio: ["ignore", "inherit", "inherit"] }).unref();
			process.exit(0);
		}
		if (modes.has("ignore-eof")) setInterval(() => { }, 1000);
		else process.exit(0);
	});
	if (modes.has("ignore-term")) process.on("SIGTERM", () => record({ ignored: "SIGTERM" }));
};
