import { createApp } from './app.js';
import { DatabaseManager } from './db/connection.js';
import { readConfig } from './config.js';

try {
  const config = readConfig(process.env);
  const database = new DatabaseManager(config);
  const server = createApp(config,{databaseHealth:()=>database.health()}).listen(config.PORT,config.HOST,()=>{
    console.info(JSON.stringify({event:'api_started',host:config.HOST,port:config.PORT,mode:config.AI_MODE}));
  });
  server.on('error',()=>{console.error('Unable to start API server. Check the configured host and port.');void database.close().finally(()=>process.exit(1));});
  void database.start().then(connected=>{
    console.info(JSON.stringify({event:'database_startup',status:connected?'connected':config.MONGODB_URI?'unavailable':'not_connected'}));
    if(!connected&&config.NODE_ENV==='production'){
      // A failed connection/index build must not become a ready production service.
      server.close(()=>{void database.close().finally(()=>process.exit(1));});
      setTimeout(()=>process.exit(1),10_000).unref();
    }
  });
  const shutdown=()=>{server.close(()=>{void database.close().finally(()=>process.exit(0));});setTimeout(()=>process.exit(1),10_000).unref();};
  process.once('SIGINT',shutdown);
  process.once('SIGTERM',shutdown);
} catch {
  // Do not print env values or configuration payloads.
  console.error('Invalid API configuration. Check NODE_ENV, PORT, HOST, WEB_ORIGIN, AI_MODE and MongoDB configuration.');
  process.exitCode=1;
}
