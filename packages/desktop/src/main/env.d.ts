interface ImportMetaEnv {
  readonly QCODE_DESKTOP_RELEASE?: boolean
  readonly OPENCODE_CHANNEL: string
  readonly OPENCODE_VERSION?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
