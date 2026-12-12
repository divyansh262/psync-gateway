// Command queue service. Enqueues commands, dispatches queued commands to
// polling devices, and records acknowledgements/results.
//
// Only commands the specific adapter declares as supported are accepted.
import { Errors } from "../../utils/errors.js";
import { metrics } from "../../metrics/registry.js";

export function createCommandQueueService({ commandRepo, deviceRepo, registry, config, logger }) {
  return {
    async enqueue({ deviceId, commandType, payload = {}, createdBy }) {
      const device = await deviceRepo.byId(deviceId);
      if (!device) throw Errors.notFound("Device not found");
      const adapter = registry.byManufacturer(device.manufacturer) || registry.adapters[0];
      const cap = adapter.capabilities;
      const capKey = {
        set_time: "setTime", sync_users: "syncUsers", delete_user: "deleteUser",
        disable_user: "disableUser", enable_user: "enableUser", read_info: "readInfo",
      }[commandType];
      if (capKey && cap[capKey] === false) {
        throw Errors.unsupported(`Command ${commandType} not supported by ${device.manufacturer}`);
      }
      const cmd = await commandRepo.enqueue({
        deviceId, commandType, payload, createdBy, ttlSeconds: config.COMMAND_TTL_SECONDS,
      });
      metrics.commandsTotal.inc({ status: "QUEUED" });
      logger.info({ deviceId, commandType, commandId: cmd.id }, "command queued");
      return cmd;
    },
    async list(deviceId) {
      return commandRepo.listByDevice(deviceId);
    },
    async get(id) {
      const c = await commandRepo.byId(id);
      if (!c) throw Errors.notFound("Command not found");
      return c;
    },
    async retry(id) {
      const c = await commandRepo.retry(id);
      if (!c) throw Errors.conflict("Command cannot be retried in its current state");
      metrics.commandsTotal.inc({ status: "QUEUED" });
      return c;
    },
    // Build the response body for a device poll. Returns null if unsupported.
    buildPollResponse(device) {
      const adapter = registry.byManufacturer(device.manufacturer) || registry.adapters[0];
      return { adapter };
    },
    async dispatch(device) {
      const { adapter } = this.buildPollResponse(device);
      const cmds = await commandRepo.claimNext(device.id);
      if (!cmds.length) return { body: adapter.emptyGetRequest(), commands: [] };
      const body = adapter.buildCommandResponse(device, cmds);
      for (const c of cmds) metrics.commandsTotal.inc({ status: "SENT" });
      return { body, commands: cmds };
    },
    async acknowledge(id, result) {
      // Device may echo a short CmdID (≤16 hex). Resolve prefix → full UUID first.
      let targetId = id;
      if (id) {
        const row = await commandRepo.resolveId(id);
        if (row) targetId = row.id;
      }
      const c = await commandRepo.acknowledge(targetId, result);
      if (c) metrics.commandsTotal.inc({ status: "ACKNOWLEDGED" });
      return c;
    },
    async complete(id, result) {
      let targetId = id;
      if (id) {
        const row = await commandRepo.resolveId(id);
        if (row) targetId = row.id;
      }
      const c = await commandRepo.complete(targetId, result);
      if (c) metrics.commandsTotal.inc({ status: "COMPLETED" });
      return c;
    },
    async fail(id, result) {
      const c = await commandRepo.fail(id, result);
      if (c) metrics.commandsTotal.inc({ status: "FAILED" });
      return c;
    },
    async expireStale() {
      await commandRepo.expireStale();
    },
  };
}
