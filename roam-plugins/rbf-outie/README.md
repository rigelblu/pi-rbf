---
title: "rbf-outie: your agent's outie in Pi Roam"
---

# 🔵⋯ What it does
An agent's outie shows beside its chat in Pi Roam, as in cmux: the pages it makes with the skill `pi-agent-outie`, with the list of them. Each agent's outie shows beside its own chat and no other.
- Its tab has the name you gave your outie in cmux's settings (`agentPane.names` in `~/.config/cmux/cmux.json`)
- Two fingers sideways go from page to page. A pinch shows a page closer
- ⌥⇧O opens the page in your browser
- What you select with the mouse is copied

- On your phone and your other computers: the same pages, beside the same chats (below, *Your other devices*)

Record and `↗ All posts` aren't there yet. They come with `#pi-83.2`.

# 🔵⋯ Install it
1. Have an agent in Roam: the plugin `rbf-agy` beside this one, or any model provider under **Home**, **Models**
2. In this repo, run `bash roam-plugins/rbf-outie/install.sh`. It copies the plugin to `~/.config/pi/plugins/rbf-outie/` and builds the small program that lets an agent look at its page
3. Open Pi Roam. If it was open, press **Apply** on its **Plugins** page
4. An agent uses it through two skills that aren't in this repo: `pi-agent-outie`, and `cmux-agent-pane`, whose `pane.py` makes the pages. `test.sh` needs both in `~/.agents/skills/` (or `OUTIE_SKILLS`)
5. In a chat, send `Use skill: pi-agent-outie`. The agent's first page opens the outie. To open it by hand: **+**, then **Outie**

**After Roam updates:** `bash roam-plugins/rbf-outie/install.sh --check`. It names each installed file that differs from this repo, and a Roam version the plugin wasn't tested with.

**Update it:** the install command again, then **Apply**. A page that's open loads again.

**Take it out:** `bash roam-plugins/rbf-outie/install.sh --remove`, then **Apply**. Every page file stays. Roam keeps the plugin's three small tables, so an install later finds your clicks again.

# 🔵⋯ Your other devices
Open this Mac's Pi Roam on your phone, or in a browser on another computer, over your own private network (Tailscale). It's off until you turn it on, and only your own devices get in.

**Turn it on,** once for each Mac that has agents:
1. Open Pi Roam on that Mac. Then run `bash roam-plugins/rbf-outie/devices.sh on` in this repo. It says what it adds to Tailscale, asks once, and prints an address like `https://<that Mac>:48440`
2. In Pi Roam there: **Your settings**, **Sign-ins and security**, **Sign in another device**. Open that link on your device, or read its QR code, with Tailscale on
3. On a phone, keep the page as an icon: **Share**, **Add to Home Screen**

**Turn it off:** `bash roam-plugins/rbf-outie/devices.sh off`. **How it stands:** the same with `status`. Neither touches anything else you share in Tailscale.

**Take one device out** (a lost phone): **Your settings**, **Sign-ins and security** on the Mac. Its open page is gone within a second.

- **The Mac has to be awake, with Pi Roam open.** With this plugin off, your other devices get no Pi Roam from that Mac either
- **On a phone** a chat with a page you haven't seen opens on that page. If you're in the chat already, its tab gets a dot. Two fingers show a page closer, and one moves it
- **On an iPhone, a link can need a second tap.** When you've held a finger on a word and it's selected, the first tap on a link does nothing. Seen in a simulated iPhone, cause not found
- **What you've read or cleared** counts on every device
- **An app that runs on the Mac** doesn't show on another device. The page says so
- **Who can open a page:** a device on your private network, under your name there, with an address that only a signed-in Pi Roam knows. The rules are in `pages.ts`, at `afar` and in `hand`
- **While it's on and Pi Roam is closed,** nothing of ours listens. A program that takes the plugin's port then gets what your devices send. `devices.sh status` says so
- **What's left open:** a script made for it can leave words of its own in the device's browser, for another such script to find. It can't read your pages or chats that way

