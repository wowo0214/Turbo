import type { NextConfig } from 'next'

const config: NextConfig = {
  reactStrictMode: false,
  reactCompiler: true,
  experimental: { turbopackFileSystemCacheForDev: false },
  turbopack: {
    rules: {
      '*.css': { loaders: ['@tailwindcss/turbopack'], as: '*.css' },
    },
  },
}

export default config
