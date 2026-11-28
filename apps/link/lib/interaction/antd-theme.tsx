import { ConfigProvider, theme } from 'antd'
import type { ThemeConfig } from 'antd'
import type { ReactNode } from 'react'

const lightTheme: ThemeConfig = {
  algorithm: theme.defaultAlgorithm,
  token: { fontFamily: 'inherit', colorPrimary: '#1264e3' },
}
function LinkThemeProvider({ children }: { children: ReactNode }) {
  return <ConfigProvider theme={lightTheme}>{children}</ConfigProvider>
}

ConfigProvider.config({
  holderRender: (children) => <LinkThemeProvider>{children}</LinkThemeProvider>,
})

export { LinkThemeProvider }
