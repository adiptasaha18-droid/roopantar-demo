import mongoose,{type Connection} from 'mongoose';
import {createModels, initializeIndexes,type DatabaseModels} from './models.js';
import type {DatabaseStatus} from '../../../../packages/contracts/src/api.js';

type Config={MONGODB_URI?:string;MONGODB_DB:string};
const silent=()=>{};

/** Optional Atlas/localhost MongoDB connection. Health is never optimistic. */
export class DatabaseManager {
  private conn:Connection|null=null;
  private internalModels:DatabaseModels|null=null;
  private starting:Promise<boolean>|null=null;
  private closing=false;
  private state:DatabaseStatus='not_connected';
  private pinging:Promise<DatabaseStatus>|null=null;
  private lastPing=0;
  constructor(private readonly config:Config) {}
  get models():DatabaseModels {
    if(!this.internalModels||this.conn?.readyState!==1||this.closing)throw new Error('DATABASE_NOT_READY');
    return this.internalModels;
  }
  get connection():Connection {
    if(!this.conn||!this.internalModels||this.conn.readyState!==1||this.closing)throw new Error('DATABASE_NOT_READY');
    return this.conn;
  }
  start():Promise<boolean> {
    if(!this.config.MONGODB_URI||this.closing)return Promise.resolve(false);
    if(this.internalModels&&this.conn?.readyState===1)return Promise.resolve(true);
    if(this.starting)return this.starting;
    this.state='connecting';
    this.starting=this.open().finally(()=>{this.starting=null});
    return this.starting;
  }
  private async open():Promise<boolean>{
    try{
      if(this.conn)await this.conn.close().catch(silent);
      const conn=mongoose.createConnection();
      this.conn=conn;
      conn.on('error',()=>{if(!this.closing&&this.conn===conn){this.state='unavailable';this.lastPing=0;}});
      conn.on('disconnected',()=>{if(!this.closing&&this.conn===conn){this.state='unavailable';this.lastPing=0;}});
      await conn.openUri(this.config.MONGODB_URI!,{
        dbName:this.config.MONGODB_DB,serverSelectionTimeoutMS:5000,connectTimeoutMS:5000,socketTimeoutMS:6000,
        maxPoolSize:10,minPoolSize:0,autoIndex:false,autoCreate:false,bufferCommands:false
      });
      const models=createModels(conn);
      await initializeIndexes(models);
      await conn.db!.command({ping:1},{timeoutMS:2500});
      if(this.closing){await conn.close();return false;}
      this.internalModels=models;
      this.state='connected';this.lastPing=Date.now();
      return true;
    }catch{
      // Driver errors can include hostnames and credentials; never log them.
      this.internalModels=null;this.state='unavailable';
      await this.conn?.close().catch(silent);
      this.conn=null;
      return false;
    }
  }
  async health():Promise<DatabaseStatus>{
    if(!this.config.MONGODB_URI||this.closing)return 'not_connected';
    if(this.starting)return 'connecting';
    if(!this.internalModels||this.conn?.readyState!==1||!this.conn.db)return 'unavailable';
    if(Date.now()-this.lastPing<3000)return this.state;
    if(this.pinging)return this.pinging;
    const db=this.conn.db;
    this.pinging=(async()=>{
      try{await db.command({ping:1},{timeoutMS:2500});this.state='connected';}
      catch{this.state='unavailable';}
      finally{this.lastPing=Date.now();this.pinging=null;}
      return this.state;
    })();
    return this.pinging;
  }
  async close(){
    this.closing=true;
    await this.starting?.catch(silent);
    await this.conn?.close().catch(silent);
    this.conn=null;this.internalModels=null;this.state='not_connected';
  }
}
