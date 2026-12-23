import type * as React from 'react'

export type NativeResult<T> = { ok: true; value: T } | { ok: false; error: string }
export interface NativeDevice { id: string; platform: 'ios' | 'android'; name: string; os: string; running: boolean; kind: 'phone' | 'tablet' }
export interface NativeApp { file: string; platform: 'ios' | 'android'; id: string | null; name: string }
export type NativeInput =
  | { kind: 'tap'; x: number; y: number }
  | { kind: 'swipe'; x: number; y: number; x2: number; y2: number; ms?: number }
  | { kind: 'text'; text: string }
  | { kind: 'key'; key: 'enter' | 'backspace' }
  | { kind: 'button'; button: 'home' | 'back' | 'apps' }

declare global {
  interface Window {
    breakpoint: {
      webviewPreload: string
      saveScreenshot: (dataUrl: string, name: string) => Promise<string>
      captureAll: (list: { wcId: number; name: string }[]) => Promise<{ dir: string; count: number }>
      revealFile: (file: string) => Promise<void>
      startDrag: (file: string) => void
      listServers: () => Promise<{ port: number; url: string; name: string; title: string }[]>
      openSource: (pageUrl: string, hints: unknown[]) => Promise<{ ok: boolean; rel?: string; line?: number; reason?: string }>
      pathForFile: (file: File) => string
      servePath: (p: string) => Promise<string>
      pickFolder: () => Promise<string | null>
      phoneStart: (url: string) => Promise<{ url: string; qr: string }>
      phoneStop: () => Promise<void>
      hubSend: (msg: { channel: string; data: unknown }) => void
      onHub: (cb: (msg: { from?: string; channel: string; data: any }) => void) => () => void
      onOpen: (cb: (msg: { url?: string; devices?: string[] }) => void) => () => void
      pending: () => Promise<{ url?: string; devices?: string[] }[]>
      popout: (info: { id: string; name: string; url: string; width: number; height: number }) => void
      setRecents: (list: string[]) => void
      shotsDir: () => Promise<string>
      chooseShotsDir: () => Promise<string>
      listShots: () => Promise<{ file: string; mtime: number; thumb: string; name: string; group: string }[]>
      openShot: (file: string) => Promise<string>
      copyShot: (file: string) => Promise<string>
      trashShot: (file: string) => Promise<void>
      setColorScheme: (wcId: number, scheme: 'light' | 'dark' | null) => Promise<boolean>
      setAppTheme: (theme: 'system' | 'light' | 'dark') => void
      setNetwork: (wcId: number, preset: string) => Promise<boolean>
      setTouch: (wcId: number, on: boolean) => Promise<boolean>
      setSafeArea: (wcId: number, insets: { top: number; bottom: number } | null) => Promise<boolean>
      platform: string
      loginWindow: (url: string) => Promise<boolean>
      loginBrowsers: () => Promise<{ id: string; name: string }[]>
      loginOpen: (id: string, url: string) => Promise<void>
      loginImport: (id: string, url: string) => Promise<number>
      native: {
        list: () => Promise<NativeResult<{ devices: NativeDevice[]; notes: string[]; tools: { xcode: boolean; idb: boolean; adb: boolean; emulator: boolean } }>>
        boot: (id: string) => Promise<NativeResult<boolean>>
        shutdown: (id: string) => Promise<NativeResult<boolean>>
        inspect: (file: string) => Promise<NativeResult<NativeApp>>
        install: (id: string, app: NativeApp) => Promise<NativeResult<{ ok?: boolean; skipped?: boolean; launched?: boolean }>>
        input: (id: string, ev: NativeInput) => Promise<NativeResult<boolean>>
        appearance: (id: string, scheme: 'light' | 'dark') => Promise<NativeResult<boolean>>
        rotate: (id: string) => Promise<NativeResult<boolean>>
        screen: (id: string, size: { w: number; h: number; dpi?: number } | null) => Promise<NativeResult<boolean>>
        openUrl: (id: string, url: string) => Promise<NativeResult<boolean>>
        openSimulator: (id: string) => Promise<NativeResult<boolean>>
        capture: (id: string) => Promise<NativeResult<string>>
        stream: (id: string, on: boolean) => void
        onFrame: (cb: (msg: { id: string; frame?: Uint8Array; mime?: string; error?: string }) => void) => () => void
        pickApp: () => Promise<string | null>
      }
    }
  }
  interface WebviewTag extends HTMLElement {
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
    getWebContentsId(): number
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
      }
    }
  }
}
