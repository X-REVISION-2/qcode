// No storage or account API. The registered Google client is public.
const client = "778463777993-1r029blfasjkl18kn8h93jg6cac3kdhm.apps.googleusercontent.com"
const params = new URLSearchParams(location.hash.slice(1))
history.replaceState(null, "", "/")
const el = (id) => document.getElementById(id)
const valid = (origin) => /^https:\/\/[a-f0-9]{16}\.[a-z0-9-]{1,63}\.opentunnel\.xyz$/.test(origin)

function fail(message) {
  el("status").textContent = ""
  el("error").textContent = message
}

function openComputer() {
  el("open").hidden = false
  el("link").onsubmit = (event) => {
    event.preventDefault()
    const computer = el("address")
      .value.trim()
      .replace(/\/(qcode\/?)?$/, "")
    if (!valid(computer)) return fail("Paste the computer link from Pairing. Keep your private setup link to yourself.")
    location.assign(computer + "/qcode/")
  }
}

async function signIn(computer, state) {
  if (!valid(computer) || !/^[\w-]{43}\.[\w-]{43}$/.test(state)) {
    return fail("Invalid sign-in link. Start again from qcode.")
  }
  el("login").hidden = false
  const hostname = new URL(computer).hostname
  const index = hostname.indexOf(".") + 1
  el("host").append(hostname.slice(0, index), document.createElement("wbr"), hostname.slice(index))
  // Bind the signed assertion to the same destination the user sees.
  const data = new TextEncoder().encode(computer + "\n" + state)
  const hash = await crypto.subtle.digest("SHA-256", data)
  const nonce = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("")
  const script = document.createElement("script")
  script.src = "https://accounts.google.com/gsi/client"
  await new Promise((resolve, reject) => {
    script.onload = resolve
    script.onerror = reject
    document.head.append(script)
  })
  google.accounts.id.initialize({
    client_id: client,
    nonce,
    callback: ({ credential }) => {
      if (!credential) return fail("Google sign-in was cancelled. Try again.")
      el("status").textContent = "Connecting…"
      const form = document.createElement("form")
      form.action = computer + "/qcode/callback"
      form.method = "post"
      for (const [name, value] of Object.entries({ state, credential })) {
        const input = document.createElement("input")
        input.type = "hidden"
        input.name = name
        input.value = value
        form.append(input)
      }
      document.body.append(form)
      form.submit()
    },
  })
  google.accounts.id.renderButton(el("google"), {
    type: "standard",
    theme: "outline",
    shape: "rectangular",
    size: "large",
    width: Math.min(400, el("google").clientWidth),
  })
  el("status").textContent = ""
}

if (window.top !== window || location.origin !== "https://ai.xr2.dev") {
  fail("Open qcode at https://ai.xr2.dev in your browser.")
} else if (params.size) {
  signIn(params.get("computer"), params.get("state")).catch(() =>
    fail("Couldn’t load Google sign-in. Check the connection and start again from qcode."),
  )
} else openComputer()
