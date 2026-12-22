import { tmpdir } from "node:os";
import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { plainFetch } from "@earendil-works/pi-roam/v1/environments";
import { NodeExecutionEnv, thingServer } from "@earendil-works/pi-roam/v1/server";
import { MachineHosts, machineStatus } from "@earendil-works/pi-roam/v1/server/environments";
import { Box, probe } from "./contract.ts";

export default defineFacet((host) => {
	thingServer(host, Box, { implement: ({ thing, self }) => ({ status: machineStatus(self, thing) }) });
	contribute(host, probe.id("host"), (self) =>
		self.contribute(MachineHosts, {
			kind: Box.name,
			connect: async () => ({
				host: { env: new NodeExecutionEnv({ cwd: "/" }), home: tmpdir() as never, hidden: [], platform: "posix", uploads: `${tmpdir()}/uploads`, fetch: plainFetch },
				close: () => {},
			}),
		}),
	);
});