| What you see | What it is | What to do |
| --- | --- | --- |
| The browser can't open the page | Tailscale is off on the device, or the Mac is asleep | Turn Tailscale on. Wake the Mac |
| An empty page, or 502 | Pi Roam isn't open on that Mac | Open it there |
| `Signed out` | The device isn't let in yet, or was taken out | Step 2 |
| `This page didn't open` in every chat | A part is missing | `devices.sh status` says which |
| `on` names a port | You use that one in Tailscale for something else | Free it. The twelve numbers are in `devices.ts` and in `devices.sh`, and both must say the same |
| `devices.sh` says Pi Roam doesn't answer yet, missed it, or doesn't say anything | Now and then Pi Roam misses the change, or it hangs. After `off`, other devices may still get in until you do this | Quit Pi Roam and open it again. Then `devices.sh status` |
| `on` says there are no certificates | Tailscale can't make a secure address yet | Turn on **HTTPS Certificates** in its admin page, under DNS |

# 🔵⋯ What a page may load
- **Its own files,** Figma boards, Google Fonts, and an app of yours on this Mac, in a frame
- **Nothing else from the web.** The page says `Blocked:` and the site's name for a few seconds. It can't say so for everything: a script that runs in the background (a worker) and some frames inside the page are blocked without a word. To allow a site, add it to `FROM_WEB` in `pages.ts`, for what it's needed for, and install again
- **It isn't a full lock.** A script written on purpose to get around it can still send something out: by the part of a browser made for video calls, by getting the browser ready for a site, or by opening a site in your own browser. You'd see only the last one
- **What such a script could send:** its own page, the names of the chat's last 50, and what you pressed in their lists and how far you scrolled. Roam, other pages and your files are kept from it either way, except a script or style file (`.js`, `.mjs`, `.css`) in the folder of one of the chat's last 50 pages, or in a folder below it
- **In your browser the list doesn't count:** ⌥⇧O opens the page's own file there, as it is

# 🔵⋯ If it fails
- **The agent says `the outie plugin isn't installed in Pi Roam`** → run the install command above, then **Apply**
- **The agent says `this isn't a Pi Roam chat, or Roam didn't load the outie plugin`** → look on Roam's **Plugins** page. It lists `rbf.outie` under *Plugins not loaded*, with the reason
- **The agent says `this command runs in a sandbox that keeps it from Pi Roam`** → the agent's own settings keep its commands from reading `~/.config` or connecting to Roam, so it can't post
- **The agent says `this session has no cmux pane ids`, or its page opens in cmux** → it loaded the skill for cmux, `cmux-agent-pane`. Send `Use skill: pi-agent-outie`
- **The agent says `there's no picture of the outie: the picture program isn't there`** → the picture program is missing. Run `xcode-select --install`, then the install again. The outie works without it
- **The outie says `This page's file isn't on this Mac now`** → connect the disk the page is on, or ask the agent to post again
- **The outie says `Pi Roam stood still with this page open`** → a page froze Roam, and this one was open. **Show it anyway** shows it
- **Roam updated and the outie stopped** → take the plugin out, and read the agent's chat meanwhile

# 🔵⋯ Where the pages are
In the folder that `pane.py` uses in cmux too (`CM126_DIR`, or its default). When that default is on a disk this Mac doesn't have, pages made in Roam go to `~/.local/state/cm-126/`.

# 🔵⋯ Work on it
- `bash roam-plugins/rbf-outie/test.sh` runs every scenario in a throwaway Roam, in Chrome and in WebKit, the Mac app's engine. `test.sh "5 typing"` runs one, and `test.sh types` checks the types. For another device a small program stands in for Tailscale (`test/network.ts`): no test touches the real one
- It was last tested with Pi Roam 1.12.0
- A page counts as hostile, because an agent can copy one from anywhere. The lock is in `pages.ts` (what a page may load), `keyboard.ts` (who may have the keyboard) and `layer.ts` (the frame). For another device, `elsewhere.ts` says where its frame may go. With Roam in Chrome two gaps stay. For five seconds after a click in it, the page in front can take the keyboard. And a page behind the chat can read one letter after each press in the chat, before it's loaded again
- The files, and why each is as it is: `rb-drive/projects/v0.x/06_plan-execute/pi-83-feat-use-agents-outie-in-pi-roam-on-desktop/14_design-technical-system.md`
