import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import './base.css'
import './globals.css'

export const metadata: Metadata = {
  title: 'AntV Link',
  description: 'Link 模型目录与图编辑器',
  icons: { icon: '/favicon.svg' },
}

export const viewport: Viewport = { colorScheme: 'only light' }

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "window.addEventListener('message',function(e){if(e.source===window.parent&&e.data&&e.data.type==='NCSLAB_CONTEXT_INIT'){window.__NCSLAB_PENDING_CONTEXT__={origin:e.origin,payload:e.data.payload};}});",
          }}
        />
      </head>
      <body>
        <div id="root">{children}</div>
      </body>
    </html>
  )
}
