import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/lite.ts'],
  format: ['iife', 'esm'],
  globalName: 'Phantomwall',
  target: 'es2020',
  platform: 'browser',
  minify: true,
  treeshake: true,
  splitting: false,
  sourcemap: true,
  tsconfig: 'tsconfig.build.json',
  dts: true,
  clean: true,
  noExternal: [/.*/],
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  esbuildOptions(options) {
    options.mangleProps = /^_/;
    options.legalComments = 'none';
  },
});
