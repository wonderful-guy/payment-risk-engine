import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { datasetCustomers, generateDataset } from '../sim/generator.js';
import { LiveTraffic } from '../sim/live.js';
import { createService } from './app.js';
import { loadConfig } from './config.js';
import { createServer } from './http.js';

if (existsSync('.env')) process.loadEnvFile('.env');

const SEED = 42;
const SIZE = 5000;

async function main(): Promise<void> {
  const config = loadConfig();
  const service = createService(config);

  if (config.seedData && service.isEmpty()) {
    const started = Date.now();
    const count = await service.seed(generateDataset({ seed: SEED, size: SIZE }));
    console.log(`Seeded ${count} synthetic payments in ${((Date.now() - started) / 1000).toFixed(1)}s (${config.databasePath})`);
  }

  const webDir = fileURLToPath(new URL('../web/', import.meta.url));
  // "localhost" may resolve to ::1 or 127.0.0.1, so listen on both loopbacks.
  const hosts = config.host === 'localhost' ? ['127.0.0.1', '::1'] : [config.host];
  const servers = hosts.map(() => createServer(service, { webDir }));
  await Promise.all(
    servers.map(
      (s, i) =>
        new Promise<void>((resolve, reject) => {
          s.once('error', (err: NodeJS.ErrnoException) =>
            i > 0 && (err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT') ? resolve() : reject(err),
          );
          s.listen(config.port, hosts[i], resolve);
        }),
    ),
  ).catch((err: NodeJS.ErrnoException) => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${config.port} is in use. Set PORT to another value.` : err.message);
    process.exit(1);
  });

  const shown = config.host === 'localhost' || config.host === '0.0.0.0' ? 'localhost' : config.host;
  console.log(`payment-risk-engine listening on http://${shown}:${config.port}`);
  console.log(`  Dashboard:  http://${shown}:${config.port}/`);
  console.log(`  Score API:  POST http://${shown}:${config.port}/score`);
  console.log(`  Reviewer:   ${service.reviewerName ?? 'off'}${config.reviewer === 'mock' ? ' (deterministic, no API key needed)' : ''}`);
  console.log(`  Demo traffic: ${config.demoTraffic ? `on, every ${config.trafficIntervalMs} ms` : 'off'}`);

  let timer: NodeJS.Timeout | undefined;
  if (config.demoTraffic && config.trafficIntervalMs > 0) {
    // Continue the seeded story: same customers, account ages shifted to now.
    const dataset = generateDataset({ seed: SEED, size: SIZE });
    const shift = Date.now() - Date.parse(dataset[dataset.length - 1]!.event.timestamp);
    const customers = datasetCustomers({ seed: SEED, size: SIZE }).map((c) => ({ ...c, createdTs: c.createdTs + shift }));
    const traffic = new LiveTraffic(customers);
    timer = setInterval(() => {
      const tx = traffic.next(Date.now());
      if (!tx) return;
      service
        .score(tx.event, { source: 'demo', label: tx.pattern })
        .then((res) => service.setOutcome(tx.event.id, res.decision === 'block' ? 'declined' : tx.auth_result))
        .catch((err: Error) => console.error('Demo traffic failed:', err.message));
    }, config.trafficIntervalMs);
  }

  // Keep 30 days of window data. Decisions and stats stay.
  const prune = setInterval(() => service.history.prune(Date.now() - 30 * 86_400_000), 3_600_000);

  const shutdown = () => {
    if (timer) clearInterval(timer);
    clearInterval(prune);
    let open = servers.length;
    for (const s of servers) s.close(() => --open === 0 && process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
