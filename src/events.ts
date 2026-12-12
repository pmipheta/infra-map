import type Docker from "dockerode";

export type DockerEvent = {
  Type?: string;
  Action?: string;
  status?: string;
  id?: string;
  Actor?: {
    ID?: string;
    Attributes?: Record<string, string>;
  };
  time?: number;
  timeNano?: number;
};

type DestroyableStream = NodeJS.ReadableStream & { destroy?: () => void };

/**
 * ฟัง Docker events แล้วเรียก onEvent ทุกครั้งที่มี event ใหม่
 * คืน cleanup function สำหรับหยุด stream
 */
export function watchDockerEvents(
  docker: Docker,
  onEvent: (event: DockerEvent) => void,
): () => void {
  let stream: DestroyableStream | undefined;
  let closed = false;

  void (async () => {
    try {
      const eventStream = (await docker.getEvents()) as DestroyableStream;

      if (closed) {
        eventStream.destroy?.();
        return;
      }

      stream = eventStream;
      let buffer = "";

      eventStream.on("data", (chunk: Buffer) => {
        buffer += chunk.toString("utf8");
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            onEvent(JSON.parse(trimmed) as DockerEvent);
          } catch (error) {
            console.error("[events] invalid JSON:", error);
          }
        }
      });

      eventStream.on("error", (error: Error) => {
        console.error("[events] stream error:", error.message);
      });
    } catch (error) {
      console.error("[events] cannot subscribe:", error);
    }
  })();

  return () => {
    closed = true;
    stream?.destroy?.();
  };
}
