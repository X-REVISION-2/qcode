import type { ElectronNative } from "../preload/types"

declare global {
  interface ImportMetaEnv {
    readonly VITE_QCODE_DESKTOP: boolean
    readonly OPENCODE_TEST_ONBOARDING: boolean
  }

  interface Window {
    electron: ElectronNative
  }
}
