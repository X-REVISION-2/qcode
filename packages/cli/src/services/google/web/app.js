let formKey, lastRead
const $ = (selector) => document.querySelector(selector)
const ui = Object.fromEntries([...document.querySelectorAll("[id]")].map((el) => [el.id, el]))
const element = (tag, text, cls) => {
  const el = document.createElement(tag)
  if (text !== undefined) el.textContent = text
  if (cls) el.className = cls
  return el
}
const state = { machines: [], live: [] }
let selected = "",
  chat = "",
  version = 0,
  last = "",
  running = false,
  sending = false
let refreshing = false,
  polling = false,
  loaded = false,
  previousList = ""
const machine = () => state.machines.find((item) => item.id === selected)
const path = () => "/session/" + encodeURIComponent(chat)
function report(error) {
  $("#error span").textContent = error.message || "Please try again."
  ui.error.hidden = false
}
$("#error button").onclick = () => (ui.error.hidden = true)
async function api(name, body = {}) {
  const response = await fetch("/qcode/web/" + name, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
    redirect: "error",
  })
  if (response.status === 401) {
    if (loaded) location.replace("/qcode/")
    else ui.welcome.hidden = false
    return
  }
  if (!response.ok)
    throw Error(
      name === "setup"
        ? "Setup expired. Start setup again in Pairing."
        : "Account request failed. Refresh and try again.",
    )
  return response.json()
}
async function remote(route, body, host = machine(), full = false) {
  if (!host?.online) throw Error("Computer offline. Choose an online computer.")
  const response = await fetch(host.url + "/api" + route, {
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(18000),
    headers: {
      Authorization: "Basic " + btoa("opencode:" + host.password),
      ...(body && { "Content-Type": "application/json" }),
    },
    method: body ? "POST" : "GET",
    body: body && JSON.stringify(body),
  }).catch(() => {
    throw Error("Can’t reach this computer. Check its connection and refresh.")
  })
  if (response.status === 204) return
  const result = await response.json().catch(() => null)
  if (!response.ok || !result) throw Error(result?.message || "Computer unavailable. Check remote access and refresh.")
  return full ? result : result.data
}
async function pages(host, route, order = "asc") {
  const rows = []
  let cursor
  do {
    const query = cursor ? "cursor=" + encodeURIComponent(cursor) : "order=" + order
    const page = await remote(route + "?limit=100&" + query, undefined, host, true)
    rows.push(...page.data)
    cursor = page.data.length ? page.cursor?.next : undefined
  } while (cursor)
  return rows
}
const listing = new Map()
function sessions(host) {
  if (!listing.has(host))
    listing.set(
      host,
      pages(host, "/session", "desc").finally(() => listing.delete(host)),
    )
  return listing.get(host)
}
matchMedia("(max-width:760px)").addEventListener("change", () => drawer(false))
function drawer(open) {
  ui.workspace.classList.toggle("open", open)
  $("main").inert = open
  if (open) ui.dismiss.focus()
}
ui.drawer.onclick = () => drawer(true)
ui.dismiss.onclick = ui.shade.onclick = () => drawer(false)
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("dialog").open) drawer(false)
})
function intro(title, detail) {
  ui.intro.hidden = false
  $("#intro h1").textContent = title
  $("#intro p").textContent = detail
}
function options() {
  const hosts = new Map(state.machines.map((host) => [host.id, host]))
  const list = [...hosts.values()].map(
    (host) => new Option(host.name + (host.online || selected === host.id ? "" : " (offline)"), host.id),
  )
  if (!list.length) list.push(new Option("No shared computers", ""))
  ui.machine.replaceChildren(...list)
  ui.machine.value = selected
  ui.machine.disabled = !selected || sending
  ui.status.textContent = machine()?.online ? "Online" : selected ? "Offline" : ""
  ui.status.classList.toggle("online", !!machine()?.online)
}
function recent() {
  const rows = new Map()
  for (const row of state.live) rows.set(row.machine + row.id, row)
  const search = ui.searchBox.value.toLowerCase().trim()
  const items = [...rows.values()]
    .filter((row) => (row.title + " " + row.name).toLowerCase().includes(search))
    .sort((a, b) => b.updated - a.updated)
  const hash = JSON.stringify([selected, chat, search, items])
  if (hash === previousList) return
  previousList = hash
  const buttons = items.map((row) => {
    const button = element("button")
    const date = new Date(row.updated).toLocaleDateString(undefined, { month: "short", day: "numeric" })
    button.append(element("strong", row.title), element("small", row.name + " · " + date))
    button.setAttribute("aria-current", String(row.machine === selected && row.id === chat))
    button.onclick = () => choose(row.machine, row.id, row.title)
    return button
  })
  $("nav").replaceChildren(
    ...(buttons.length ? buttons : [element("p", search ? "No matches." : "No recent chats yet.")]),
  )
}
ui.searchBox.oninput = recent
async function list(v) {
  const host = machine()
  if (!host?.online) return
  const rows = await sessions(host)
  if (v !== version) return
  state.live = rows.map((row) => ({
    id: row.id,
    title: row.title || "Untitled chat",
    name: host.name,
    machine: host.id,
    updated: row.time.updated,
  }))
  const directories = new Set(rows.map((row) => row.location?.directory).filter(Boolean))
  ui.directories.replaceChildren(...[...directories].map((name) => new Option(name, name)))
  recent()
}
async function loadModels(v) {
  const folder = ui.directory.value.trim()
  const query = folder ? "?location[directory]=" + encodeURIComponent(folder) : ""
  const [rows, agents] = await Promise.all([
    remote("/model" + query).catch(() => []),
    remote("/agent" + query).catch(() => []),
  ])
  if (v !== version || folder !== ui.directory.value.trim()) return
  ui.agent.replaceChildren(
    new Option("Agent", ""),
    ...agents.filter((item) => !item.hidden && item.mode !== "subagent").map((item) => new Option(item.name, item.id)),
  )
  selectAgent()
  ui.models.replaceChildren(
    new Option("Model", ""),
    ...rows.map(
      (row) =>
        new Option(row.name + " · " + row.providerID, JSON.stringify({ providerID: row.providerID, id: row.id })),
    ),
  )
  modelSelection()
}
function selectAgent() {
  if (!state.agent) return
  if (![...ui.agent.options].some((row) => row.value === state.agent))
    ui.agent.add(new Option(state.agent, state.agent))
  ui.agent.value = state.agent
}
ui.agent.onchange = async () => {
  const agent = ui.agent.value
  if (!chat) {
    state.agent = agent
    return
  }
  if (!agent) {
    selectAgent()
    return
  }
  const v = version
  ui.agent.disabled = true
  try {
    await remote(path() + "/agent", { agent })
    if (v === version) state.agent = agent
  } catch (error) {
    if (v === version) {
      selectAgent()
      report(error)
    }
  } finally {
    ui.agent.disabled = false
  }
}
function modelSelection() {
  if (!state.model) return
  const { providerID, id } = state.model
  const key = JSON.stringify({ providerID, id })
  if (![...ui.models.options].some((row) => row.value === key)) ui.models.add(new Option(id + " · " + providerID, key))
  ui.models.value = key
}
ui.directory.onchange = () => loadModels(version)
ui.models.onchange = async () => {
  const next = ui.models.value ? JSON.parse(ui.models.value) : undefined
  if (!chat) {
    state.model = next
    return
  }
  if (!next) {
    modelSelection()
    return
  }
  const v = version
  ui.models.disabled = true
  try {
    await remote(path() + "/model", { model: next })
    if (v === version) state.model = next
  } catch (error) {
    if (v === version) {
      modelSelection()
      report(error)
    }
  } finally {
    ui.models.disabled = false
  }
}
function render(messages) {
  const hash = JSON.stringify(messages)
  if (hash === last) return
  const follow = !last || ui.scroll.scrollHeight - ui.scroll.scrollTop - ui.scroll.clientHeight < 130
  last = hash
  const blocks = []
  for (const message of messages) {
    if (message.detail) {
      const disclosure = element("details", undefined, "details")
      disclosure.append(element("summary", message.text), element("pre", message.detail))
      blocks.push(disclosure)
      continue
    }
    const section = element("section", undefined, message.role)
    if (message.role === "assistant") {
      for (const [i, part] of message.text.split("```").entries()) {
        if (i % 2) section.append(element("pre", part.replace(/^[\w.+-]*\n/, "")))
        else section.append(document.createTextNode(part))
      }
    } else section.textContent = message.text
    blocks.push(section)
  }
  if (!blocks.length) blocks.push(element("p", "No text messages yet.", "details"))
  $("article").replaceChildren(...blocks)
  ui.intro.hidden = true
  if (follow) ui.scroll.scrollTop = ui.scroll.scrollHeight
}
function controls() {
  ui.send.disabled = sending || !ui.prompt.value.trim()
  ui.send.hidden = running
  ui.interrupt.hidden = !running
  ui.prompt.disabled = sending
  ui.machine.disabled = sending || !selected
}
let permissionKey
function permissions(rows, v) {
  const next = JSON.stringify([v, rows])
  if (next === permissionKey) return
  permissionKey = next
  ui.permissions.replaceChildren()
  for (const request of rows) {
    const box = element("section")
    box.append(
      element("strong", "Allow " + request.action + "?"),
      element("p", [request.message, ...request.resources].filter(Boolean).join("\n")),
    )
    const actions = element("div", undefined, "row")
    for (const [decision, label] of [
      ["reject", "Deny"],
      ["once", "Allow once"],
    ]) {
      const button = element("button", label)
      button.onclick = async () => {
        if (v !== version) return
        for (const item of actions.children) item.disabled = true
        try {
          await remote(path() + "/permission/" + encodeURIComponent(request.id) + "/reply", { decision })
          box.remove()
        } catch (error) {
          report(error)
          for (const item of actions.children) item.disabled = false
        }
      }
      actions.append(button)
    }
    box.append(actions)
    ui.permissions.append(box)
  }
}
let transcript = []
async function liveMessages(host, route, v) {
  const previous = transcript
  const newest = []
  let cursor
  do {
    const page = await remote(
      route + "?limit=100&" + (cursor ? "cursor=" + encodeURIComponent(cursor) : "order=desc"),
      undefined,
      host,
      true,
    )
    if (v !== version) return []
    newest.push(...page.data)
    const oldest = page.data.at(-1)
    const at = oldest ? previous.findIndex((item) => item.id === oldest.id) : -1
    if (at >= 0 && page.data.length === 100) {
      transcript = previous.slice(0, at).concat(newest.reverse())
      return transcript
    }
    cursor = page.data.length === 100 ? page.cursor?.next : undefined
  } while (cursor)
  transcript = newest.reverse()
  return transcript
}
async function read(v) {
  if (!chat || v !== version) return
  try {
    if (!machine()?.online) throw Error("This computer is offline.")
    const [info, forms, requests] = await Promise.all([
      remote(path()),
      remote(path() + "/form").catch(() => []),
      remote(path() + "/permission").catch(() => []),
    ])
    if (v !== version) return
    const stamp = JSON.stringify([chat, info.time.updated, info.time.idle, info.time.busy])
    const active = !!info.time.busy && info.time.busy > (info.time.idle || 0)
    const rows = active || stamp !== lastRead || running ? await liveMessages(machine(), path() + "/message", v) : null
    if (v !== version) return
    lastRead = stamp
    ui.title.textContent = info.title || "Untitled chat"
    const directory = info.location?.directory || ""
    if (directory !== ui.directory.value) {
      ui.directory.value = directory
      ui.directory.title = directory
      loadModels(v)
    }
    state.agent = info.agent
    selectAgent()
    state.model = info.model
    modelSelection()
    const messages = []
    for (const row of rows || []) {
      if (row.type === "user") messages.push({ role: "user", text: row.text || "Attachment" })
      if (row.type !== "assistant") continue
      const text = row.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n\n")
      if (text) messages.push({ role: "assistant", text })
      for (const part of row.content)
        if (part.type === "tool")
          messages.push({
            role: "details",
            text: part.name + " · " + part.state.status,
            detail: JSON.stringify(
              {
                input: part.state.input,
                output: part.state.content?.filter((x) => x.type === "text").map((x) => x.text),
                error: part.state.error,
              },
              null,
              2,
            ),
          })
      if (row.error)
        messages.push({
          role: "details",
          text: row.error.message || "The model returned an error. Check the provider on this computer.",
        })
    }
    if (rows) render(messages)
    questions(forms, v)
    permissions(requests, v)
    running = active
    ui.progress.textContent = running
      ? "Working…"
      : info.outcome === "failed"
        ? "Run failed. Check the model settings on this computer."
        : ""
    ui.compose.hidden = false
    controls()
  } catch (error) {
    if (v !== version) return
    ui.compose.hidden = true
    permissions([], v)
    questions([], v)
    running = false
    ui.progress.textContent = error.message
    if (!last) intro("Can’t open this chat", "Check the computer’s connection and refresh.")
  }
}
function choose(id, session = "", title = "New chat") {
  if (sending) return
  drawer(false)
  const v = ++version
  if (id !== selected) state.live = []
  selected = id
  chat = session
  last = ""
  transcript = []
  running = false
  ui.title.textContent = title
  ui.error.hidden = true
  ui.permissions.replaceChildren()
  $("article").replaceChildren()
  ui.progress.textContent = ""
  ui.directory.value = ui.directory.title = ui.prompt.value = ""
  ui.directory.readOnly = !!chat
  ui.prompt.style.height = ""
  ui.models.replaceChildren(new Option("Model", ""))
  state.model = undefined
  state.agent = undefined
  lastRead = undefined
  ui.agent.replaceChildren(new Option("Agent", ""))
  questions([], v)
  options()
  controls()
  recent()
  ui.compose.hidden = !!session || !machine()?.online
  if (session) {
    intro("Opening chat…", "")
    read(v).catch(report)
  } else if (machine()?.online) {
    intro("What are we building?", "Choose a project folder or use this computer’s default directory.")
    loadModels(v)
  } else if (selected) intro("Computer offline", "Check the connection and refresh.")
  else
    intro(
      "Share a computer",
      "On this computer, open Settings → Pairing and enable Remote access and Google access to this computer.",
    )
  list(v).catch((error) => {
    if (v === version) report(error)
  })
}
ui.machine.onchange = () => choose(ui.machine.value)
ui.new.onclick = () => choose(machine()?.online ? selected : state.machines.find((host) => host.online)?.id || selected)
ui.prompt.oninput = () => {
  ui.prompt.style.height = "auto"
  ui.prompt.style.height = ui.prompt.scrollHeight + "px"
  controls()
}
ui.prompt.onkeydown = (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !matchMedia("(pointer:coarse)").matches) {
    event.preventDefault()
    if (!running) ui.compose.requestSubmit()
  }
}
ui.compose.onsubmit = async (event) => {
  event.preventDefault()
  const text = ui.prompt.value.trim()
  if (!text || running || sending || !machine()?.online) return
  sending = true
  controls()
  ui.progress.textContent = "Sending…"
  try {
    if (!chat) {
      const directory = ui.directory.value.trim()
      const row = await remote("/session", {
        agent: state.agent || undefined,
        location: directory ? { directory } : undefined,
        model: state.model,
      })
      chat = row.id
      ui.directory.readOnly = true
    }
    await remote(path() + "/prompt", { text, id: "msg_" + crypto.randomUUID() })
    lastRead = undefined
    running = true
    ui.prompt.value = ""
    ui.prompt.oninput()
    ui.progress.textContent = "Waiting for qcode…"
    if (!last) render([{ role: "user", text }])
    list(version).catch(report)
    setTimeout(() => read(version).catch(report), 450)
  } catch (error) {
    report(error)
    ui.progress.textContent = ""
  } finally {
    sending = false
    controls()
    ui.prompt.focus()
  }
}
ui.interrupt.onclick = async () => {
  ui.interrupt.disabled = true
  try {
    await remote(path() + "/interrupt", {})
  } catch (error) {
    report(error)
  } finally {
    ui.interrupt.disabled = false
  }
}
async function refresh(force = false) {
  if (refreshing || sending) return
  refreshing = true
  try {
    const result = await api("state")
    if (!result) return
    if (loaded && state.account !== result.account) return location.reload()
    Object.assign(state, result)
    ui.email.textContent = ui.identity.textContent = state.email
    ui.initial.textContent = state.email[0].toUpperCase()
    ui.welcome.hidden = true
    ui.workspace.hidden = false
    if (!loaded) choose(state.machines[0].id)
    else {
      options()
      recent()
      if (force || machine()?.online)
        list(version).catch((error) => {
          if (force) report(error)
        })
      if (force) await read(version)
    }
    loaded = true
  } finally {
    refreshing = false
  }
}
ui.reload.onclick = () => {
  ui.error.hidden = true
  refresh(true).catch(report)
}
ui.settings.onclick = ui.account.onclick = () => {
  drawer(false)
  ui.dialogError.textContent = ""
  $("dialog").showModal()
}
ui.closeDialog.onclick = () => $("dialog").close()
ui.logout.onclick = async () => {
  try {
    await api("logout")
    location.replace("/qcode/")
  } catch (error) {
    ui.dialogError.textContent = error.message
  }
}
async function poll() {
  if (!polling && !document.hidden && loaded && chat && !sending && machine()?.online) {
    polling = true
    try {
      await read(version)
    } catch (error) {
      report(error)
    } finally {
      polling = false
    }
  }
  setTimeout(poll, running ? 1600 : 6000)
}
async function start() {
  const claim = new URLSearchParams(location.hash.slice(1)).get("setup")
  if (claim) {
    window.history.replaceState(null, "", "/qcode/")
    const result = await api("setup", { claim })
    if (result) location.replace("/qcode/login?id=" + encodeURIComponent(result.id))
    return
  }
  await refresh()
}
start().catch((error) => {
  ui.welcome.hidden = false
  report(error)
})
poll()
setInterval(() => {
  if (!document.hidden && loaded) refresh().catch(report)
}, 15000)
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && loaded) refresh(true).catch(report)
})

