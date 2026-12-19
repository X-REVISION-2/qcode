import { app } from "electron"
import { resolveIdentity, type Channel } from "./identity"

const raw = import.meta.env.OPENCODE_CHANNEL

export const CHANNEL: Channel = raw === "local" || raw === "dev" || raw === "beta" || raw === "prod" ? raw : "dev"

export const VERSION = app.isPackaged ? app.getVersion() : (process.env.OPENCODE_VERSION ?? app.getVersion())

export const QCODE_RELEASE = import.meta.env.QCODE_DESKTOP_RELEASE === true
export const QCODE_DESKTOP = QCODE_RELEASE || (!app.isPackaged && process.env.QCODE_DESKTOP_DEV === "1")

const identity = resolveIdentity(CHANNEL, app.isPackaged, QCODE_DESKTOP, QCODE_RELEASE)

export const APP_NAME = identity.appName

export const APP_ID = identity.appID

export const APP_USER_MODEL_ID = identity.appUserModelID
