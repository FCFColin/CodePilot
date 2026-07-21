import { Stream } from 'effect';

export interface SSEFrame {
  readonly event?: string;
  readonly data: string;
  readonly id?: string;
  readonly retry?: number;
}

export function sseFraming<E>(
  chunks: Stream.Stream<Uint8Array | string, E>,
): Stream.Stream<SSEFrame, E> {
  return chunks.pipe(
    Stream.map((c) => (typeof c === 'string' ? c : new TextDecoder().decode(c))),
    Stream.mapAccum('', (buffer, chunk) => {
      const text = buffer + chunk;
      const frames: SSEFrame[] = [];
      let cursor = 0;
      while (true) {
        const sep = text.indexOf('\n\n', cursor);
        if (sep === -1) break;
        const block = text.slice(cursor, sep);
        cursor = sep + 2;
        const frame = parseSSEBlock(block);
        if (frame !== null) frames.push(frame);
      }
      const remaining = text.slice(cursor);
      return [remaining, frames] as const;
    }),
    Stream.flatMap((frames) => Stream.fromIterable(frames)),
  );
}

export function parseSSEBlock(block: string): SSEFrame | null {
  const lines = block.split('\n');
  let event: string | undefined;
  let data: string[] = [];
  let id: string | undefined;
  let retry: number | undefined;
  for (const line of lines) {
    if (line === '' || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const field = line.slice(0, colon);
    const value = line.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
    else if (field === 'id') id = value;
    else if (field === 'retry') retry = Number(value);
  }
  if (data.length === 0 && event === undefined) return null;
  return { event, data: data.join('\n'), id, retry };
}

export function framesFromStrings(lines: ReadonlyArray<string>): Stream.Stream<SSEFrame> {
  return sseFraming(Stream.fromIterable(lines));
}
