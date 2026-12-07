import { existsSync } from 'node:fs';
import { createMDX } from 'fumadocs-mdx/next';

const rootEnv = new URL('../.env.local', import.meta.url);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  experimental: {
    // Avoid the Turbopack dev-cache reload loop (Next.js #100267).
    turbopackFileSystemCacheForDev: false,
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default withMDX(config);
