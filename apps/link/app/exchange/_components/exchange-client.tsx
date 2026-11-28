'use client'

import dynamic from 'next/dynamic'
import { useSyncExternalStore } from 'react'

const ExchangeWorkspace = dynamic(() => import('./exchange-workspace'), {
  ssr: false,
})

const subscribe = () => () => {}
const getServerSnapshot = () => false

function isPhoneDevice() {
  const { userAgent, userAgentData } = navigator as Navigator & {
    userAgentData?: { mobile?: boolean }
  }
  return (
    userAgentData?.mobile === true ||
    /Android.*Mobile|iPhone|iPod|Windows Phone|Mobile/i.test(userAgent)
  )
}

export function ExchangeClient() {
  const isPhone = useSyncExternalStore(
    subscribe,
    isPhoneDevice,
    getServerSnapshot,
  )

  if (isPhone) {
    return (
      <main className="grid min-h-dvh place-items-center bg-background px-6 py-8 text-center text-foreground">
        <div>
          <h1 className="text-xl font-semibold text-balance">手机端暂不支持</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            请使用 PC 或 iPad 等平板设备访问。
          </p>
        </div>
      </main>
    )
  }

  return <ExchangeWorkspace />
}
