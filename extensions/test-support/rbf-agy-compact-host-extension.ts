// pi-21.11 (A21.11-7): the AGY provider in a real Pi next to rbf-codex and rbf-rewind. Unlike rbf-agy-acp-host-extension.ts it installs no offline guard, which would block the Codex provider too:
// AGY is still never reached, because the executable it is given is agy-host-shim.cjs, which serves only the fake `agy acp` and `agy models`.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createRbfAgy } from "../rbf-agy.js";
export default function host(pi: ExtensionAPI) {
	if (!process.env.PI213_OFFLINE_ROOT) throw new Error("PI213_OFFLINE_ROOT must name an existing directory");
	createRbfAgy({ executable: join(import.meta.dirname, "agy-host-shim.cjs") })(pi);
	pi.on("session_start", (event, ctx) => { ctx.ui.notify("ACP_READY_" + event.reason, "info"); });
	pi.on("agent_end", (_event, ctx) => {
		const file = ctx.sessionManager.getSessionFile();
		if (file) ctx.ui.notify(`ACP_SAVED_C${readFileSync(file, "utf8").split("\n").filter(l => l.includes("rbf-agy-acp-completion/v1")).length}`, "info");
	});
}
