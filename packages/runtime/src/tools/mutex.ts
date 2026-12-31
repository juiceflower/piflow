import path from "node:path";

/**
 * Per-file async mutex queue preventing concurrent write/edit operations on the
 * same resolved path from interleaving and corrupting file contents.
 */
export class FileMutationQueue {
  private readonly chains = new Map<string, Promise<unknown>>();

  async runExclusive<T>(filePath: string, task: () => Promise<T>): Promise<T> {
    const key = path.resolve(filePath).toLowerCase();
    const prev = this.chains.get(key) ?? Promise.resolve();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const nextChain = prev.then(() => gate);
    this.chains.set(key, nextChain);

    await prev;
    try {
      return await task();
    } finally {
      release();
      if (this.chains.get(key) === nextChain) {
        this.chains.delete(key);
      }
    }
  }
}
