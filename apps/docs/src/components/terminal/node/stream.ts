// node:stream for memfs, which defines its file streams as it loads. Nothing
// here opens one.
import { EventEmitter } from "events";

export { EventEmitter as Readable, EventEmitter as Writable };
