const requiredFields = {
  name: "Name",
  slug: "Slug",
  site: "Site",
  domain: "Domain",
};

const optionalFields = ["language", "country", "type", "status"];

const validateSource = (req, res, next) => {
  const body = req.body;
  const errors = [];

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    errors.push("Request body must be an object");
  } else {
    for (const [field, label] of Object.entries(requiredFields)) {
      const value = body[field];

      if (typeof value !== "string" || !value.trim()) {
        errors.push(`${label} is required and must be a non-empty string`);
      }
    }

    for (const field of optionalFields) {
      const value = body[field];

      if (
        value !== undefined &&
        value !== null &&
        (typeof value !== "string" || !value.trim())
      ) {
        errors.push(`${field} must be a non-empty string or null`);
      }
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: "validation failed",
      error: errors,
    });
  }

  next();
};

module.exports = validateSource;
