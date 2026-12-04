// Minimal Workers KV type for the Node (local mode) type check.
interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}
