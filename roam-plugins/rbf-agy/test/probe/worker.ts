import { appendFileSync, existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { BACKGROUND_CONTEXT, type Context, contribute, defineFacet, uuidv7 } from "@earendil-works/pi-roam/v1";
import { defineExtension, GenerationTask, hook, NodeExecutionEnv, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import { HarnessPlugins, SessionHarness, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Box, probe } from "./contract.ts";

export default defineFacet((host, self) => {
	let direct: (() => Promise<{ stopReason: string; errorMessage?: string }>) | undefined;
	thingHarness(self, Box);
	contribute(host, probe.id("tasks"), (object) => {
		const harness = object.registry(SessionHarness);
		const { session, host: worker } = object.registry(WorkerRuntime).value;
		const tasks = `${process.env.RBF_AGY_PROBE}/${session}`;
		const act = async (what: string, ctx: Context) => {
			const open = harness.value!;
			const author = { agent: { kind: "agent" as const, session, name: "Otto" }, plugin: { kind: "plugin" as const, plugin: "rbf.agy-probe" as never, name: "Probe" } };
			const input = { text: "psst", requestId: uuidv7(), whenBusy: "steer" as const };
			if (what === "agent" || what === "plugin") return void (await open.submit(undefined, { ...input, author: author[what] }, ctx));
			if (what === "direct") {
				const answer = await direct!();
				return appendFileSync(`${tasks}.answers`, `${answer.stopReason}: ${answer.errorMessage}\n`);
			}
			throw new Error(`probe: ${what}?`);
		};
		object.open(
			async () =>
				setInterval(() => {
					if (!existsSync(tasks) || harness.value === undefined) return;
					renameSync(tasks, `${tasks}.taken`);
					void worker.root((ctx) => act(readFileSync(`${tasks}.taken`, "utf8"), ctx), BACKGROUND_CONTEXT);
				}, 25),
			async (timer) => clearInterval(timer),
		);
		object.contribute(MachineEnvs, [
			{
				kind: Box.name,
				env: async (_machine, _workspace, { folder }) => Object.defineProperty(new NodeExecutionEnv({ cwd: folder }), "id", { value: "probe:box" }),
				process: () => Promise.reject(new Error("probe: no processes")),
				fetch: () => Promise.reject(new Error("probe: no fetch")),
				uploads: async () => "/tmp",
			},
		]);
		object.contribute(HarnessPlugins, [
			defineExtension({
				name: probe.id("requests"),
				hooks: [
					hook(GenerationTask, {
						beforeRequest: async ({ messages }, { agent, models }, ctx) => {
							const { model } = await agent(ctx);
							direct = () => models.completeSimple(models.getModel(model!.provider, model!.modelId)!, { messages: [{ role: "user", content: "direct", timestamp: 0 }] }, {});
							appendFileSync(`${tasks}.requests`, `${JSON.stringify({ model: model?.modelId, messages })}\n`);
							return undefined;
						},
						afterResponse: () => {
							if (!existsSync(`${tasks}.die`)) return;
							rmSync(`${tasks}.die`);
							process.kill(process.pid, "SIGKILL");
						},
					}),
				],
			}),
		]);
	});
});
