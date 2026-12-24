import { defineConfig } from 'tsup';

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/adapters/express.ts',
    'src/adapters/fastify.ts',
    'src/adapters/koa.ts',
    'src/adapters/generic.ts',
    'src/adapters/hono.ts',
    'src/adapters/nextjs.ts',
    'src/adapters/nestjs.ts',
    'src/adapters/h3.ts',
    'src/adapters/elysia.ts',
  ],
  format: ['cjs', 'esm'],
  target: 'node18',
  platform: 'node',
  treeshake: true,
  tsconfig: 'tsconfig.build.json',
  dts: true,
  splitting: true,
  sourcemap: true,
  clean: true,
  external: [
    'express', 'fastify', 'koa',
    /^@phantomwall\//,
  ],
});
