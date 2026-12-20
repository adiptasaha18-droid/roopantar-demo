import { readConfig } from './config.js';
import { createApp } from './app.js';
import { DatabaseManager } from './db/connection.js';

const config = readConfig(process.env);
const database = new DatabaseManager(config);
const app = createApp(config, {
  database,
  databaseHealth: () => database.health(),
});

const server = app.listen(config.PORT, config.HOST, () => {
  console.log(
    JSON.stringify({
      level: 'info',
      event: 'server_listening',
      host: config.HOST,
      port: config.PORT,
      env: config.NODE_ENV,
    }),
  );
});

database.start().then(async (connected) => {
  if (!connected && config.NODE_ENV === 'production') {
    console.error(JSON.stringify({ level: 'error', event: 'database_startup_failed' }));
    server.close();
    await database.close();
    process.exit(1);
  }
});

async function shutdown(signal: string) {
  console.log(JSON.stringify({ level: 'info', event: 'shutdown', signal }));
  server.close();
  await database.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
