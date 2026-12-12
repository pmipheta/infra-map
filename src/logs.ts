/**
 * Docker log streams are multiplexed with an 8-byte header per frame:
 * [stream type (1)][0][0][0][size (4, big endian)][payload...]
 */
export function decodeDockerLogs(buffer: Buffer): string {
  const parts: string[] = [];
  let offset = 0;

  while (offset + 8 <= buffer.length) {
    const type = buffer[offset];
    const size = buffer.readUInt32BE(offset + 4);

    if (type > 2 || size === 0 || offset + 8 + size > buffer.length) {
      break;
    }

    parts.push(buffer.subarray(offset + 8, offset + 8 + size).toString("utf8"));
    offset += 8 + size;
  }

  return parts.length > 0 ? parts.join("") : buffer.toString("utf8");
}
