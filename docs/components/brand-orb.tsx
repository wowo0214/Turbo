'use client';

import { usePathname } from 'next/navigation';
import { useId } from 'react';

type AppKey = 'docs' | 'admin' | 'agent' | 'link';

interface AppTheme {
  mid: string;
  deep: string;
  accent: string;
}

const APP_THEMES: Record<AppKey, AppTheme> = {
  docs: { mid: '#3b82f6', deep: '#1d4ed8', accent: '#2563eb' },
  admin: { mid: '#f59e0b', deep: '#b45309', accent: '#d97706' },
  agent: { mid: '#8b5cf6', deep: '#6d28d9', accent: '#7c3aed' },
  link: { mid: '#10b981', deep: '#047857', accent: '#059669' },
};

function getAppKey(pathname: string): AppKey {
  if (pathname.startsWith('/docs/admin')) return 'admin';
  if (pathname.startsWith('/docs/agent')) return 'agent';
  if (pathname.startsWith('/docs/link')) return 'link';
  return 'docs';
}

function getAppTheme(pathname: string): AppTheme {
  return APP_THEMES[getAppKey(pathname)];
}

function BrandOrb({ app = 'docs', size = 24 }: { app?: AppKey; size?: number }) {
  const gradientId = useId();
  const color = APP_THEMES[app];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className="shrink-0"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="15%" y1="15%" x2="88%" y2="88%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="55%" stopColor={color.mid} />
          <stop offset="100%" stopColor={color.deep} />
        </linearGradient>
      </defs>
      <circle
        cx="12"
        cy="12"
        r="10"
        fill={`url(#${gradientId})`}
        stroke="rgba(15, 23, 42, 0.12)"
        strokeWidth="1"
      />
    </svg>
  );
}

function DynamicBrandOrb({ size = 22 }: { size?: number }) {
  const pathname = usePathname() ?? '/docs';
  return <BrandOrb app={getAppKey(pathname)} size={size} />;
}

export { BrandOrb, DynamicBrandOrb, getAppKey, getAppTheme };
export type { AppKey, AppTheme };
