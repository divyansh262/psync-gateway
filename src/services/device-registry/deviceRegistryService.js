// Device registry: claim, disable, reassign, config, and the claim-token flow.
import { randomBytes } from "node:crypto";
import { AppError, Errors } from "../../utils/errors.js";

// GymOS may be down or misconfigured; surface a clear 502 instead of a bare 500.
async function resolveGymSafe(gymos, gymId, branchId) {
  try {
    return await gymos.resolveGym(gymId, branchId);
  } catch (err) {
    if (err.status === 400 || err.status === 404) return { ok: false };
    throw new AppError("GYMOS_UNAVAILABLE", "GymOS is unreachable — cannot verify gym", 502);
  }
}

export function createDeviceRegistryService({ deviceRepo, claimRepo, gymos, config, logger }) {
  return {
    async get(id) {
      const d = await deviceRepo.byId(id);
      if (!d) throw Errors.notFound("Device not found");
      return d;
    },
    async list(opts) {
      return deviceRepo.list(opts);
    },

    // Issue a one-time claim token for a discovered device (optional extra
    // verification). A serial alone never authorises ownership.
    async issueClaimToken(deviceId) {
      const device = await this.get(deviceId);
      if (device.gym_id) throw Errors.conflict("Device already claimed");
      const token = randomBytes(24).toString("hex");
      // Token is stored hashed by caller flow; here we return it and the caller
      // persists via claimRepo when the claim is made. TTL enforced by caller.
      return { deviceId, token, expiresInSeconds: config.CLAIM_TOKEN_TTL_SECONDS };
    },

    // Authenticated claim. Verifies gym/branch via GymOS before assigning.
    async claim({ deviceId, gymId, branchId, claimedBy, claimMethod = "admin", claimToken }) {
      const device = await this.get(deviceId);
      if (device.gym_id) throw Errors.conflict("Device already claimed by another gym");
      if (device.status === "DISABLED") throw Errors.conflict("Device is disabled");

    // Verify the gym/branch exists in GymOS (source of truth) only when
    // GymOS sync is enabled. Device-only mode allows a local claim.
    if (config?.GYMOS_SYNC_ENABLED !== false) {
      const g = await resolveGymSafe(gymos, gymId, branchId);
      if (!g || g.ok === false) throw Errors.badRequest("Gym or branch not found in GymOS");
    }

      const updated = await claimRepo.claim({
        deviceId, gymId, branchId, claimedBy, claimMethod, claimToken,
      });
      logger.info({ deviceId, gymId, branchId, by: claimedBy }, "device claimed");
      return updated;
    },

    async disable(deviceId, by) {
      const device = await this.get(deviceId);
      const updated = await deviceRepo.setStatus(deviceId, "DISABLED");
      logger.warn({ deviceId, by, serial: device.serial_number }, "device disabled");
      return updated;
    },

    // Reassignment requires explicit admin approval (caller enforces auth) and
    // is audited via device_claims.
    async reassign({ deviceId, gymId, branchId, approvedBy }) {
      const device = await this.get(deviceId);
      if (!device.gym_id) throw Errors.conflict("Device is not claimed yet");
      const g = await resolveGymSafe(gymos, gymId, branchId);
      if (!g || g.ok === false) throw Errors.badRequest("Gym or branch not found in GymOS");
      const updated = await claimRepo.claim({
        deviceId, gymId, branchId, claimedBy: approvedBy, claimMethod: "reassign",
      });
      logger.warn({ deviceId, from: device.gym_id, to: gymId, by: approvedBy }, "device reassigned");
      return updated;
    },

    async setConfig(deviceId, cfg) {
      await this.get(deviceId);
      return deviceRepo.setConfig(deviceId, cfg);
    },
  };
}
