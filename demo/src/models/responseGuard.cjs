"use strict";

// A provider can echo credentials even in a successful diagnostic. Hold only a matching
// suffix between chunks so ordinary SSE frames can still reach the browser immediately.
function responseGuard(apiKey) {
  const pattern = Buffer.from(apiKey);
  const prefix = new Uint16Array(pattern.length);
  for (let i = 1, n = 0; i < pattern.length; i++) {
    while (n && pattern[i] !== pattern[n]) n = prefix[n - 1];
    if (pattern[i] === pattern[n]) n++;
    prefix[i] = n;
  }
  let pending = Buffer.alloc(0);
  return {
    push(chunk) {
      const bytes = pending.length ? Buffer.concat([pending, chunk]) : Buffer.from(chunk);
      if (bytes.includes(pattern)) throw new Error("Unsafe upstream response.");
      let n = 0;
      for (let i = Math.max(0, bytes.length - pattern.length + 1); i < bytes.length; i++) {
        while (n && bytes[i] !== pattern[n]) n = prefix[n - 1];
        if (bytes[i] === pattern[n]) n++;
      }
      pending = n ? Buffer.from(bytes.subarray(bytes.length - n)) : Buffer.alloc(0);
      return bytes.subarray(0, bytes.length - n);
    },
    tail() { return pending; },
    dispose() { pending.fill(0); pattern.fill(0); },
  };
}

module.exports = { responseGuard };
