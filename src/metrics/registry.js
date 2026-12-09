// Prometheus-compatible metrics. A single registry is shared process-wide.
import client from "prom-client";

const register = new client.Registry();
client.collectDefaultMetrics({ register, prefix: "psync_gateway_" });

export const metrics = {
  httpRequestsTotal: new client.Counter({
    name: "psync_gateway_http_requests_total",
    help: "Total HTTP requests handled",
    labelNames: ["listener", "method", "route", "status"],
    registers: [register],
  }),
  httpRequestDuration: new client.Histogram({
    name: "psync_gateway_http_request_duration_seconds",
    help: "HTTP request latency",
    labelNames: ["listener", "method", "route"],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [register],
  }),
  devicesOnline: new client.Gauge({
    name: "psync_gateway_devices_online",
    help: "Devices currently considered online",
    registers: [register],
  }),
  devicesTotal: new client.Gauge({
    name: "psync_gateway_devices_total",
    help: "Total known devices",
    labelNames: ["status"],
    registers: [register],
  }),
  attendanceReceived: new client.Counter({
    name: "psync_gateway_attendance_received_total",
    help: "Attendance records received from devices",
    labelNames: ["manufacturer"],
    registers: [register],
  }),
  attendanceProcessed: new client.Counter({
    name: "psync_gateway_attendance_processed_total",
    help: "Attendance records durably accepted",
    labelNames: ["result"], // stored | duplicate | unmatched | invalid | failed
    registers: [register],
  }),
  attendanceLatency: new client.Histogram({
    name: "psync_gateway_attendance_latency_seconds",
    help: "Time from device receipt to durable accept",
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5],
    registers: [register],
  }),
  protocolErrors: new client.Counter({
    name: "psync_gateway_protocol_errors_total",
    help: "Protocol parse/handling errors",
    labelNames: ["manufacturer", "code"],
    registers: [register],
  }),
  deviceRequests: new client.Counter({
    name: "psync_gateway_device_requests_total",
    help: "Requests received from devices",
    labelNames: ["manufacturer", "endpoint", "status"],
    registers: [register],
  }),
  dbUp: new client.Gauge({
    name: "psync_gateway_db_up",
    help: "1 if the gateway database is reachable",
    registers: [register],
  }),
  dbQueryDuration: new client.Histogram({
    name: "psync_gateway_db_query_duration_seconds",
    help: "Database query latency",
    labelNames: ["op"],
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1],
    registers: [register],
  }),
  commandsTotal: new client.Counter({
    name: "psync_gateway_commands_total",
    help: "Commands by status",
    labelNames: ["status"],
    registers: [register],
  }),
  outboxPending: new client.Gauge({
    name: "psync_gateway_outbox_pending",
    help: "Outbox rows and RabbitMQ queued messages awaiting delivery",
    registers: [register],
  }),
  rabbitmqUp: new client.Gauge({
    name: "psync_gateway_rabbitmq_up",
    help: "1 if RabbitMQ connection is active, 0 otherwise",
    registers: [register],
  }),
  gymosDelivery: new client.Counter({
    name: "psync_gateway_gymos_delivery_total",
    help: "GymOS delivery attempts",
    labelNames: ["result"],
    registers: [register],
  }),
  alertsOpen: new client.Gauge({
    name: "psync_gateway_alerts_open",
    help: "Open alerts",
    labelNames: ["severity"],
    registers: [register],
  }),
};

export { register };
