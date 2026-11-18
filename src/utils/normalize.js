
function normalizeString(value) {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim();

  return normalized.length > 0 ? normalized : null;
}

function normalizeLanguage(value) {
  const normalized = normalizeString(value);

  if (!normalized) {
    return null;
  }

  return normalized.toLowerCase();
}

function normalizeUrl(value) {
  const normalized = normalizeString(value);

  if (!normalized) {
    return null;
  }

  try {
    const url = new URL(normalized);

    if (!["http:", "https:"].includes(url.protocol)) {
      return null;
    }

    url.hash = "";

    return url.toString();
  } catch {
    return null;
  }
}

function isHtmlMediaType(value) {
  if (typeof value !== "string") return false;
  const mediaType = value.split(";", 1)[0].trim().toLowerCase();
  return mediaType === "text/html" || mediaType === "application/xhtml+xml";
}

module.exports = {
  normalizeString,
  normalizeLanguage,
  normalizeUrl,
  isHtmlMediaType,
};
