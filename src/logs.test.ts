import { describe, expect, it } from "vitest";
import { decodeDockerLogs } from "./logs.js";

function frame(stream: number, text: string) {
  const payload = Buffer.from(text, "utf8");
  const header = Buffer.alloc(8);
  header[0] = stream;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

describe("decodeDockerLogs", () => {
  it("decodes multiple stdout/stderr frames", () => {
    const buffer = Buffer.concat([
      frame(1, "hello\n"),
      frame(2, "error\n"),
      frame(1, "world\n"),
    ]);

    expect(decodeDockerLogs(buffer)).toBe("hello\nerror\nworld\n");
  });

  it("falls back to raw UTF-8 for TTY streams", () => {
    expect(decodeDockerLogs(Buffer.from("plain text"))).toBe("plain text");
  });

  it("ignores a truncated frame", () => {
    const buffer = Buffer.concat([frame(1, "ok"), frame(1, "cut").subarray(0, 5)]);
    expect(decodeDockerLogs(buffer)).toBe("ok");
  });
});
