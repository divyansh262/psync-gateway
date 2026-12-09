// Typed application errors with HTTP status + stable code.
export class AppError extends Error {
  constructor(code, message, status = 400, details = null) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const Errors = {
  badRequest: (msg, details) => new AppError("BAD_REQUEST", msg, 400, details),
  unauthorized: (msg = "Unauthorized") => new AppError("UNAUTHORIZED", msg, 401),
  forbidden: (msg = "Forbidden") => new AppError("FORBIDDEN", msg, 403),
  notFound: (msg = "Not found") => new AppError("NOT_FOUND", msg, 404),
  conflict: (msg, details) => new AppError("CONFLICT", msg, 409, details),
  deviceOffline: (msg = "Device is offline") => new AppError("DEVICE_OFFLINE", msg, 409),
  unsupported: (msg, details) => new AppError("UNSUPPORTED", msg, 422, details),
};
