# Real-device verification checklist

The simulator proves protocol *shape*, not firmware compatibility. Every item
below marked `verify:"device"` **must** be confirmed on physical hardware before
production use. Tick items only after observing real device behaviour.

## Candidates

| Manufacturer | Models to test | Adapter |
| --- | --- | --- |
| ZKTeco | MB460, iFace, SpeedFace | `src/protocols/zkteco` |
| eSSL | MB20, MB20C | `src/protocols/essl` |

Use firmware as shipped; note the exact version string reported in the handshake.

## 1. Handshake / registration

- [ ] `GET /iclock/cdata?SN=..&options=all&push=1` returns exactly `OK` (no BOM, no trailing newline surprises).
- [ ] Device retries registration until it receives `OK`.
- [ ] Serial number in the query matches the label on the housing.
- [ ] `ver=` / `mfr=` / `model=` (top-level or inside `options=`) are parsed into the devices table.
- [ ] Device continues to operate when the gateway responds `ERR:NO_SERIAL` for a malformed request.

## 2. Attendance upload

- [ ] `POST /iclock/cdata?SN=..&table=attlog` with tab-separated lines returns `OK: n` where `n` is the line count.
- [ ] Packed timestamp format is `YYYYMMDDHHmmss` in device-local time (confirm timezone handling).
- [ ] Verify-method codes map correctly: `0` password, `1` fingerprint, `2` card, `15`/`20` face (record any unknown codes).
- [ ] Re-uploading the same batch does not create duplicate rows (device retry behaviour).
- [ ] Multi-line batch (50+ punches) is accepted in one POST.
- [ ] `table=operlog` is acknowledged and does not pollute attendance_logs.

## 3. Polling / command queue

- [ ] `GET /iclock/getrequest?SN=..&INFO=all` returns `OK` when idle.
- [ ] Queued command is delivered in the documented framing: `C:<id>:<payload>` (one per line).
- [ ] Device posts results to `POST /iclock/devicecmd` (form or tab-separated `id` / `result` / `cmd`).
- [ ] Successful result (`OK` or `1`) marks the command COMPLETED; anything else marks FAILED/ACKNOWLEDGED.
- [ ] **Exact byte framing of `C:` lines varies by firmware — capture a packet dump and update `buildCommandResponse`.**

## 4. Command payload placeholders

These serialisations are best-effort and marked `verify:"device"` in
`src/protocols/zkteco/index.js`:

- [x] `set_time` → emits `SET OPTIONS DateTime=YYYY-MM-DD HH:MM:SS` (Return=0 on eSSL x2008 ZLM60). `SET TIME:` returns -1002. `MainTime` in INFO stays 1970-01-01 even when RTC is correct (firmware quirk — trust OPLOG/punch timestamps).
- [ ] `sync_users` → `UPDATEUSER` accepted (or record the real command, e.g. `C:cmd:user:` framing).
- [ ] `delete_user` → `DELETEDATA:<pin>` removes the user on-device.
- [ ] `disable_user` → `DISABLEUSER:<pin>` locks the user without deletion.
- [ ] Capabilities flags (`setTime`, `syncUsers`, `deleteUser`, `disableUser`) match observed behaviour — flip any that fail.

## 5. Connectivity / resilience

- [ ] Device keeps retrying through a 60s gateway outage and recovers cleanly.
- [ ] Heartbeats (`device_heartbeats`) appear for every successful request.
- [ ] Device transitions ACTIVE → OFFLINE after `OFFLINE_AFTER_SECONDS` of silence and recovers on next contact.
- [ ] Large attlog backlog (several thousand lines) drains without device-side timeout.
- [ ] Plain HTTP on port 80 (via Caddy) and HTTPS on 443 both work for devices that support TLS.

## 6. Security

- [ ] Device listener IP allowlist (`DEVICE_ALLOWED_CIDRS`) blocks non-allowlisted sources.
- [ ] Management API returns 401 without `Bearer` token; 403/401 with wrong token.
- [ ] Shared secret (`x-gateway-secret`) is rejected when wrong on GymOS-facing calls.
- [ ] No serial numbers or member pins appear in unauthenticated error bodies.

## 7. Sign-off

| Field | Value |
| --- | --- |
| Device model | |
| Firmware version | |
| Serial | |
| Tested by | |
| Date | |
| Result (pass/fail) | |
| Packet captures attached | yes / no |
| Follow-up issues | |

Record unknown verify codes, command framing dumps, and firmware quirks as
issues; update the adapter and this checklist when resolved.
