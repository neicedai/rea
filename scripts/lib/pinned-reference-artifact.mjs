import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { open } from "node:fs/promises";

/** Fixed profile sizes bound allocation; failed cleanup retains its exact handle owner. */
export async function readPinnedReferenceArtifact(path, size, digest) {
  const handle = await open(path, "r");
  let primary;
  try {
    assert.equal((await handle.stat()).size, size, `Reference size: ${path}`);
    const bytes = Buffer.alloc(size + 1);
    let position = 0;
    while (position < bytes.length) {
      const read = await handle.read(
        bytes,
        position,
        bytes.length - position,
        position,
      );
      if (read.bytesRead === 0) break;
      position += read.bytesRead;
    }
    assert.equal(position, size, `Reference changed while reading: ${path}`);
    const content = bytes.subarray(0, size);
    assert.equal(
      createHash("sha256").update(content).digest("hex"),
      digest,
      `Reference SHA-256: ${path}`,
    );
    return content;
  } catch (cause) {
    primary = { cause };
    throw cause;
  } finally {
    try {
      await handle.close();
    } catch (cleanup) {
      const failure = new AggregateError(
        primary === undefined ? [cleanup] : [primary.cause, cleanup],
        `Reference handle cleanup failed: ${path}`,
      );
      failure.cleanup_owner = { close: () => handle.close() };
      throw failure;
    }
  }
}