function questions(forms, v) {
  const key = JSON.stringify([v, forms.map((f) => f.id)])
  if (key === formKey) return
  formKey = key
  ui.questions.replaceChildren()
  for (const form of forms) {
    const panel = element("form")
    panel.append(element("strong", form.title))
    const fields = form.fields.map((field) => {
      const label = element("label", field.title || field.key)
      const choice = field.type === "boolean" || field.type === "multiselect" || (field.options && !field.custom)
      const input = element(choice ? "select" : "input")
      if (choice) {
        input.multiple = field.type === "multiselect"
        if (!input.multiple) input.add(new Option("Choose…", ""))
        for (const opt of field.options || [
          { label: "Yes", value: "true" },
          { label: "No", value: "false" },
        ])
          input.add(new Option(opt.label, opt.value))
      } else if (["integer", "number"].includes(field.type)) {
        input.type = "number"
        input.step = field.type === "integer" ? "1" : "any"
      }
      if (field.default !== undefined && !input.multiple) input.value = String(field.default)
      if (field.description) label.append(element("small", field.description))
      if (field.type === "external") label.append(element("p", field.url))
      else label.append(input)
      panel.append(label)
      return { field, label, input }
    })
    function answers() {
      const values = Object.create(null)
      for (const { field, label, input } of fields) {
        label.hidden =
          field.hidden ||
          field.when?.some((cond) => {
            const val = values[cond.key]
            const matches = Array.isArray(val) ? val.includes(cond.value) : val === cond.value
            return val === undefined || (cond.op === "eq" ? !matches : matches)
          }) ||
          false
        input.disabled = label.hidden
        input.required = !!field.required && !label.hidden
        if (label.hidden || !input.value) continue
        values[field.key] = input.multiple
          ? [...input.selectedOptions].map((o) => o.value)
          : field.type === "boolean"
            ? input.value === "true"
            : input.type === "number"
              ? Number(input.value)
              : input.value
      }
      return values
    }
    panel.oninput = answers
    answers()
    const submit = element("button", "Send answer")
    panel.append(submit)
    panel.onsubmit = async (e) => {
      e.preventDefault()
      if (v !== version) return
      submit.disabled = true
      try {
        await remote(path() + "/form/" + encodeURIComponent(form.id) + "/reply", { answer: answers() })
        panel.remove()
      } catch (error) {
        report(error)
        submit.disabled = false
      }
    }
    ui.questions.append(panel)
  }
}
