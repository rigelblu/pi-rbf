---
title: "rbf-outie: your agent's outie in Pi Roam"
---

# 🔵⋯ What it does
An agent's outie shows beside its chat in Pi Roam, as in cmux: the pages it makes with the skill `pi-agent-outie`, with the list of them. Each agent's outie shows beside its own chat and no other.
- Its tab has the name you gave your outie in cmux's settings (`agentPane.names` in `~/.config/cmux/cmux.json`)
- Two fingers sideways go from page to page. A pinch shows a page closer
- ⌥⇧O opens the page in your browser
- What you select with the mouse is copied

Record and `↗ All posts` aren't there yet. They come with `#pi-83.2`.

# 🔵⋯ Install it
1. Have an agent in Roam: the plugin `rbf-agy` beside this one, or any model provider under **Home**, **Models**
2. In this repo, run `bash roam-plugins/rbf-outie/install.sh`. It copies the plugin to `~/.config/pi/plugins/rbf-outie/` and builds the small program that lets an agent look at its page
3. Open Pi Roam. If it was open, press **Apply** on its **Plugins** page
4. An agent uses it through two skills that aren't in this repo: `pi-agent-outie`, and `cmux-agent-pane`, whose `pane.py` makes the pages. `test.sh` needs both in `~/.agents/skills/` (or `OUTIE_SKILLS`)
5. In a chat, send `Use skill: pi-agent-outie`. The agent's first page opens the outie. To open it by hand: **+**, then **Outie**

**After Roam updates:** `bash roam-plugins/rbf-outie/install.sh --check`. It names each installed file that differs from this repo, and a Roam version the plugin wasn't tested with.

**Update it:** the install command again, then **Apply**. A page that's open loads again.

**Take it out:** `bash roam-plugins/rbf-outie/install.sh --remove`, then **Apply**. Every page file stays. Roam keeps the plugin's two small tables, so an install later finds your clicks again.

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
- `bash roam-plugins/rbf-outie/test.sh` runs every scenario in a throwaway Roam, in Chrome and in WebKit, the Mac app's engine. `test.sh "5 typing"` runs one, and `test.sh types` checks the types
- It was last tested with Pi Roam 1.12.0
- A page counts as hostile, because an agent can copy one from anywhere. The lock is in `pages.ts` (what a page may load), `keyboard.ts` (who may have the keyboard) and `layer.ts` (the frame). With Roam in Chrome one gap stays: for five seconds after a click in it, the page in front can take the keyboard
- The files, and why each is as it is: `rb-drive/projects/v0.x/06_plan-execute/pi-83-feat-use-agents-outie-in-pi-roam-on-desktop/14_design-technical-system.md`
