// RabbitMQ attendance forwarding queue with durable exchange, exponential-backoff
// TTL retry queue, and dead-letter queue (DLQ).
import amqp from "amqplib";
import { metrics } from "../../metrics/registry.js";

export function createRabbitQueue({ config, logger }) {
  const url = config.RABBITMQ_URL;
  const exchange = config.RABBITMQ_EXCHANGE || "psync.attendance";
  const retryExchange = `${exchange}.retry`;
  const dlxExchange = `${exchange}.dlx`;
  const queue = config.RABBITMQ_QUEUE || "attendance.forward";
  const retryQueue = `${queue}.retry`;
  const dlqQueue = `${queue}.dlq`;
  const prefetch = config.RABBITMQ_PREFETCH || 20;
  const baseDelayMs = config.RABBITMQ_RETRY_DELAY_MS || 30000;
  const maxAttempts = config.OUTBOX_MAX_ATTEMPTS || 12;

  let conn = null;
  let pubChannel = null;
  let subChannel = null;
  let connecting = null;
  let closed = false;
  let consumerHandler = null;
  let reconnectTimer = null;

  function isEnabled() {
    return Boolean(url);
  }

  async function assertTopology(ch) {
    await ch.assertExchange(exchange, "direct", { durable: true });
    await ch.assertExchange(retryExchange, "direct", { durable: true });
    await ch.assertExchange(dlxExchange, "direct", { durable: true });

    await ch.assertQueue(dlqQueue, { durable: true });
    await ch.bindQueue(dlqQueue, dlxExchange, "forward.dlq");

    await ch.assertQueue(queue, {
      durable: true,
      arguments: {
        "x-dead-letter-exchange": dlxExchange,
        "x-dead-letter-routing-key": "forward.dlq",
      },
    });
    await ch.bindQueue(queue, exchange, "forward");

    await ch.assertQueue(retryQueue, {
      durable: true,
      arguments: {
        "x-dead-letter-exchange": exchange,
        "x-dead-letter-routing-key": "forward",
      },
    });
    await ch.bindQueue(retryQueue, retryExchange, "retry");
  }

  function scheduleReconnect() {
    if (closed || !url || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect().catch((err) => {
        logger?.warn({ err: err.message }, "rabbitmq reconnect attempt failed");
        scheduleReconnect();
      });
    }, 5000);
    reconnectTimer.unref?.();
  }

  async function attachConsumer() {
    if (!consumerHandler || !conn || closed) return;
    if (subChannel) return;
    const ch = await conn.createChannel();
    await assertTopology(ch);
    await ch.prefetch(prefetch);
    ch.on("error", (err) => {
      logger?.warn({ err: err.message }, "rabbitmq consumer channel error");
      subChannel = null;
    });
    ch.on("close", () => {
      subChannel = null;
    });

    await ch.consume(queue, async (msg) => {
      if (!msg) return;
      let payload;
      try {
        payload = JSON.parse(msg.content.toString("utf8"));
      } catch (err) {
        logger?.error({ err: err.message }, "invalid rabbitmq message JSON; dead-lettering");
        ch.nack(msg, false, false);
        return;
      }

      const headers = msg.properties?.headers || {};
      const retryCount = Number(headers["x-retry-count"] || 0);
      const attempts = retryCount + 1;

      try {
        await consumerHandler.onMessage(payload, { attempts });
        ch.ack(msg);
      } catch (err) {
        if (attempts >= maxAttempts) {
          logger?.error(
            { err: err.message, attempts, sourceEventId: payload?.source_event_id },
            "rabbitmq message exceeded max attempts; sending to DLQ"
          );
          try {
            await consumerHandler.onDeadLetter?.(payload, err, attempts);
          } catch {
            /* best-effort DB mark */
          }
          ch.nack(msg, false, false);
          return;
        }

        const delayMs = Math.min(attempts, 10) * baseDelayMs;
        try {
          ch.publish(retryExchange, "retry", msg.content, {
            persistent: true,
            contentType: "application/json",
            expiration: String(delayMs),
            headers: {
              ...headers,
              "x-retry-count": attempts,
              "x-last-error": String(err.message).slice(0, 300),
            },
          });
          ch.ack(msg);
        } catch (pubErr) {
          logger?.error({ err: pubErr.message }, "rabbitmq retry publish failed; requeueing");
          ch.nack(msg, false, true);
        }
      }
    });

    subChannel = ch;
    logger?.info({ queue, prefetch }, "rabbitmq attendance consumer active");
  }

  async function connect() {
    if (!url || closed) return null;
    if (conn && pubChannel) return pubChannel;
    if (connecting) return connecting;

    connecting = (async () => {
      try {
        const c = await amqp.connect(url);
        c.on("error", (err) => {
          metrics.rabbitmqUp.set(0);
          logger?.warn({ err: err.message }, "rabbitmq connection error");
        });
        c.on("close", () => {
          metrics.rabbitmqUp.set(0);
          conn = null;
          pubChannel = null;
          subChannel = null;
          if (!closed) scheduleReconnect();
        });

        const ch = await c.createConfirmChannel();
        await assertTopology(ch);
        ch.on("error", (err) => {
          logger?.warn({ err: err.message }, "rabbitmq publish channel error");
          pubChannel = null;
        });
        ch.on("close", () => {
          pubChannel = null;
        });

        conn = c;
        pubChannel = ch;
        metrics.rabbitmqUp.set(1);
        logger?.info({ exchange, queue }, "rabbitmq connected");
        await attachConsumer();
        return pubChannel;
      } catch (err) {
        metrics.rabbitmqUp.set(0);
        scheduleReconnect();
        throw err;
      } finally {
        connecting = null;
      }
    })();

    return connecting;
  }

  async function publishAttendance(payload) {
    if (!url) throw new Error("RABBITMQ_URL not configured");
    const ch = await connect();
    if (!ch) throw new Error("RabbitMQ channel unavailable");
    const body = Buffer.from(JSON.stringify(payload), "utf8");
    await new Promise((resolve, reject) => {
      ch.publish(
        exchange,
        "forward",
        body,
        {
          persistent: true,
          contentType: "application/json",
          messageId: payload?.source_event_id ? String(payload.source_event_id) : undefined,
        },
        (err) => (err ? reject(err) : resolve())
      );
    });
  }

  async function startConsumer(handlers) {
    if (!url) return;
    consumerHandler = handlers;
    await connect();
    await attachConsumer();
  }

  async function queueDepth() {
    if (!url || !pubChannel) return 0;
    try {
      const q = await pubChannel.checkQueue(queue);
      return q?.messageCount || 0;
    } catch {
      return 0;
    }
  }

  function status() {
    if (!url) return "disabled";
    return conn && pubChannel ? "up" : "down";
  }

  async function close() {
    closed = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    await Promise.allSettled([
      subChannel?.close(),
      pubChannel?.close(),
      conn?.close(),
    ]);
    subChannel = null;
    pubChannel = null;
    conn = null;
    metrics.rabbitmqUp.set(0);
  }

  return {
    isEnabled,
    connect,
    publishAttendance,
    startConsumer,
    queueDepth,
    status,
    close,
  };
}
