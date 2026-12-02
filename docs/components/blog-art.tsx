import { Blocks, Database, FlaskConical, Workflow } from 'lucide-react';
import Image from 'next/image';
import type { BlogPost } from '@/lib/blog';

export function BlogArt({ slug, accent, cover, loading = 'lazy' }: { slug: string; accent: string; cover?: BlogPost['cover']; loading?: 'eager' | 'lazy' }) {
  if (cover) return (
    <div className="blog-art" aria-hidden="true">
      <Image src={cover} alt="" fill loading={loading} sizes="(max-width: 768px) 100vw, 800px" style={{ objectFit: 'cover' }} />
    </div>
  );
  const Icon = slug.includes('prisma') ? Database : slug.includes('workflow') ? Workflow : FlaskConical;
  return (
    <div className={`blog-art ${accent}`} aria-hidden="true">
      <div className="blog-art-grid" />
      <div className="blog-art-orbit" />
      <div className="blog-art-center"><Icon /></div>
      <div className="blog-art-node node-left"><Blocks /><span>Build</span></div>
      <div className="blog-art-node node-right"><Workflow /><span>Connect</span></div>
      <div className="blog-art-node node-bottom"><Database /><span>Explore</span></div>
      <span className="blog-art-brand">Turbo</span>
    </div>
  );
}
