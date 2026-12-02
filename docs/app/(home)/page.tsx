import type { Metadata } from 'next';
import { SiteHeader } from '@/components/site-header';
import SkyGradient from '@/components/home/sky-gradient';

export const metadata: Metadata = {
  title: 'Turbo',
  description: 'Turbo 文档与博客入口。',
};

export default function HomePage() {
  return (
    <div className="home-entry">
      <SiteHeader />
      <main>
        <SkyGradient style={{ position: 'fixed', inset: 0, width: '100vw', height: '100dvh', aspectRatio: 'auto' }} />
        <h1 className="home-entry-title" aria-label="Turbo">
          <span className="home-title-art" aria-hidden="true">
            <span className="home-title-orbit" />
            <span className="home-title-star star-one">✦</span>
            <span className="home-title-star star-two">✦</span>
          </span>
        </h1>
      </main>
    </div>
  );
}
