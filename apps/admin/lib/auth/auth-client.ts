import {
  adminClient,
  anonymousClient,
  emailOTPClient,
} from 'better-auth/client/plugins'
import { createAuthClient } from 'better-auth/react'
import { captchaRequiredFetchOptions } from '@repo/ui/auth/lib/turnstile-plugin'
// 同源请求跟随当前地址，支持 localhost:3000 和 admin.localhost。
export const authClient = createAuthClient({
  plugins: [adminClient(), anonymousClient(), emailOTPClient()],
  fetchOptions: captchaRequiredFetchOptions,
})
