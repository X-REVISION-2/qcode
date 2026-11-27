import { expect, test } from "bun:test"
import { isCollidingDevShortcut, resolveIdentity } from "./identity"

test.each([
  {
    channel: "dev",
    packaged: false,
    qcodeDev: true,
    appName: "qcode Desktop",
    appID: "local.qcode.desktop",
    appUserModelID: "local.qcode.desktop",
  },
  {
    channel: "dev",
    packaged: true,
    qcodeDev: true,
    appName: "OpenCode Dev",
    appID: "ai.opencode.desktop.dev",
    appUserModelID: "ai.opencode.desktop.dev",
  },
  {
    channel: "dev",
    packaged: true,
    qcodeDev: false,
    appName: "OpenCode Dev",
    appID: "ai.opencode.desktop.dev",
    appUserModelID: "ai.opencode.desktop.dev",
  },
  {
    channel: "beta",
    packaged: true,
    qcodeDev: false,
    appName: "OpenCode Beta",
    appID: "ai.opencode.desktop.beta",
    appUserModelID: "ai.opencode.desktop.beta",
  },
  {
    channel: "prod",
    packaged: true,
    qcodeDev: false,
    appName: "OpenCode",
    appID: "ai.opencode.desktop",
    appUserModelID: "ai.opencode.desktop",
  },
  {
    channel: "local",
    packaged: false,
    qcodeDev: false,
    appName: "OpenCode Dev",
    appID: "ai.opencode.desktop.dev",
    appUserModelID: "ai.opencode.desktop.local",
  },
  {
    channel: "dev",
    packaged: false,
    qcodeDev: false,
    appName: "OpenCode Dev",
    appID: "ai.opencode.desktop.dev",
    appUserModelID: "ai.opencode.desktop.local",
  },
] as const)(
  "identity for $channel (packaged=$packaged, qcodeDev=$qcodeDev) isolates unpackaged AUMID from installed channels",
  ({ channel, packaged, qcodeDev, appName, appID, appUserModelID }) => {
    expect(resolveIdentity(channel, packaged, qcodeDev)).toEqual({ appName, appID, appUserModelID })
  },
)

const installedExe = "C:\\Users\\user\\AppData\\Local\\Programs\\ai.opencode.desktop.dev\\OpenCode Dev.exe"

const devElectron = "D:\\repo\\node_modules\\electron\\dist\\electron.exe"

test.each([
  {
    name: "unpackaged Electron.lnk claiming the installed dev AUMID",
    shortcut: { appUserModelId: "ai.opencode.desktop.dev", target: devElectron },
    expected: true,
  },
  {
    name: "case-insensitive AUMID match",
    shortcut: { appUserModelId: "AI.OpenCode.Desktop.Dev", target: devElectron },
    expected: true,
  },
  {
    name: "unpackaged Electron.lnk with the isolated local AUMID",
    shortcut: { appUserModelId: "ai.opencode.desktop.local", target: devElectron },
    expected: false,
  },
  {
    name: "unrelated app shortcut",
    shortcut: { appUserModelId: "com.example.other", target: devElectron },
    expected: false,
  },
  {
    name: "shortcut without an AUMID",
    shortcut: { target: devElectron },
    expected: false,
  },
  {
    name: "shortcut targeting the installed executable itself",
    shortcut: { appUserModelId: "ai.opencode.desktop.dev", target: installedExe.toLowerCase() },
    expected: false,
  },
])("isCollidingDevShortcut returns $expected for $name", ({ shortcut, expected }) => {
  expect(isCollidingDevShortcut(shortcut, "ai.opencode.desktop.dev", installedExe)).toBe(expected)
})
