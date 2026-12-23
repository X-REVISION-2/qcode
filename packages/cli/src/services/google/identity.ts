import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose"

// Only this public Google web client ID is shared with the static page.
export const clientID = "778463777993-1r029blfasjkl18kn8h93jg6cac3kdhm.apps.googleusercontent.com"
export const signIn = "https://ai.xr2.dev"
const keys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"))

export async function identify(credential: string, nonce: string, key: JWTVerifyGetKey = keys) {
  const { payload } = await jwtVerify(credential, key, {
    algorithms: ["RS256"],
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    audience: clientID,
    requiredClaims: ["iat", "exp", "sub", "nonce"],
    maxTokenAge: "10m",
    clockTolerance: 30,
  })
  if (
    payload.aud !== clientID ||
    (payload.azp !== undefined && payload.azp !== clientID) ||
    payload.nonce !== nonce ||
    typeof payload.sub !== "string" ||
    !payload.sub ||
    typeof payload.email !== "string" ||
    !payload.email ||
    payload.email_verified !== true
  )
    throw new Error("Google identity unavailable")
  return { sub: payload.sub, email: payload.email }
}
