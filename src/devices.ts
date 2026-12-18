export type DeviceKind = 'phone' | 'tablet' | 'laptop' | 'desktop'

export interface Device {
  id: string
  name: string
  width: number
  height: number
  kind: DeviceKind
  userAgent?: string
  custom?: boolean
  frame?: 'island' | 'classic' | 'punch' | 'tablet'
}

const IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const IPAD_UA =
  'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'

export const PRESETS: Device[] = [
  { id: 'iphone-se', name: 'iPhone SE', width: 375, height: 667, kind: 'phone', userAgent: IOS_UA, frame: 'classic' },
  { id: 'iphone-16', name: 'iPhone 16', width: 393, height: 852, kind: 'phone', userAgent: IOS_UA, frame: 'island' },
  { id: 'iphone-16-pro-max', name: 'iPhone 16 Pro Max', width: 440, height: 956, kind: 'phone', userAgent: IOS_UA, frame: 'island' },
  { id: 'pixel-9', name: 'Pixel 9', width: 412, height: 915, kind: 'phone', userAgent: ANDROID_UA, frame: 'punch' },
  { id: 'galaxy-s24', name: 'Galaxy S24', width: 360, height: 780, kind: 'phone', userAgent: ANDROID_UA, frame: 'punch' },
  { id: 'ipad-mini', name: 'iPad Mini', width: 744, height: 1133, kind: 'tablet', userAgent: IPAD_UA, frame: 'tablet' },
  { id: 'ipad-air', name: 'iPad Air', width: 820, height: 1180, kind: 'tablet', userAgent: IPAD_UA, frame: 'tablet' },
  { id: 'ipad-pro-13', name: 'iPad Pro 13"', width: 1032, height: 1376, kind: 'tablet', userAgent: IPAD_UA, frame: 'tablet' },
  { id: 'macbook-air', name: 'MacBook Air', width: 1280, height: 832, kind: 'laptop' },
  { id: 'laptop-1366', name: 'Laptop', width: 1366, height: 768, kind: 'laptop' },
  { id: 'desktop-1440', name: 'Desktop 1440', width: 1440, height: 900, kind: 'desktop' },
  { id: 'desktop-1080', name: 'Desktop 1080p', width: 1920, height: 1080, kind: 'desktop' },
]

export const DEFAULT_ENABLED = ['iphone-16', 'pixel-9', 'ipad-air', 'macbook-air', 'desktop-1080']
