export type ParsedSseChunk = {
  eventName: string;
  data: string;
};

export function isEventStream(response: Response) {
  const mediaType = response.headers
    .get("content-type")
    ?.split(";", 1)[0]
    .trim()
    .toLowerCase();
  return mediaType === "text/event-stream";
}

export const parseSseChunk = (rawChunk: string): ParsedSseChunk | null => {
  const lines = rawChunk.split("\n");
  let eventName = "message";
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    // SSE consumes one optional space after the colon, preserving payload whitespace.
    const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "event") eventName = value || "message";
    if (field === "data") dataLines.push(value);
  }

  if (!dataLines.length) return null;

  return {
    eventName,
    data: dataLines.join("\n"),
  };
};

export const formatSseChunk = (
  eventName: string,
  payload: Record<string, unknown>,
) => `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;

/** Read complete events without assuming packet boundaries coincide with lines. */
export async function* readSse(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let skipLF = false;
  let line = "";
  let event = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      const text = decoder.decode(value, { stream: !done });
      if (text) {
        // A CR ends the line immediately, even if its optional LF arrives later.
        let start = skipLF && text.startsWith("\n") ? 1 : 0;
        skipLF = text.endsWith("\r");
        const endings = /\r\n?|\n/g;
        endings.lastIndex = start;
        for (
          let match = endings.exec(text);
          match;
          match = endings.exec(text)
        ) {
          line += text.slice(start, match.index);
          start = endings.lastIndex;
          if (line) {
            event += `${line}\n`;
            line = "";
          } else if (event) {
            const parsed = parseSseChunk(event);
            event = "";
            if (parsed) yield parsed;
          }
        }
        line += text.slice(start);
      }
      if (done) break;
    }
    const trailing = parseSseChunk(event + line);
    if (trailing) yield trailing;
  } finally {
    // A terminal event must take effect even if upstream cleanup stalls.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Interpret image stream controls without normalizing SSE payloads. */
export async function* readImageEvents(stream: ReadableStream<Uint8Array>) {
  for await (const { eventName, data } of readSse(stream)) {
    // Only a standalone marker may end the stream. Keep multiline data intact.
    if (/^[ \t]*\[DONE\][ \t]*$/.test(data)) return;
    yield { eventName: eventName.trim(), data };
  }
}
