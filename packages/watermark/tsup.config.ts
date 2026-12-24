import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['cjs', 'esm'],
  target: 'node18',
  platform: 'node',
  treeshake: true,
  splitting: false,
  sourcemap: true,
  tsconfig: 'tsconfig.build.json',
  dts: true,
  clean: true,
});
