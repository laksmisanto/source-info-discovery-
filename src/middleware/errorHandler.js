const errorHandler = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  let statusCode = 500;
  let message = "Internal Server Error";

  // Malformed JSON from express.json()
  if (err.type === "entity.parse.failed") {
    statusCode = 400;
    message = "Invalid JSON request body";
  }

  // Mongoose validation error
  else if (err.name === "ValidationError") {
    statusCode = 400;
    message = "Database validation failed";
  }

  // Invalid MongoDB ObjectId
  else if (err.name === "CastError") {
    statusCode = 400;
    message = "Invalid resource ID";
  }

  // Duplicate MongoDB key
  else if (err.code === 11000) {
    statusCode = 409;
    message = "A resource with this value already exists";
  }

  const logEntry = {
    name: err.name || "Error",
    code: err.code,
    type: err.type,
    statusCode,
  };

  if (err.name === "ValidationError") {
    const validationErrors =
      err.errors && typeof err.errors === "object" ? err.errors : {};

    logEntry.validationErrors = Object.keys(validationErrors).map((key) => {
      const fieldError = validationErrors[key];
      const fieldErrorObject =
        fieldError && typeof fieldError === "object" ? fieldError : {};

      return {
        path:
          typeof fieldErrorObject.path === "string"
            ? fieldErrorObject.path
            : key,
        name:
          typeof fieldErrorObject.name === "string"
            ? fieldErrorObject.name
            : undefined,
        kind:
          typeof fieldErrorObject.kind === "string"
            ? fieldErrorObject.kind
            : undefined,
      };
    });
  }

  console.error("Request error", logEntry);

  res.status(statusCode).json({
    success: false,
    message,
  });
};

module.exports = errorHandler;
