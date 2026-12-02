import { PassThrough } from 'node:stream';
import { InputError } from './git.ts';

interface WorkspaceChange {
  project?: string;
  membership?: string;
}

export class WorkspaceEvents {
  private clients = new Map<PassThrough, (change: WorkspaceChange) => boolean>();
  private heartbeat = setInterval(() => this.send(': heartbeat\n\n'), 15_000).unref();

  connect(permits: (change: WorkspaceChange) => boolean) {
    if (this.clients.size >= 24) throw new InputError('Live update capacity reached', 429);
    const stream = new PassThrough();
    this.clients.set(stream, permits);
    stream.once('close', () => this.clients.delete(stream));
    stream.write(': connected\n\n');
    return stream;
  }

  private send(frame: string, change?: WorkspaceChange) {
    for (const [stream, permits] of this.clients) {
      // A stalled subscriber reconnects and reloads the committed snapshot.
      if ((!change || permits(change)) && !stream.write(frame)) stream.destroy();
    }
  }

  publish(change: WorkspaceChange) { this.send('data: workspace\n\n', change); }

  close() {
    clearInterval(this.heartbeat);
    for (const stream of this.clients.keys()) stream.end();
    this.clients.clear();
  }
}
