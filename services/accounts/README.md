# qcode remote access with Google

## Hosting ai.xr2.dev

This is a one-time task for the qcode publisher. Users only need qcode and a Google account.

1. Extract the contents of `qcode-signin.zip` into the HTTPS document root for `ai.xr2.dev`. The same files are in [static](./static). Serve `index.html` at the root, with `app.js`, `style.css` and `qcode.svg` beside it. Avoid redirects to other hostnames.
2. Use the response headers in `_headers`. If your static host ignores that file, configure the headers in your web server. In particular, allow sign-in popups with `Cross-Origin-Opener-Policy: same-origin-allow-popups`. Avoid adding analytics or injected scripts to this page.
3. Open [ai.xr2.dev](https://ai.xr2.dev) and check for **Connect to a computer**. On one test computer, enable sharing using the steps below. A Google button should appear with the computer’s address. Finish setup, then check the computer link in a second browser.

Google Auth Platform already has `https://ai.xr2.dev` as the [authorized JavaScript origin](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) for the qcode web client. No Google client file, secret, database, callback handler, or app server belongs on the static host. To rebuild the archive, run the following command from this directory.

```sh
(cd static && zip -X ../qcode-signin.zip index.html app.js style.css qcode.svg _headers)
```

## Share your computer

1. In **Settings → Pairing**, turn on **Remote access**, then **Google access to this computer**.
2. In the browser, choose the Google account that will control this computer. Check the email shown in Pairing. The private setup link expires in ten minutes. Keep it private because someone else could use it to claim your computer. Choose **Restart setup** if needed.
3. Use **Copy link** to get the regular computer link ending in `/qcode/`. Use that link on your other devices. Keep the computer awake with qcode running.

Remote access exposes the qcode service over the internet using [OpenTunnel](https://github.com/anomalyco/opentunnel). A connected device can run agents and commands with the host’s permissions. Google access is off by default. Existing password and pairing methods remain separate.

## Connect from another device

- **Web** — Open the computer link directly or paste it at [ai.xr2.dev](https://ai.xr2.dev). Sign in with the same Google account. Choose a folder and agent, or continue a chat on the host.
- **Desktop** — Open **Settings → Pairing → Connect to another computer**, paste the link and choose **Sign in with Google**.
- **iOS and Android** — Choose **Sign in with Google** during setup or in **Add Server**, paste the link and follow the browser prompt.

Only approve computers you trust. Enter the eight-digit code displayed on your own device when prompted. Each new device needs the link for each computer. There is no central device directory or background chat sync.

## CLI

On the computer you are sharing, run the following commands. Complete setup in your browser, then use the computer link from the status output.

```sh
qcode service set remote true
qcode account enable
qcode account status
```

On another computer, replace the example link and machine ID with your own.

```sh
qcode account login --origin https://computer.example.org/qcode/
qcode account list
qcode --server @MACHINE_ID
```

## Sign out or stop sharing

- Sign out on a client or use `qcode account logout`. Add `--origin <computer-link>` to sign out of one computer in the CLI. If the host is offline, it cannot confirm revocation. Sessions expire after 30 days.
- On the host, turn off **Google access to this computer** or run `qcode account disable` to stop Google access. Turning off **Remote access** also closes the tunnel. Re-enabling the tunnel creates a new computer link. No changes in Google Cloud are needed.

## How the connection works

The computer creates a short-lived browser challenge. Its address and challenge travel in the URL fragment, which the browser removes before loading Google sign-in. The browser posts Google’s signed identity directly to the computer. The computer [verifies the Google signature and identity](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token), checks the challenge and matches the account’s unique Google ID against the local owner. The computer keeps the owner and hashed session records locally. The static site serves files and never receives chat transcripts, commands or the Google credential as HTTP requests. As with any website, the hosting provider may log normal requests for static files.
