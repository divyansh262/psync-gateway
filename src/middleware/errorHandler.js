// Centralised error handler. Maps AppError -> HTTP status; hides internals.
import { AppError } from "../utils/errors.js";
import { ZodError } from "zod";

export function errorHandlerPlugin(app, { logger }) {
  app.setErrorHandler((err, req, reply) => {
    let status;
    let code;
    let details;
    if (err instanceof ZodError) {
      status = 422;
      code = "VALIDATION_ERROR";
      details = err.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    } else if (err instanceof AppError) {
      status = err.status;
      code = err.code;
      details = err.details || undefined;
    } else {
      status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
      code = err.code || "INTERNAL";
    }

    if (status >= 500) {
      logger.error({ err: err.message, stack: err.stack, requestId: req.id }, "unhandled error");
    } else {
      logger.warn({ code, msg: err.message, requestId: req.id }, "request rejected");
    }
    // AppError messages are intentional (safe for clients). Unexpected 5xx
    // messages are hidden to avoid leaking internals.
    const isAppError = err instanceof AppError;
    reply.code(status).send({
      error: {
        code,
        message: status >= 500 && !isAppError ? "Internal error" : err.message,
        requestId: req.id,
        details,
      },
    });
  });
}
