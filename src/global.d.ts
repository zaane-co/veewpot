import type * as React from 'react'

declare global {
  interface Window {
    breakpoint: {
      webviewPreload: string
      saveScreenshot: (dataUrl: string, name: string) => Promise<string>
      revealFile: (file: string) => Promise<void>
    }
  }
  interface WebviewTag extends HTMLElement {
    src: string
    loadURL(url: string): Promise<void>
    getURL(): string
    reload(): void
    goBack(): void
    goForward(): void
    canGoBack(): boolean
    canGoForward(): boolean
    send(channel: string, ...args: unknown[]): void
    openDevTools(): void
    isDevToolsOpened(): boolean
    closeDevTools(): void
    capturePage(): Promise<{ toDataURL(): string }>
    setUserAgent(ua: string): void
  }
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      webview: React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        src?: string
        preload?: string
        partition?: string
        useragent?: string
        allowpopups?: string
        webpreferences?: string
      }
    }
  }
}
