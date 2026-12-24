// Only these local messages cross the server/browser boundary. An upstream
// message or exception can contain request details, including credentials.
const messages = {
  invalid_credentials: "Check the API credentials for this project.",
  access_denied: "Check this project's permissions for image editing.",
  region_mismatch: "Check the regional endpoint for this project.",
  model_unavailable: "This project cannot use the selected image model.",
  rate_limit: "Too many requests. Try again later.",
  content_policy: "This edit was blocked by the content policy.",
  incomplete: "Image stream ended before a final image was returned.",
  failed: "Style generation failed. Please try again.",
};

type ErrorCode = keyof typeof messages;

export class ImageEditError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode) {
    super(messages[code]);
    this.code = code;
  }

  get blocksSession() {
    return (
      this.code === "invalid_credentials" ||
      this.code === "access_denied" ||
      this.code === "model_unavailable" ||
      this.code === "region_mismatch"
    );
  }
}

export function editError(payload: unknown, status?: number): ImageEditError {
  const outer = payload as {
    code?: unknown;
    param?: unknown;
    error?: { code?: unknown; param?: unknown };
  } | null;
  const code = outer?.error?.code ?? outer?.code;
  const param = outer?.error?.param ?? outer?.param;
  if (
    status === 401 ||
    code === "invalid_api_key" ||
    code === "authentication_error"
  ) {
    return new ImageEditError("invalid_credentials");
  }
  if (code === "data_residency_mismatch")
    return new ImageEditError("region_mismatch");
  if (
    code === "model_not_found" ||
    (code === "invalid_value" && param === "model")
  ) {
    return new ImageEditError("model_unavailable");
  }
  if (code === "content_policy_violation")
    return new ImageEditError("content_policy");
  if (status === 403 || code === "permission_denied")
    return new ImageEditError("access_denied");
  if (status === 429 || code === "rate_limit_exceeded")
    return new ImageEditError("rate_limit");
  return new ImageEditError("failed");
}

// Forbidden responses can contain useful model or residency codes. Bound
// the wait and the bytes we inspect, then fall back to the HTTP status.
export async function responseError(response: Response) {
  const { body, status } = response;
  if (status === 401 || !body) {
    void body?.cancel().catch(() => {});
    return editError(null, status);
  }
  const reader = body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  const timer = setTimeout(cancel, 1000);
  try {
    const decoder = new TextDecoder();
    let text = "";
    let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) return editError(JSON.parse(text + decoder.decode()), status);
      bytes += value.byteLength;
      if (bytes > 32 * 1024) return editError(null, status);
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return editError(null, status);
  } finally {
    clearTimeout(timer);
    cancel();
    reader.releaseLock();
  }
}
