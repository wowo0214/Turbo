import type { BaseLayoutProps } from 'fumadocs-ui/layouts/shared';
import { DynamicBrandOrb } from '@/components/brand-orb';
import { appName, gitConfig } from './shared';

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="inline-flex items-center gap-2.5">
          <DynamicBrandOrb size={22} />
          {appName}
        </span>
      ),
    },
    githubUrl: `https://github.com/${gitConfig.user}/${gitConfig.repo}`,
  };
}
