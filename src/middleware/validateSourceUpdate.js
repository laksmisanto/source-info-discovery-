const editableFields = new Set([
  "name",
  "slug",
  "site",
  "domain",
  "language",
  "country",
  "type",
  "status",
]);

const nullableFields = new Set(["language", "country", "type", "status"]);

const validateSourceUpdate = (req, res, next) => {
  const body = req.body;
  const errors = [];

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return res.status(400).json({
      success: false,
      message: "validation failed",
      error: ["Request body must be an object"],
    });
  }

  const fields = Object.keys(body);

  if (fields.length === 0) {
    errors.push("At least one editable field must be provided");
  }

  for (const field of fields) {
    if (!editableFields.has(field)) {
      errors.push(`Field '${field}' cannot be updated`);
      continue;
    }

    const value = body[field];

    if (value === null && nullableFields.has(field)) {
      continue;
    }

    if (typeof value !== "string" || !value.trim()) {
      errors.push(`Field '${field}' must be a non-empty string`);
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

module.exports = validateSourceUpdate;
