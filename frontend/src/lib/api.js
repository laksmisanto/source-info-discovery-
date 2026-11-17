const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";

export async function apiRequest(endpoint, options = {}){
  const response = await fetch(`${API_BASE_URL}${endpoint}`,{
    ...options,
    headers:{
      "Content-type": "application/json",
      ...options.headers,
    },
  });

  const responseText = await response.text();
  let result = null;
  let hasValidJson = false;

  if (responseText) {
    try {
      result = JSON.parse(responseText);
      hasValidJson = true;
    } catch {
      // Invalid JSON must not be treated as a successful API response.
    }
  }

  if (!hasValidJson || !response.ok || result?.success == false) {
    const error = new Error(result?.message || "API result failed");
    error.status = response.status;
    error.payload = hasValidJson ? result : null;
    throw error;
  }

  return result;
}
