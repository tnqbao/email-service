export interface CloudflareEnv {
  // Bindings (D1, Queues, Secrets) go here
}

export default {
  async queue(batch: unknown, _env: CloudflareEnv): Promise<void> {
    // TODO: Wire Cloudflare Queue inbound adapter with application service
    void batch;
  },
};
