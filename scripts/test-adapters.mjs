/**
 * Real framework adapter verification script run in CI across multiple versions
 * of Express, Fastify, and Koa (keeps packages/server free of hard framework deps).
 */
import http from 'http';

async function testExpress() {
  const { default: express } = await import('express');
  const { expressPhantomwall } = await import('../packages/server/dist/adapters/express.mjs');
  const app = express();
  app.use(expressPhantomwall({ config: { logging: { level: 'silent' } } }));
  app.get('/', (_req, res) => res.send('express-ok'));
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const port = srv.address().port;
  const bot = await fetch(`http://127.0.0.1:${port}/`, { headers: { 'user-agent': 'GPTBot/1.0' } });
  const ok = await fetch(`http://127.0.0.1:${port}/`, { headers: { 'user-agent': 'Mozilla/5.0 Chrome/126.0', 'sec-fetch-mode': 'navigate', 'accept-language': 'en', 'accept-encoding': 'gzip' } });
  await new Promise((r) => srv.close(r));
  if (bot.status !== 403 || ok.status !== 200) throw new Error(`express failed: bot=${bot.status} ok=${ok.status}`);
  console.log('PASS | express adapter');
}

async function testFastify() {
  const { default: Fastify } = await import('fastify');
  const { fastifyPhantomwall } = await import('../packages/server/dist/adapters/fastify.mjs');
  const app = Fastify();
  app.addHook('onRequest', fastifyPhantomwall({ config: { logging: { level: 'silent' } } }));
  app.get('/', async () => 'fastify-ok');
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = app.server.address().port;
  const bot = await fetch(`http://127.0.0.1:${port}/`, { headers: { 'user-agent': 'GPTBot/1.0' } });
  const ok = await fetch(`http://127.0.0.1:${port}/`, { headers: { 'user-agent': 'Mozilla/5.0 Chrome/126.0', 'sec-fetch-mode': 'navigate', 'accept-language': 'en', 'accept-encoding': 'gzip' } });
  await app.close();
  if (bot.status !== 403 || ok.status !== 200) throw new Error(`fastify failed: bot=${bot.status} ok=${ok.status}`);
  console.log('PASS | fastify adapter');
}

async function testKoa() {
  const { default: Koa } = await import('koa');
  const { koaPhantomwall } = await import('../packages/server/dist/adapters/koa.mjs');
  const app = new Koa();
  app.use(koaPhantomwall({ config: { logging: { level: 'silent' } } }));
  app.use(async (ctx) => { ctx.body = 'koa-ok'; });
  const srv = await new Promise((r) => { const s = http.createServer(app.callback()).listen(0, '127.0.0.1', () => r(s)); });
  const port = srv.address().port;
  const bot = await fetch(`http://127.0.0.1:${port}/`, { headers: { 'user-agent': 'GPTBot/1.0' } });
  const ok = await fetch(`http://127.0.0.1:${port}/`, { headers: { 'user-agent': 'Mozilla/5.0 Chrome/126.0', 'sec-fetch-mode': 'navigate', 'accept-language': 'en', 'accept-encoding': 'gzip' } });
  await new Promise((r) => srv.close(r));
  if (bot.status !== 403 || ok.status !== 200) throw new Error(`koa failed: bot=${bot.status} ok=${ok.status}`);
  console.log('PASS | koa adapter');
}

const target = process.argv[2] || 'all';
if (target === 'express') await testExpress();
else if (target === 'fastify') await testFastify();
else if (target === 'koa') await testKoa();
else {
  await testExpress();
  await testFastify();
  await testKoa();
}
