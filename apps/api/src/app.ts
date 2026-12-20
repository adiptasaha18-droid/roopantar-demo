import express, {type ErrorRequestHandler, type Request, type Response as ExpressResponse} from 'express';
import helmet from 'helmet';
import cors from 'cors';
import {rateLimit} from 'express-rate-limit';
import {apiError, routeApi} from './core.js';
import type {DatabaseStatus} from '../../../packages/contracts/src/api.js';
import type {ApiConfig} from './config.js';

async function writeResponse(res: ExpressResponse, response: Response) {
  res.status(response.status);
  response.headers.forEach((value, key) => res.setHeader(key, value));
  if (response.body === null) { res.end(); return; }
  res.send(await response.text());
}
function requestId(res: ExpressResponse): string {
  return res.locals.requestId as string;
}

/** Feature 1: Express API shell and public-to-app health route. */
export function createApp(config: ApiConfig, options: {rateLimitRequests?: number; databaseHealth?:()=>Promise<DatabaseStatus>} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);

  app.use(helmet({crossOriginResourcePolicy: {policy:'same-site'}}));
  app.use((_req, res, next)=>{
    res.locals.requestId = crypto.randomUUID();
    res.setHeader('X-Request-ID', requestId(res));
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // No wildcard CORS. Unknown browser origins get a structured error.
  app.use((req, res, next)=>{
    const origin = req.get('origin');
    if (origin && origin !== config.WEB_ORIGIN) {
      void writeResponse(res, apiError(403,'ORIGIN_NOT_ALLOWED','This origin is not allowed.',requestId(res)));
      return;
    }
    next();
  });
  app.use(cors({origin:config.WEB_ORIGIN, methods:['GET','HEAD','OPTIONS'], allowedHeaders:['Content-Type'], exposedHeaders:['X-Request-ID'], credentials:false, optionsSuccessStatus:204}));

  // Host readiness checks are independent of the public API's rate limit.
  app.all('/api/ready',async(req,res)=>{
    if(!['GET','HEAD'].includes(req.method)){
      await writeResponse(res,apiError(405,'METHOD_NOT_ALLOWED','Use GET or HEAD for this endpoint.',requestId(res),{allow:'GET, HEAD'}));
      return;
    }
    const database=options.databaseHealth?await options.databaseHealth().catch(()=> 'unavailable' as const):'not_connected';
    const ready=database==='connected';
    res.status(ready?200:503).json({status:ready?'ready':'not_ready',database});
  });

  app.use(rateLimit({
    windowMs:60_000,
    limit: options.rateLimitRequests ?? 120,
    standardHeaders:'draft-8',
    legacyHeaders:false,
    handler:(_req, res) => {void writeResponse(res,apiError(429,'RATE_LIMITED','Too many requests. Try again later.',requestId(res)));},
  }));
  // No business endpoints or user inputs at this stage. Keep the body guard
  // ready for future JSON endpoints without accepting unlimited input.
  app.use(express.json({limit:'64kb', strict:true}));
  app.use(async (req:Request,res:ExpressResponse) => {
    const parsed = new URL(req.originalUrl, 'http://roopantar.internal');
    const databaseStatus=parsed.pathname==='/api/health'&&['GET','HEAD'].includes(req.method)&&options.databaseHealth
      ? await options.databaseHealth().catch(()=> 'unavailable' as const)
      : 'not_connected';
    await writeResponse(res,routeApi(req.method,parsed.pathname,'node-express',requestId(res),databaseStatus));
  });

  const errors:ErrorRequestHandler = (error, _req, res, _next) => {
    if (res.headersSent) { res.end(); return; }
    const id = requestId(res) ?? crypto.randomUUID();
    if (error?.type === 'entity.too.large') {
      void writeResponse(res,apiError(413,'PAYLOAD_TOO_LARGE','JSON body exceeds the request size limit.',id));
    } else if (error?.type === 'entity.parse.failed') {
      void writeResponse(res,apiError(400,'INVALID_REQUEST','JSON body could not be parsed.',id));
    } else {
      // Only request ID; do not log payloads, environment values, or traces.
      console.error(JSON.stringify({level:'error',code:'INTERNAL_ERROR',requestId:id}));
      void writeResponse(res,apiError(500,'INTERNAL_ERROR','An unexpected server error occurred.',id));
    }
  };
  app.use(errors);
  return app;
}
