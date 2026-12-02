import { PassThrough } from 'node:stream';
import { InputError } from './git.ts';

export class WorkspaceEvents {
  private clients = new Set<PassThrough>();
  private heartbeat = setInterval(() => this.send(': heartbeat\n\n'), 15_000).unref();

  connect() {
    if (this.clients.size >= 24) throw new InputError('Live update capacity reached', 429);
    const stream = new PassThrough();
    this.clients.add(stream);
    stream.once('close', () => this.clients.delete(stream));
    stream.write(': connected\n\n');
    return stream;
  }

  private send(frame: string) {
    for (const stream of this.clients) {
      // A stalled subscriber reconnects and reloads the committed snapshot.
      if (!stream.write(frame)) stream.destroy();
    }
  }

  publish() { this.send('data: workspace\n\n'); }

  close() {
    clearInterval(this.heartbeat);
    for (const stream of this.clients) stream.end();
    this.clients.clear();
  }
}
