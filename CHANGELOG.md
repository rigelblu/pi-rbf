---
title: Changelog
---

# 🔵⋯ [Unreleased]

---

# 🔵⋯ v0.47.1 (2027-01-02)
## 🟠⋯ Fixed for End Users
- 2027-01-02 - fix | see in your chat list in Pi Roam that an agent asks for more rights in its project. The hand stands on the chat that asks now, and the chat gets in line. Before, such a question counted for the project, and no chat showed it (#pi-81.1)

**To get it:** it comes with v0.47.0, by the same `bash roam-plugins/rbf-chat-list/install.sh` and **Apply**. Tried in Pi Roam 1.12.0 with a stand-in agent.

---

# 🔵⋯ v0.47.0 (2027-01-02)
## 🟠⋯ Added for End Users
- 2027-01-02 - feat | see which worktree, branch and model a chat has in Pi Roam, and move it to another worktree or folder by its name. Point at a chat's name in your list, and its card says the model, how full the chat is, the repo, the worktree, the branch and the folder. The same card opens over your text box, with ⌘I or the button under it. W changes the worktree and F the folder, also while the agent works. No file goes along, and the menu says what stays behind, like "2 changed files stay in main." (#pi-124.1, #pi-124.2)
- 2027-01-02 - feat | have your Pi agents take their chat along when they start changing files in another worktree, in Pi Roam. Every Pi agent gets a few more sentences of instructions for that. A model may forget it: then move the chat yourself (#pi-124.2)

**To get it:** run `bash roam-plugins/rbf-chat-list/install.sh` and press **Apply** on Roam's **Plugins** page. For ⌘I and the button you also need `rbf-agent-prompt-box` v0.46.0. Checked by Tom in Pi Roam 1.12.0. An AGY chat shows where it works, but can't be moved, and a new one can't pick its folder yet. The machine you still change with Roam's computer icon. Tried on one Mac, not on a phone.

---

# 🔵⋯ v0.46.0 (2027-01-02)
## 🟠⋯ Added for End Users
- 2027-01-02 - feat | see where a chat works from a button under your prompt box in Pi Roam: "shop · euro-prices", the repo and the worktree. Press it, or ⌘I, and the chat's card opens above the box. In a narrow window the line under the box gives things up one at a time, and the button goes last (#pi-124)

**To get it:** run `bash roam-plugins/rbf-agent-prompt-box/install.sh` and press **Apply** on Roam's **Plugins** page. Alone it changes nothing you can see: your chat list (`rbf-chat-list`) draws the card and gives the button its words, and it does that from its next version on. Until then Roam's computer icon stays there. Tried in Pi Roam 1.12.0, not on a phone.

---

# 🔵⋯ v0.45.0 (2027-01-02)
## 🟠⋯ Added for End Users
- 2027-01-02 - feat | read your agent's outie on your phone, in Pi Roam, over your own Tailscale. Open a chat that has a page you haven't seen, and the phone opens on that page. Before, an outie showed only on the Mac its agent runs on. If you're in the chat already, you stay there, and the outie's tab gets a dot. Two fingers show a page closer, and one moves it. In a browser on another computer of yours, the page stands beside its chat. What you've read or cleared on one device counts on all of them. On a slow link it says `Opening this page`. With no link it says so, and asks again by itself. Only your own devices get in: signed into your Tailscale and into Pi Roam. Nothing is on the public internet (#pi-87.2)

**To get it:** run `bash roam-plugins/rbf-outie/install.sh` on the Mac where your agents run, and press **Apply** on Roam's **Plugins** page. Pages you've read count as new once. Your other devices stay off until you run `bash roam-plugins/rbf-outie/devices.sh on` there, with Pi Roam open. It asks first: it adds twelve addresses to your Tailscale, and puts that Mac's name in the public list of certificates. Then sign your phone in, as the plugin's README says. `devices.sh off` takes the addresses away again. That Mac has to be awake, with Pi Roam open and this plugin on. Checked by Tom in Pi Roam 1.12.0 on a real phone, at home and over mobile data. Not tried on another real computer. On an iPhone, after you've held a finger on a word, the first tap on a link does nothing: tap again.

---

# 🔵⋯ v0.44.2 (2027-01-01)
## 🟠⋯ Fixed for End Users
- 2027-01-01 - fix | keep your chat list to yourself when you invite someone to your Pi, in Pi Roam. Since v0.41.0, anyone signed in to your Pi could see which chats there are, by id and status, and change them, also chats they may not open. Names and messages were never in there. Now only the owner gets this list, and anyone else has Roam's own (#pi-81.1)

**To get it:** run `bash roam-plugins/rbf-chat-list/install.sh` and press **Apply** on Roam's **Plugins** page. Do it before you invite anyone. Tried in Pi Roam 1.12.0.

---

# 🔵⋯ v0.44.1 (2027-01-01)
## 🟠⋯ Improved for End Users
- 2027-01-01 - improve | tell a command from a skill at a glance in Pi Roam's prompt box: `/compact` is violet now, in your words and in the `/` list, and your skills stay blue. Only where Roam runs it, at the very start of a message (#pi-104.10)

**To get it:** run `bash roam-plugins/rbf-agent-prompt-box/install.sh` and press **Apply** on Roam's **Plugins** page. Checked by Tom in Pi Roam 1.12.0. What you send doesn't change. It also has small fixes to the ring: its words stay inside a narrow box.

---

# 🔵⋯ v0.44.0 (2027-01-01)
## 🟠⋯ Added for End Users
- 2027-01-01 - feat | see how full a chat is from a small ring under your prompt box in Pi Roam. Full means: here your agent shortens the chat by itself. From 80% the ring is violet. Point at it for the number, and press it for the tokens. It works for AGY too. Codex doesn't say how much a chat holds, so it shows only the tokens used. What a chat cost shows only for models you pay by use. Your own settings have a page, *Context and cost*, with a switch for the ring and one for the cost for each model (#pi-104.3)

**To get it:** run `bash roam-plugins/rbf-agent-prompt-box/install.sh` and press **Apply** on Roam's **Plugins** page. Checked by Tom in Pi Roam 1.12.0. "41K/512K" and the cache figure left the line: press the ring for them. An AGY chat shows no cache there. The cost is the whole session's at list prices, also for what a subscription paid.

---

# 🔵⋯ v0.43.0 (2027-01-01)
## 🟠⋯ Added for End Users
- 2027-01-01 - feat | see the pictures you attach in Pi Roam, and not their file names. They stand in a row above your words, each with a number, and "Image 1" stands in your sentence right where you pasted it. The message you sent shows them too, and a press opens one full size. An agent gets the first 4 pictures of a message, and from the fifth on the box says so. Backspace beside a picture takes it out whole. *Machine* and *Folder* left the + menu: the computer icon under the box changes both (#pi-104.9)

**To get it:** run `bash roam-plugins/rbf-agent-prompt-box/install.sh` and press **Apply** on Roam's **Plugins** page. Checked by Tom in Pi Roam 1.12.0 with a real agent. A picture is a PNG, JPEG, GIF or WebP up to 20 MB. On the start screen, one is gone after a reload, as in Roam itself.

---

# 🔵⋯ v0.42.2 (2027-01-01)
## 🟠⋯ Improved for End Users
- 2027-01-01 - improve | open global settings with ⌘, in Pi Roam, from any chat, also while you write, and press it again to go back. Before, Roam had no shortcut for them. It does what the gear under your chat list does. It does nothing while a menu or a window is open, and in Roam's Home, where there's no gear (#pi-81.1)

**To get it:** run `bash roam-plugins/rbf-chat-list/install.sh` and press **Apply** on Roam's **Plugins** page. If you gave ⌘, to something else in Roam's `keybindings.json`, take that line out, or that one keeps the key. Tried in Pi Roam 1.12.0.

---

# 🔵⋯ v0.42.1 (2027-01-01)
## 🟠⋯ Improved for End Users
- 2027-01-01 - improve | see a new chat as a draft in your chat list in Pi Roam, at the very top, until you send its first message. Before, nothing in the list showed where you were after *New*. A draft has a pencil and no circle. Leave it empty and it goes, and the list holds still until your pointer leaves it. Leave words in it and it stays, named by them, until you send, empty or delete it. Roam keeps unsent words only in the browser you wrote them in, so a draft shows only there. *Share* in the right-click menu has a new icon, two people (#pi-81.1)

**To get it:** run `bash roam-plugins/rbf-chat-list/install.sh` and press **Apply** on Roam's **Plugins** page. A new chat you typed in before and never sent may show as an empty "Draft": right-click it, then *Delete*. The first time you install the chat list, the README has one line that loads it without a restart. Tried in Pi Roam 1.12.0.

---

# 🔵⋯ v0.42.0 (2027-01-01)
## 🟠⋯ Added for End Users
- 2027-01-01 - feat | shrink a long AGY chat with `/compact` in Pi Roam, before you switch AGY's effort or model: AGY sums up what it holds and goes on in the same chat, so the switch costs less. Your messages all stay as they are. Before, Roam said "Nothing to compact yet". You see Roam's "Compacting context…" with **Cancel**, and then a line that says how it ended. Sent while AGY works, it waits until AGY is done. A message you send while AGY compacts goes to AGY right after. The bar under the text box has no first number until your next message. It pays off past about 200K tokens (#pi-80.4)

**To get it:** run `bash roam-plugins/rbf-agy/install.sh` and press **Apply** on Roam's **Plugins** page. Tried with a scripted AGY in Pi Roam 1.12.0. Not yet with the real AGY. If you go back to an older version, a chat where you used `/compact` shows a bare word like `compacted` in place of that line.

---

# 🔵⋯ v0.41.0 (2027-01-01)
## 🟠⋯ Added for End Users
- 2027-01-01 - feat | find, pin and put away your chats in your own chat list in Pi Roam. Your chats stand in groups by what you're doing with them: Doing, Snoozed, Next, Recently Closed and Archived. Click a chat's circle to change that. Nothing moves because an agent wrote something. A chat that waits for you gets a number, and 1 has waited longest: ⌘⇧U opens it. Pin a chat to keep it on top, in your order. Put one to sleep until a time, or until another chat is closed, and it comes back by itself, also with no window open. Put one away from its circle: *Closed* only takes it out of your sight. *Archive* stops what runs in its terminals, so it asks first, and its threads go along. A chat under a chat shows under it, also one your agent starts (#pi-81.1)

**To get it:** run `bash roam-plugins/rbf-chat-list/install.sh`, then quit Pi Roam and open it again. It takes the place of Roam's own list. In the first minute, chats with no status that were quiet for 3 days go to Recently Closed, and nothing in them stops. One that still waits for you stays. Pins you made in Roam's own list aren't taken over. On a phone you still have Roam's own list. To take it out, run the same file with `--remove` and press **Apply** again: no chat has changed. Tried in Pi Roam 1.12.0 with made-up chats and stand-in agents, in Chrome's engine and in Apple's. Not yet in Roam's Mac app.

---

# 🔵⋯ v0.40.1 (2027-01-01)
## 🟠⋯ Fixed for End Users
- 2027-01-01 - fix | have a message you type while AGY is quiet reach it right away in Pi Roam. Before, it waited for AGY's next step or the end of its turn. Now AGY gets it as soon as it's between two steps, for example while its subagents work, and goes on in the same turn. It still waits before AGY has said or done anything in the turn, and while another message of yours waits for after the turn. Pick another company's model while AGY is quiet, and AGY stops at once (#pi-80.7)

**To get it:** run `bash roam-plugins/rbf-agy/install.sh` and press **Apply** on Roam's **Plugins** page. Tried with a scripted AGY in Pi Roam 1.12.0. Not yet with the real AGY.

---

# 🔵⋯ v0.40.0 (2027-01-01)
## 🟠⋯ Added for End Users
- 2027-01-01 - feat | see how full AGY's context is in Pi Roam, before you change its effort or give it more work: the bar under the text box shows how many tokens AGY holds, and where AGY shortens the chat, like `29K/512K`. Before, it showed a guess like `3.8K/1B`. It changes after each of AGY's steps, and it's there again when you open the chat later. The second number is your `agyCompactAt` from Pi's `settings.json`. With another company's model picked, and where AGY can't go on in a chat, you see Roam's own number. It turns yellow at 80% and red at 95%, as Roam's bar does for every model (#pi-80.3)

**To get it:** run `bash roam-plugins/rbf-agy/install.sh` and press **Apply** on Roam's **Plugins** page. Tried with a scripted AGY in Pi Roam 1.12.0, in Chrome's engine and in Apple's. Not yet with the real AGY. Not in Pi Roam yet: `/compact`.

---

# 🔵⋯ v0.39.2 (2026-12-31)
## 🟠⋯ Fixed for End Users
- 2026-12-31 - fix | stop an agent with Escape or *Stop* in Pi Roam, also when you've written something or clicked in the chat. Before, Escape worked only with the cursor in an empty box, and *Send* took the place of *Stop* as soon as there were words. Now Escape stops the agent wherever your cursor is in its chat, *Stop* stays beside *Send* while you write, and what you wrote stays. An open list, menu, picture or tooltip takes the first Escape, and on a question card it only leaves the field. In your agent prompt box: run its `install.sh` again, then press **Apply** (#pi-118)

## 🟠⋯ Improved for End Users
- 2026-12-31 - improve | see the same icons in the + menu of your agent prompt box as in your sidebar. They come from Hugeicons (MIT) (#pi-104)

---

# 🔵⋯ v0.39.1 (2026-12-31)
## 🟠⋯ Fixed for End Users
- 2026-12-31 - fix | have AGY and Codex found on anyone's Mac: their places were written out with one person's home folder. AGY is now looked for at `~/.local/bin/agy`, and Codex on `PATH` and then at `~/.local/bin/codex`. With `HOME` set to another folder, they're looked for there. When one is missing, the message says where we looked. To get it, install AGY in Pi Roam, AGY in Pi and `rbf-codex` again by their READMEs (#pi-122)

---

# 🔵⋯ v0.39.0 (2026-12-31)
## 🟠⋯ Added for End Users
- 2026-12-31 - feat | use AGY's Claude models, in Pi and in Pi Roam: Claude Opus 5.5 and Claude Sonnet 5.5 stand in the model list next to AGY's Gemini models, at low, medium and high. They count toward your AGY plan, apart from its Gemini models. In Pi Roam, a model that runs through AGY has `(AGY)` or `(Antigravity (harness))` behind its name. A Roam that has no model yet now suggests AGY's Claude Opus 5.5. GPT-OSS stays out (#pi-115)
- 2026-12-31 - feat | answer AGY's questions in Pi Roam: a question shows as a card in the chat and in the Inbox. Pick an option, add a note, or write your own answer, and AGY goes on in the same turn. *Check it first* has AGY run `/convo-is-very-best` on its pick and ask again. *Ask me in the chat* moves the question there (#pi-80.2)
- 2026-12-31 - feat | show AGY a picture in Pi Roam: paste, drop or attach it, or name it with `@`. Up to four go with a message, as PNG, JPEG, GIF or WebP. One that stays behind is named under your message, with the reason (#pi-80.6)
- 2026-12-31 - feat | see AGY's subagents in Pi Roam: how many are at work and their names stand above the text box until AGY's turn ends, and each has a row in the chat with its task. AGY doesn't say when one is done, so nothing says finished (#pi-80.5)

## 🟠⋯ Fixed for End Users
- 2026-12-31 - fix | AGY reads the note on your pick as a note, in Pi and in Pi Roam: "Omelette" with the note "two" reached it as "Omelette, two". It now reads `Note on my pick: two` (#pi-80.2)
- 2026-12-31 - fix | use AGY in Pi Roam 1.12.0, which asks each model for its thinking levels (#pi-103)

**To get it in Pi Roam:** run `bash roam-plugins/rbf-agy/install.sh` and press **Apply** on Roam's **Plugins** page. **In Pi:** copy the AGY files again, now fifteen, by [the steps in the README](extensions/README.md#-rbf-agy), and restart Pi. `rbf-question-form` needs `lib/question-typed.ts` too. Tried with the real AGY 1.6.7 on Claude Sonnet 5.5, in Pi Roam 1.12.0. Not in Pi Roam yet: `/compact` and how full AGY's context is. To stop AGY there with Escape or **Stop**, the text box has to be empty for now.

---

# 🔵⋯ v0.38.1 (2026-12-31)
## 🟠⋯ Fixed for End Users
- 2026-12-31 - fix | see your agent's page in your outie in Pi Roam also when the agent saved it with no `.html`: the outie showed such a page's code. When a file's name has no ending, the outie now looks at how the file starts, and `<!doctype html>` or `<html` makes it a page. Any other file without an ending still shows as text, and a file with an ending stays what its ending says. ⌥⇧O opens the file itself in your browser, and Chrome still shows the code there. To get it, run `bash roam-plugins/rbf-outie/install.sh` again and press **Apply** on Roam's **Plugins** page (#pi-83.4)

---

# 🔵⋯ v0.38.0 (2026-12-31)
## 🟠⋯ Added for End Users
- 2026-12-31 - feat | write to your agents in Pi Roam in your own agent prompt box: one line tall until you write more, with your skills under `/` anywhere in a sentence, each a blue word once picked, and words that say when a message reaches a busy agent (`↵ at its next step`, `⌥↵ when it's done`). A message that ends in a path, like `look at /Volumes/disk/shop`, sends with Enter. The + and ⌘U add a file; *Feature*, *Machine* and *Folder* in it say "Coming soon". Drafts, uploads, `@`, `/compact` and the figures stay Roam's own. A message that ends in one word after a `/`, like `put it in /etc`, picks a skill when one matches: press Escape first, or write `/etc/`. Prompt templates aren't listed under `/`. Install it with `bash roam-plugins/rbf-agent-prompt-box/install.sh` and press **Apply** on Roam's **Plugins** page. No **Apply** there → the plugin's README has the command that does the same. Take it out with `install.sh --remove`, and Roam's own box is back with your draft in it. Not tried on a phone. Tested with Roam 1.12.0 (202612251826) (#pi-104.1)

---

# 🔵⋯ v0.37.2 (2026-12-31)
## 🟠⋯ Changed for End Users
- 2026-12-31 - feat | open any page in your outie in Pi Roam without it sending something out unseen: a page loads its own files, Figma boards, Google Fonts, and an app of yours on this Mac, in a frame. Anything else from the web is kept from it, and a line at its bottom names the site for a few seconds: `Blocked: cdn.example.com`. To allow a site, add it to `FROM_WEB` in `roam-plugins/rbf-outie/pages.ts` and install again. It isn't a full lock against a script written to get around it: the plugin's README says how, and what that could send. To get it, run `bash roam-plugins/rbf-outie/install.sh` again and press **Apply** on Roam's **Plugins** page (#pi-83.3)

---

# 🔵⋯ v0.37.1 (2026-12-31)
## 🟠⋯ Fixed for Builders
- 2026-12-31 - fix | run a Roam plugin's tests without losing the folder you run them from: when `test.sh` of `rbf-agy`, `rbf-outie` or `rbf-ymd` couldn't make its temp folder (`TMPDIR` gone, the disk away or full), it deleted the folder it was run from and stopped every program with that path in its command. It stops with an error now. Don't run these scripts from v0.34.0 to v0.37.0 with a `TMPDIR` that may be gone. The plugins themselves don't change, so there's nothing to install again (#pi-102)

---

# 🔵⋯ v0.37.0 (2026-12-30)
## 🟠⋯ Added for End Users
- 2026-12-30 - feat | see beside an agent's chat in Pi Roam what would change your mind about its work, in its own outie, as in cmux: diffs, diagrams, pictures, videos, sounds, Figma boards, running apps, and the list of its earlier pages. A new page never takes the keyboard from the chat. Two fingers sideways, ⌘[ or ⌘] go from page to page, a pinch shows one closer, ⌥⇧O opens it in your browser, and what you select in it is copied. The tab has the name you gave your outie in cmux. An agent uses it through the skill `pi-agent-outie`, which runs `cmux-agent-pane`'s `pane.py` as it is; neither skill is in this repo, and the outie in cmux doesn't change. Install it with `bash roam-plugins/rbf-outie/install.sh` and press **Apply** on Roam's **Plugins** page. Record and `↗ All posts` aren't there yet, and a website or a Claude artifact shown by its address is only a link. A page can load things from the internet. With Roam in Chrome, a harmful page can take the keyboard for five seconds after you click in it; the Mac app is closed to that. Tested with Roam 1.12.0 (202612251826) (#pi-83.1)

---

# 🔵⋯ v0.36.0 (2026-12-30)
## 🟠⋯ Added for End Users
- 2026-12-30 - feat | read a plan in Pi Roam the way you read it in cmux, Neovim and Zed, in YMD: `.md`, `.markdown`, `.mdown`, and `.mkd` files opened in Pi Roam's File pane render in YMD first, with colour-coded headings (explicit emoji markers plus plain H1–H6 level defaults), concealed marker emojis, highlighted status code words in cmux's exact light and dark palette, collapsed YAML frontmatter, display-only task checkboxes, clickable picture links, and automatic live reload on disk edits without losing your scroll position or stealing focus from the chat box. Roam's built-in **Rendered** and **Source** viewers stay one click away under **Show as**, and shared Documents and chat answers are untouched. Install it with `bash roam-plugins/rbf-ymd/install.sh` and press **Apply** in Settings → Plugins (no restart needed). Tested with Roam 1.12.0 (202612251826) (#pi-89)

---

# 🔵⋯ v0.35.0 (2026-12-28)
## 🟠⋯ Added for End Users
- 2026-12-28 - feat | approve or decline Codex's mid-turn filesystem and network permission requests in Pi: every path and network flag Codex asks for shows in full above a dialog with `Yes, grant for this turn`, `Yes, grant for this session` and `No, continue without permissions`. A request on its own row reads `permissions` in the transcript. Declining lets the turn carry on without them, where v0.34.0 refused every permission request. Tested only against a scripted Codex: Codex 0.180.0 keeps its permission tool off by default (#pi-90.1)
- 2026-12-28 - feat | pick Codex efforts beyond Pi's `max`, such as `ultra` and `persistent` on gpt-6.3-astra, with `/effort-codex`. Pi asks Codex which efforts each model offers, so new ones show up without an update. The footer shows `• ultra`, the choice follows its branch across resume, and picking a different `/thinking` level hands control back to Pi. A model that doesn't offer the effort refuses the message with nothing sent. The Luna models offer none (#pi-90.2)
- 2026-12-28 - feat | see Codex's automatic approval review in Pi: the policy notice names the reviewer, as in `Codex: approval on-request (auto_review), sandbox workspaceWrite.`, a status line reads `Codex auto-reviewing command…` while a review runs, and a denied, timed-out or stopped review, or a Codex guardian warning, shows as a warning. A command Codex says needs a person's approval offers only `Yes` and `No, tell Codex what to do instead`. A question Codex withdraws closes its dialog without a reply (#pi-90.3)

Needs Codex CLI 0.180.0 or newer for these; older Codex CLIs back to 0.157.1 still work without them. Update only `rbf-codex.ts` and fully restart Pi.

---

# 🔵⋯ v0.34.0 (2026-12-23)
## 🟠⋯ Added for End Users
- 2026-12-23 - feat | use AGY in Pi Roam: add **Antigravity (harness)** as a model provider, on Roam's first screen or later under Models, pick a Gemini model and effort, and give it real work in a session. You see each command it runs with its output. When AGY asks first, you allow or decline from the chat or the Inbox. A message you send while AGY works reaches it at its next step, and Stop stops it. A file named with `@` goes to AGY as its path. When a message isn't sent, the chat says why. Not in it yet: images, `/compact`, the context meter, the question form and the subagent list. Install it with `bash roam-plugins/rbf-agy/install.sh`; AGY in Pi needs no new copy for this. Tested with Roam 1.10.0 and AGY 1.6.3. The real AGY has not yet shown an approval card in Roam: only a scripted one has (#pi-80)

---

# 🔵⋯ v0.33.17 (2026-12-23)
## 🟠⋯ Fixed for End Users
- 2026-12-23 - fix | use any Gemini model AGY lists, at any effort it offers, as soon as AGY adds it. Gemini Helium now works, at low, medium, high or xhigh, where v0.33.16 listed it and refused every message. The four `gemini-helium-*` rows in `/model` become one `gemini-helium`, with the effort set by Shift+Tab. A model or effort AGY doesn't offer now says `AGY doesn't offer this model or effort. Your message was not sent. Pick another in /model.` After installing, start Pi, wait for `Model catalogs refreshed.` in `/model`, then restart Pi once more to clear the old rows (#pi-82)

---

# 🔵⋯ v0.33.16 (2026-12-19)
## 🟠⋯ Fixed for End Users
- 2026-12-19 - fix | get out of an AGY chat that has ended after an unconfirmed stop without restarting Pi: `/new`, `/clear`, `/resume`, `/fork`, and `/clone` now leave the chat cleanly so you can switch to another model right away, where v0.33.15 silently blocked leaving. AGY stays locked for the rest of the Pi process until you restart Pi, and both the ended chat and any new chat now say `AGY stop could not be verified. Commands it started may still be running. Your message was not sent. Restart Pi to use AGY, or switch to another model.` instead of promising `/new` gives you AGY. The `Earlier AGY work` widget adds `Restart Pi to use AGY again.` while AGY is sealed, and `/compact` in the dead chat shows its restart notice (#pi-79)

## 🟠⋯ Added for Builders
- 2026-12-19 - feat (technical) | `agy-acp-fake.cjs` gains a `hold-pipe` mode that deterministically leaves stdout/stderr open past `PIPE_DRAIN_MS`, with 5 new unit tests in `rbf-agy.test.ts` (including startup and closing windows) and a real Pi 1.9.1 RPC scenario in `rbf-agy-steer-rpc.test.ts` (#pi-79)

---

# 🔵⋯ v0.33.15 (2026-12-19)
## 🟠⋯ Changed for End Users
- 2026-12-19 - feat | switch effort or model in a long AGY chat without paying to re-read all of it: type `/compact` first, and AGY summarizes its own context and goes on in the same chat. Pi's messages stay as they are. Esc or Ctrl+C stops it. The footer reads `AGY context: unknown` until your next message. It pays off past about 200k; a smaller chat shrinks little. Going back to an answer from before the compaction gives the whole chat back. `/compact` with text after it, or while AGY is busy, is refused with nothing sent. Before, Pi cancelled `/compact` in an AGY chat. Other models keep their own `/compact` (#pi-21.11)

## 🟠⋯ Fixed for End Users
- 2026-12-19 - fix | no second AGY left running after you press Esc while a saved chat reopens, go back, and Pi then fails to save the next message's AGY chat. v0.33.14 could keep one (#pi-21.11)

---

# 🔵⋯ v0.33.14 (2026-12-19)
## 🟠⋯ Changed for End Users
- 2026-12-19 - feat | in an AGY chat, go back to an earlier message with `/rewind`, `/tree`, `/fork` or `/clone`, say it differently, and AGY carries on as if the later part never happened. The original stays in `/tree`, and a copied chat never shares its original's AGY conversation. Files AGY already changed stay changed. When Pi can't carry on from a point, it says why, and your message is not sent. Needs AGY 1.6.0 or later. Pi can't carry on from just after a turn saved by v0.33.13 or earlier (#pi-21.5)

---

# 🔵⋯ v0.33.13 (2026-12-18)
## 🟠⋯ Changed for End Users
- 2026-12-18 - feat | in an AGY chat, see whether AGY's subagents are working on your message: the footer shows `· agents (2 working)` while they work and `· agents` after. A click on `agents`, or `/agents-agy`, lists each one's name, status (`Working`, `Finished`, `Stopped`, `Not reported`), sent time and task, newest first. The transcript row reads `AGY subagent · step <n> · sent` with `Subagent: <name>` in place of `invoke_subagent`. Install now copies one more file, `lib/agy-subagents.ts` (#pi-21.9)

---

# 🔵⋯ v0.33.12 (2026-12-16)
## 🟠⋯ Changed for End Users
- 2026-12-16 - feat | see how close AGY is to compacting the chat: set your own compact point per AGY model in Pi's settings (`"agyCompactAt": { "agy-harness": "512k" }`, or `"agy-harness/<model>"` for one model), and the footer shows it between AGY's count and the model's capacity, like `AGY context: 29k/512k/1.0M`. Display only: AGY never sees it. An edit shows from your next AGY turn. AGY's `/context` shows each model's own point (#pi-21.12.2)
- 2026-12-16 - fix | a long AGY footer row keeps the effort and the `💬 2m` age cue: it drops `(agy-harness)` first, then the age cue, and only then cuts the model text, where v0.33.11 could cut `• medium` to `• med` or lose the cue with room to spare (#pi-21.12.2)

## 🟠⋯ Added for Builders
- 2026-12-16 - feat (technical) | `extensions/lib/agy-settings.ts` reads `agyCompactAt` from the agent dir's and the project's `settings.json`, merged per key; the AGY install is now eleven files. The test shim logs each start's environment key names, a hash and `AGY_*` values, never other values (#pi-21.12.2)

---

# 🔵⋯ v0.33.11 (2026-12-16)
## 🟠⋯ Changed for End Users
- 2026-12-16 - feat | see how many tokens AGY holds in an AGY chat: the footer shows AGY's own count, like `AGY context: 32k/1.0M`, where it always said `AGY context: unknown`. That count is what an effort change makes AGY read again. A reopened chat shows the count saved with its last turn, before you send anything, and the next message brings the live count back. It says `unknown` before AGY's first count, once the chat has ended (after `/tree`, a non-AGY model or a lost AGY process), after `/fork`, when Pi wouldn't resume the chat, and for a chat saved before this release (#pi-21.12.1)

## 🟠⋯ Added for Builders
- 2026-12-16 - feat (technical) | AGY's completion record gains an optional `context` (`used`, `size`). The fake AGY gains a `context-counts` mode with `[no-count]`, `[repeat-count]` and `[exit-idle]` scenarios, and a terminal test drives a Pi named by `RBF_PI_BIN`, skipping on a Pi below 1.4.0 (#pi-21.12.1)

---

# 🔵⋯ v0.33.10 (2026-12-15)
## 🟠⋯ Changed for End Users
- 2026-12-15 - feat | correct AGY while it works: press Enter and AGY gets the message at its next step, in the middle of its work, also while it carries on by itself after a turn. AGY's work so far stays shown, and its answer continues under your message. Alt+Enter still waits until AGY is done. A message that comes just as AGY finishes becomes the next turn. `AGY is busy` no longer shows for a message you typed. An Alt+Enter message sent while AGY carries on by itself is refused with `AGY is still working. Your message was not sent. Send it again when AGY finishes.` (#pi-21.15.2)
- 2026-12-15 - feat | see why the chat ended when AGY changes its own model or effort under a message and then refuses it: AGY's refusal line shows first, then the settings line, then whether AGY stopped. That chat is over: use `/new` (#pi-21.15.2)

## 🟠⋯ Fixed for End Users
- 2026-12-15 - fix | an Enter message typed just as a turn starts reaches AGY mid-turn: it used to hold every later Enter message until the whole turn ended (#pi-21.15.2)
- 2026-12-15 - fix | quitting Pi after AGY's link broke while it carried on by itself no longer reads as a clean stop, also when AGY exits with code 0. The same happened before this release (#pi-21.15.2)
- Not fixed yet: with another extension's input handler slower than 1 s, Esc doesn't put a message Pi was sending again back in the editor. It's lost or sent, by timing. No extension in this repo is that slow (#pi-21.15.2)

## 🟠⋯ Added for Builders
- 2026-12-15 - feat (technical) | 63 tests drive the installed Pi 1.9.1 over RPC with the fake AGY, which gains scenarios for a second message mid-turn, Esc between two messages, AGY changing its own model, and AGY exiting early (#pi-21.15.2)

---

# 🔵⋯ v0.33.9 (2026-12-14)
## 🟠⋯ Fixed for End Users
- 2026-12-14 - fix | get a waiting message back in the editor when you press Esc, type it, and then use `/new`, `/resume` or `/reload` before AGY has stopped: `/new`, `/resume` and quitting wrote it into the old chat, and AGY never got it. `/fork` and `/clone` are refused once while such a message waits, with a notice, because Pi overwrites the editor after either. Quitting Pi drops a waiting message. After `/new` or `/resume`, a message that comes back goes without its picture. Not fixed yet, and the same in v0.33.8: a message lined up while AGY works, with no Esc, is lost when you use `/new`, `/fork` or `/clone` before it's sent. Press Esc first to get it back (#pi-21.15.1, #pi-76)
- 2026-12-14 - fix | get both messages to AGY when two are waiting and AGY refuses the one before them: AGY got only the last. And a message typed before Esc comes back to the editor when another extension is slow as the run ends (#pi-21.15.1)
- 2026-12-14 - fix | keep sending pictures after a message names a very large number, such as `[Image #999999999]`: every later picture was left out until Pi restarted (#pi-21.15.1)

## 🟠⋯ Added for Builders
- 2026-12-14 - feat (technical) | 8 more tests drive the installed Pi over RPC for leaving, reloading and forking a chat while a message waits (#pi-21.15.1)

---

# 🔵⋯ v0.33.8 (2026-12-14)
## 🟠⋯ Changed for End Users
- 2026-12-14 - feat | line up my next message while AGY works: it waits until AGY is done and is then sent as the next turn, where it used to be refused with `AGY is busy`. Enter messages go first, then Alt+Enter ones, each in the order typed. Esc stops AGY and puts messages not yet sent back in the editor. Enter doesn't reach AGY in the middle of its work yet, and a message that meets AGY just as it starts on its own is still refused (#pi-21.15.1)

## 🟠⋯ Fixed for End Users
- 2026-12-14 - fix | keep each pasted picture with its message for the whole chat, with every model: a message sent again after Esc, an error, `/reload`, `/fork` or `/tree` went without its picture, and two messages typed while Pi compacted could carry the wrong one. Picture numbers now keep going up while Pi runs, so a new chat may start at `[Image #3]`. After `/new`, `/resume` or a restart, an old message goes without its picture, never with another one (#pi-21.15.1)
- 2026-12-14 - fix | get both messages to AGY when the second is typed while the first is still starting: AGY got only the second. A message typed just after Esc is now sent once AGY has stopped; it used to stay queued (#pi-21.15.1)

## 🟠⋯ Added for Builders
- 2026-12-14 - feat (technical) | 16 tests drive the installed Pi 1.9.1 itself, over RPC with the fake AGY, for messages typed while AGY works. Not fixed yet: a message `rbf-monitor` sends while AGY works still breaks that AGY chat. It now goes on until Pi restarts; before, it ended at once (#pi-21.15.1, #pi-73)

---

# 🔵⋯ v0.33.7 (2026-12-13)
## 🟠⋯ Fixed for End Users
- 2026-12-13 - fix | answer AGY's approval or question, and see its message in one piece, when AGY carries on just as its turn ends: if Pi was busy and read both at once, it refused the approval or question without showing it, or split the message over two turns. Now all of it goes in AGY's own next turn (#pi-71)

## 🟠⋯ Added for Builders
- 2026-12-13 - feat (technical) | the fake AGY can send a turn's end and what AGY sends next in one write, so the tests hit this every time instead of only on a busy Mac (#pi-71)

---

# 🔵⋯ v0.33.6 (2026-12-13)
## 🟠⋯ Fixed for End Users
- 2026-12-13 - fix | see AGY's message in one piece when AGY carries on after its turn and Pi stalls partway through it: Pi now reads what AGY already sent before it decides AGY has gone quiet. Not fixed yet, and the same in v0.33.5: when AGY carries on just as its turn ends and Pi reads both at once, the message can still split, and an approval or question is refused without being shown (#pi-66, #pi-71)

## 🟠⋯ Added for Builders
- 2026-12-13 - feat (technical) | three tests stall Pi's thread on purpose while AGY talks after its turn, so this cut fails a test on any Mac, busy or not (#pi-66)

---

# 🔵⋯ v0.33.5 (2026-12-11)
## 🟠⋯ Added for End Users
- 2026-12-10 - feat | send AGY images: attach them as for any model and they go to AGY with your message, once; a follow-up sends no image again. AGY takes up to 20 MB per image and 30 MB of images per message: over either, Pi refuses with nothing sent and says which limit. A chat that sent an image keeps working after a restart or a wake. A message refused for AGY's size limits stays in the chat, because Pi saves it before pi-rbf sees it, so its images count toward the chat's 64 MB (#pi-21.13)
- 2026-12-10 - feat | see AGY's own reason when it refuses a message before running it, such as an image type it doesn't take: `AGY refused this message: "…". Your message was not sent.`, and the chat goes on in the same AGY conversation (#pi-21.13)

## 🟠⋯ Changed for End Users
- 2026-12-10 - change | an image no longer gets `AGY accepts text-only tasks`; a block that is neither text nor an image, audio for instance, gets `AGY takes text and images only. Your message was not sent.` (#pi-21.13)
- 2026-12-10 - change | a chat whose Pi session file passes 64 MB (about 40 screenshots) refuses each message with `This chat's Pi session is over 64 MB, more than pi-rbf can check. Your message was not sent. Use /new to start a new conversation.`; before, it read `AGY history no longer matches this Pi branch` (#pi-21.13)

## 🟠⋯ 🚨 Breaking Changes
- 2026-12-10 - change | after a rollback to v0.33.4, a chat that sent an image asks for `/new` (`AGY history no longer matches this Pi branch. Your message was not sent. Use /new to start a new conversation.`), because v0.33.4 doesn't know a saved message can hold an image. A chat with no image rolls back as before (#pi-21.13)

## 🟠⋯ Added for Builders
- 2026-12-10 - feat (technical) | the fake AGY ACP server takes image blocks and logs each by type, size, hash and pixels, never its data; one prompt may now be up to 42 MiB on the wire (#pi-21.13)
- 2026-12-10 - improve (technical) | `entryFingerprint` caches each saved entry's hash, so the branch check that runs on every streamed chunk no longer rehashes the base64 of images earlier in the chat (#pi-21.13)

---

# 🔵⋯ v0.33.4 (2026-12-08)
## 🟠⋯ Improved for End Users
- 2026-12-08 - improve | answer AGY's one-choice and yes/no questions with one fewer key: the form opens on option 1, as Codex's does, without the `Ask me in the chat` chip. Esc still hands the question to the chat, and the quiet second still keeps your typing from answering (#pi-21.10)

## 🟠⋯ Changed for Builders
- 2026-12-08 - builders | tested on Pi 1.8.0: the type check and the AGY and question-form tests pass on it. The test-only storage check still allows only Pi 1.6.0 and 1.6.1, and stops on 1.8.0 until its recipe is revalidated (#pi-21.10)

---

# 🔵⋯ v0.33.3 (2026-12-08)
## 🟠⋯ Added for End Users
- 2026-12-08 - feat | answer AGY's questions inside Pi, in the chat's question form: pick one or several of its options, write in your own, or answer text, number and yes/no fields; Esc hands the question back to the chat, and `C` has AGY re-check its recommendation (#pi-21.10)
- 2026-12-08 - feat | type in the editor while AGY works without answering its question by accident: the form takes no key until a second has passed with none pressed, and a one-choice or yes/no question opens on `Ask me in the chat` (#pi-21.10)

## 🟠⋯ Fixed for End Users
- 2026-12-08 - fix | have the agent run `/convo-is-very-best` when you pick `C` in the question form, with your note after its steps; before, it got only the command's name (#pi-21.10, #pi-64)

## 🟠⋯ Improved for End Users
- 2026-12-08 - improve | keep each key beside its action in the question form's hint on a narrow pane, and tell your terminal Pi is waiting on you while the form is open (#pi-21.10)

## 🟠⋯ 🚨 Breaking Changes
- 2026-12-08 - change | the question form now needs `lib/question-form.ts` beside `rbf-question-form.ts`: install both, and keep the shared file while `rbf-agy` is installed (#pi-21.10)

## 🟠⋯ Added for Builders
- 2026-12-08 - feat (technical) | with `RBF_AGY_WIRE_LOG=1`, the wire log records each step of AGY's questions as `ask` events, with ids and counts only, never a question or an answer (#pi-21.10)
- 2026-12-08 - improve (technical) | run the AGY storage check and actual-Pi cases on Pi 1.6.1 (#pi-21.10)

---

# 🔵⋯ v0.33.2 (2026-11-26)
## 🟠⋯ Added for End Users
- 2026-11-26 - feat | change AGY's model or effort between turns and keep the same AGY conversation: AGY now runs through its ACP server, `agy acp`, and Pi confirms the model and effort AGY took before it sends (#pi-21.3)
- 2026-11-26 - feat | allow once or reject each command or file change AGY asks for, in a dialog that shows the whole request, every parameter AGY sends with it, and says when AGY asks to run outside its sandbox. Allow once stays unavailable until you've seen every page (#pi-21.3)
- 2026-11-26 - feat | see what AGY does after its turn ends, such as a finished background task or a subagent's answer, as its own turn headed `AGY continued on its own.` (#pi-21.3)
- 2026-11-26 - feat | pick Gemini 4 Carbon, with low, medium or high effort (#pi-21.3)

## 🟠⋯ 🚨 Breaking Changes
- 2026-11-26 - change | an AGY chat started before this release can't continue: a message in it is refused with nothing sent. Use `/new` to start a new AGY chat (#pi-21.3)
- 2026-11-26 - change | Pi lists AGY's Gemini models only. AGY's Claude and GPT-OSS models are gone from Pi's model list (#pi-21.3)
- 2026-11-26 - change | AGY asks before every command it runs in an AGY chat; the old route's default policy ran some without asking (#pi-21.3)
- 2026-11-26 - change | an `--agy-settings` file with any key other than `enableTerminalSandbox` refuses AGY chats, naming the key, since AGY's ACP server would ignore it without a word (#pi-21.3)

## 🟠⋯ Added for Builders
- 2026-11-26 - feat (technical) | set `RBF_AGY_WIRE_LOG=1` to log what AGY asked, what Pi answered, the approval dialog's steps and the saved records to `rbf-agy-wire.jsonl` in Pi's agent folder. It holds ids and states only, never AGY's text, a command or its output. Off by default (#pi-21.3)

---

# 🔵⋯ v0.33.1 (2026-11-09)
## 🟠⋯ Fixed for End Users
- 2026-11-09 - fix | roll back safely from a later release: an AGY chat that release started is refused with nothing sent, instead of AGY answering it with none of the chat's context. Start it over with `/new` (#pi-21.3)

## 🟠⋯ Improved for Builders
- 2026-11-09 - improve (technical) | run the AGY offline cases and host checks on Pi 1.5.0, the Pi in daily use, without them reporting installs to pi.dev (#pi-21.3)

---

# 🔵⋯ v0.33.0 (2026-11-05)
## 🟠⋯ Added for End Users
- 2026-11-05 - feat | choose native AGY model families and supported efforts through Pi's usual model controls, then run an ordinary task and same-conversation follow-ups directly through AGY, without operating AGY's own TUI. Install the four AGY files and fully restart Pi (#pi-21.1)
- 2026-11-05 - feat | read AGY answers as they stream, with the complete final answer kept in history. Interrupted, cancelled and over-limit output is marked `Incomplete AGY answer` (#pi-21.7)
- 2026-11-05 - feat | inspect the commands AGY ran and the output it reported in history, including after reopening Pi. Press `Ctrl+O` to expand and collapse them (#pi-21.8)
- 2026-11-05 - feat | resume the same AGY conversation after `/reload` or restarting Pi. Sessions saved before this release still can't resume and need `/new` (#pi-21.4)

## 🟠⋯ Fixed for End Users
- 2026-11-05 - fix | keep the AGY conversation going when other extensions write to the session, such as todos, monitor watches and `/cd`. Their entries no longer end it (#pi-21.4)
- 2026-11-05 - fix | start AGY from a folder you reached through a symlink. It used to refuse to start there (#pi-21.1)

## 🟠⋯ Changed for End Users
- 2026-11-05 - change | the footer's starting, running and stopping labels for AGY are gone (#pi-21.4)

---

# 🔵⋯ v0.32.1 (2026-11-22)
## 🟠⋯ Fixed for End Users
- 2026-11-22 - fix | click, drag, scroll or move the mouse over shell-command groups in Pi 1.6.0 without Pi exiting. The groups view no longer reads a private Pi field to route the mouse, and a fault in its own routing now turns the groups off with one warning instead of exiting Pi. Header and member clicks, links and drag-copy inside groups work as before on Pi 0.85.1 and 1.6.0. Update only `rbf-shell-command-groups.ts` and fully restart Pi. Known Pi 1.6.0 gaps outside the mouse: a session reopened after a mid-command kill miscounts its group (`#pi-59`). `v0.33.0` and `v0.33.1` were cut on the separate `#pi-21` stack, not on this line (#pi-57)

---

# 🔵⋯ v0.32.0 (2026-11-02)
## 🟠⋯ Added for End Users
- 2026-11-02 - feat | choose Fast, Standard or Codex default for a Codex-harness conversation with `/fast-codex`, keep the choice across resume and branches, and see `fast` or `standard` beside the model and thinking level. Global defaults stay unchanged. Explicit choices require Codex CLI 0.166.0 or newer; requested service does not guarantee speed, and higher usage may apply. Update only the Codex adapter and fully restart Pi (#pi-54)

---

# 🔵⋯ v0.31.4 (2026-10-28)
## 🟠⋯ Fixed for End Users
- 2026-10-25 - fix | resume saved Codex conversations containing Unicode line or paragraph separators. Fully restart Pi after updating the Codex adapter (#pi-10)

---

# 🔵⋯ v0.31.3 (2026-10-23)
## 🟠⋯ Fixed for End Users
- 2026-10-23 - fix (ux) | see Codex’s reported context usage, capacity and tokens remaining in Pi’s footer. Unavailable or stale figures read `context ? (Codex)` instead of the placeholder `0.0%/1000M (auto)`. Counts follow Codex reports; Codex keeps control of compaction. Update only the Codex adapter and fully restart Pi. Verified on Pi 0.85.1 and daily Pi 1.3.0, including a real Codex update and Tom’s interactive test (#pi-10.13)

---

# 🔵⋯ v0.31.2 (2026-10-20)
## 🟠⋯ Fixed for End Users
- 2026-10-20 - fix (ux) | keep announced Codex agents behind the `agents` footer until you choose to inspect them. Click the footer or use `/agents-codex` to open the full list; announcements, updates and restored snapshots no longer add an automatic roster above the editor. Saved freshness labels and native tool/dialog behavior remain available. Update the Codex adapter and fully restart Pi. Verified on Pi 0.85.1 and daily Pi 1.3.0; candidate-specific human visual check passed (#pi-10.12)

---

# 🔵⋯ v0.31.1 (2026-10-20)
## 🟠⋯ Added for End Users
- 2026-10-20 - feat | see announced Codex agents, their supplied assignments and last reported statuses in Pi. Open the full list from the agents footer or `/agents-codex`; saved branch snapshots read Last recorded until fresh evidence arrives. On supported direct Ghostty/cmux/Kitty terminals, the footer shows a hand pointer. Install the matching Codex adapter and fully restart Pi; individual child conversations and controls remain deferred. Preserves the v0.31.0 MCP/shell display (#pi-10.11)

---

# 🔵⋯ v0.31.0 (2026-10-20)
## 🟠⋯ Added for End Users
- 2026-10-20 - feat | see adjacent MCP/app calls and shell commands in one compact summary, with each recorded service’s name, call count and status. Expand to inspect the original calls; click an expanded member to close the whole group. Supplied friendly names are retained, with exact server/tool fallback for older records. Supported native MCP and Codex rows group; unsupported owners/renderers keep native rows. Update the grouping view and Codex adapter with their matching identity helper, then fully restart Pi. Verified on Pi 0.85.1 and daily Pi 1.3.0; all four human checks passed (#pi-52)

---

# 🔵⋯ v0.30.2 (2026-10-08)
## 🟠⋯ Fixed for End Users
- 2026-10-08 - fix (ux) | select visually wrapped transcript text and copy its original logical lines, without extra newlines or continuation indentation. Genuine line breaks, blank lines and selected source spaces remain. Supported fullscreen text, code and ordinary paragraphs use source-backed copying; unsupported renderers keep native copying. Install the copy extension with its matching path-label, clean-code and tool-indent files, then fully restart Pi. Verified on Pi 0.85.1 and 1.0.4; both physical clipboard checks passed, with leading spaces on the first multiline-control line explicitly accepted by Tom (#pi-50)

---

# 🔵⋯ v0.30.1 (2026-10-08)
## 🟠⋯ Improved for End Users
- 2026-10-08 - improve (ux) | collapse the whole shell group where you are reading: in fullscreen, one plain click on any expanded command or output immediately closes every member back to the count header. Header toggling and Ctrl+O remain available; drag selection and copy remain usable. Double/triple-click word/line selection inside a group is deliberately unavailable. Update only `rbf-shell-command-groups.ts` when the v0.27.0 execution owners are already installed, then restart Pi. Commands, results, task controls and saved history are unchanged. Verified on Pi 0.85.1 and 1.0.4; ordinary collapse and drag/copy passed human use. Remaining human checks were waived by Tomek; a test-only link fixture failed and does not establish native-link preservation in normal bash output (#pi-42.2)

---

# 🔵⋯ v0.30.0 (2026-10-08)
## 🟠⋯ Added for End Users
- 2026-10-08 - feat | use `/effort` as an alias for `/thinking`: bare `/effort` opens Pi's native thinking selector, and `/effort <level>` uses its native validation and session settings. Install `rbf-effort.ts`, then restart Pi or use `/reload`. A later custom editor replacement can disable the alias; use `/thinking` when its fallback notice appears. Verified on Pi 0.85.1 and 1.0.4, with human verification passed (#pi-51)

---

# 🔵⋯ v0.29.0 (2026-10-07)
## 🟠⋯ Improved for End Users
- 2026-10-07 - feat (ux) | see only user messages with `/rewind`: the native session tree opens with user messages first, so earlier prompts are visible without changing filters. Ctrl+U toggles the native user filter and Ctrl+O cycles filters; `/tree` keeps its configured filter. Native navigation and summary prompts remain available, and opening or cancelling saves no filter preference. Restart Pi after installation to replace the older rewind wrapper. Verified on Pi 0.85.1 and 1.0.4 (#pi-47)

---

# 🔵⋯ v0.28.0 (2026-10-07)
## 🟠⋯ Added for End Users
- 2026-10-07 - feat | have my Pi agent pick up a message or event meant for it after its turn has ended, without me prompting it: the agent arms a shell command with `monitor`, and each line it prints starts a turn or arrives mid-turn; `task_stop` stops it; `/monitors` lists and stops watches, and the footer shows how many run, as `1 watch`. Watches stop at their deadline, on a flood, and when Pi reloads, and the agent is told each time. `/cd` is refused while a watch runs. Not in a `--sandbox` session, and not for a `codex-harness` model (#pi-44.1)

---

# 🔵⋯ v0.27.0 (2026-10-06)
## 🟠⋯ Added for End Users
- 2026-10-06 - feat | scan agent shell activity as a command count and expand to inspect commands: shell commands an agent runs one after another now show as one line, such as `▸ ran 3 shell commands · 1 failed`, instead of a row per command. Click the line in fullscreen, or press Ctrl+O in either mode, to see the same command rows and results as before. The line names what needs attention while closed: `running`, `background` with its Task ID, `failed`, `cancelled`, `not run`. Covers Pi's own bash and Codex commands run through Pi. After you quit and reopen a session the groups read `status unknown`, because Pi no longer holds proof of how each command ended. A click on a command inside an open group does nothing, so links and text selection work as before. Needs three files installed together and a Pi restart. Unchanged: sandbox sessions, `!` and `!!` commands, nested calls, what runs and what is saved. Not yet run: `/rewind`, compaction, leaving a branch while a command runs, a sandbox session with running commands, light and monochrome themes, and telling a sub-agent's count from its parent's (#pi-42)

---

# 🔵⋯ v0.26.0 (2026-10-05)
## 🟠⋯ Added for End Users
- 2026-10-05 - feat (ux) | see how long ago I sent my last message in the status bar: the footer's token row now starts with `💬` and the age of your last message, as `💬 <1m` for the first minute, then minutes, hours and days. It updates once a minute and counts time away after a resume. A message you queue while Pi works keeps the earlier age on screen until Pi delivers it, then shows its own age with the wait included. `💬 ?` means the message's time could not be read. The cue hides when the token row has no room for it. Needs a full Pi restart to load; a Pi that was already running shows no cue and warns once to restart. Not yet run: opposite-order delivery of two queued messages, native dequeue, input held during compaction, and a Codex conversation (#pi-43)

---

# 🔵⋯ v0.25.0 (2026-10-05)
## 🟠⋯ Added for End Users
- 2026-10-05 - feat (ux) | tell at a glance which lines belong to which tool call or `!` command: the lines under a header hang 3 columns in, with one dim `└` on the first line. Covers shell, read, write and edit rows, Codex rows, and `!` rows, collapsed and expanded. Clicks and Ctrl+O work as before. Needs a full Pi restart to load. Known limit: a row that changes on every draw and holds non-ASCII lines costs 14 to 21 ms more per draw at 1,000 expanded lines

---

# 🔵⋯ v0.24.0 (2026-10-05)
## 🟠⋯ Added for End Users
- 2026-10-05 - feat | use `/cd` to change the active session's working directory: `/cd <path>` moves the running conversation to another directory without restarting Pi. The conversation, its session ID, the selected branch point, model and thinking level stay; from the next prompt the agent's tools, your `!` shell, the project rules and the footer use the new directory, and the conversation reopens there. Bare `/cd` shows the current directory. `/cd` refuses while a response, compaction, background task or `!` command is running and puts the typed command back in the editor. Not yet for Codex conversations, which are refused with a message; sandboxed and `--no-session` sessions can't move. The previous session file goes to the Trash. If a switch fails, Pi stops with the conversation intact and prints the command that reopens it

---

# 🔵⋯ v0.23.2 (2026-10-05)
## 🟠⋯ Fixed for End Users
- 2026-10-05 - fix (ux) | choose a thinking level in Pi and have Codex use that level: a Codex model now offers only the levels Codex can run (`low`, `medium`, `high`, and `xhigh` or `max` where the model supports them); `off` and `minimal` are no longer offered, and a saved `off` or `minimal` shows as the lowest supported level. Every Codex turn runs at the level Pi shows. Known limits: right after installing and `/reload`, a session still showing `off` gets one refused turn with `This thinking level is not available for this Codex model. Your message was not sent. Choose a level with /thinking, then send again.`; and Pi's thinking menu still describes levels with token budgets that do not apply to Codex (#pi-10.7)

---

# 🔵⋯ v0.23.1 (2026-10-05)
## 🟠⋯ Fixed for End Users
- 2026-10-05 - fix (ux) | stop Codex mid-turn and continue the same conversation: after Escape on a first or later turn, the next prompt starts exactly one new turn on the same verified Codex thread, also after reopening the branch; the stopped prompt is not replayed and no `/fork` or `/new` is needed. Failed, still-running, or unreadable Codex history still refuses the prompt. Known limits, fix planned as `pi-10.8`: a prompt sent before Codex has ended the stopped turn joins that turn and ends aborted (send it again), and a stopped turn that actually completed can be remembered on a sibling branch you move to. Stopping a command row still shows `This operation was aborted` (#pi-10.6)

---

# 🔵⋯ v0.23.0 (2026-10-04)
## 🟠⋯ Added for End Users
- 2026-10-04 - feat (ux) | select question-form answers with the mouse: click numbered choices, C or W without submitting; hover highlights temporarily and clears when the pointer leaves. Choices wrap in narrow panes, Write-in focuses immediately, notes survive switching, and Enter still submits (#pi-40.1)

---

# 🔵⋯ v0.22.0 (2026-10-04)
## 🟠⋯ Added for End Users
- 2026-10-04 - feat (ux) | read file references within the pane width while keeping filenames visible: long paths shorten in the middle and refit on resize; file links, `/copy`, and `/tree` keep the original targets and text. Commands, file contents, and approval text stay literal (#pi-39.1)

---

# 🔵⋯ v0.21.12 (2026-09-28)
## 🟠⋯ Added for End Users
- 2026-09-28 - feat (ux) | compact context in a bound Codex conversation with `/compact` without touching Pi's transcript: Pi intercepts `/compact` on `codex-harness` models before its native short-session guard, verifies the recorded branch against Codex history, and routes compaction directly to the bound Codex thread; instructions with `/compact` are safely rejected with the command preserved in the editor; ordinary prompts require Codex CLI >= 0.157.1 and fail closed when history cannot verify the branch (#pi-10.5) [@pi]

---

# 🔵⋯ v0.21.11 (2026-09-27)
## 🟠⋯ Fixed for End Users
- 2026-09-27 - fix (ux) | keep the footer, tool-row presentation, read cleanup, and fresh cache cues working after `/resume` or `/reload`; expired cache state stays out of the new module (#pi-34) [@pi]

---

# 🔵⋯ v0.21.10 (2026-09-27)
## 🟠⋯ Fixed for End Users
- 2026-09-27 - fix (ux) | edit question-form Write-in answers and optional notes with familiar Pi editor keys, insert a line with `Ctrl+J`, move through wrapped rows with Up, and submit only with Enter (#pi-36) [@pi]

---

# 🔵⋯ v0.21.9 (2026-09-27)
## 🟠⋯ Fixed for End Users
- 2026-09-26 - fix (ux) | reach the question form's final Write-in choice with `W` regardless of how many numbered answers were offered; `C` and the offered number keys keep their meanings (#pi-19.7) [@pi]

---

# 🔵⋯ v0.21.8 (2026-09-26)
## 🟠⋯ Fixed for End Users
- 2026-09-26 - fix (ux) | the question form's Write-in chip is now the last choice, after the canned `/convo-is-very-best` response — before, Write-in sat fourth and the canned response could not be reached with `→` at all, because arrowing onto Write-in jumped focus into its answer field; numeric and `C` shortcuts, focus rules, and submitted text are unchanged (#pi-19.5) [@pi]

---

# 🔵⋯ v0.21.7 (2026-09-26)
## 🟠⋯ 🔒 Security Fixes for End Users
- 2026-09-26 - fix | pasted terminal control characters no longer reach the terminal through the question form before submission; normal text, internal blank lines, and the submitted answer remain intact (#pi-19.4) [@pi]

---

# 🔵⋯ v0.21.6 (2026-09-23)
## 🟠⋯ Fixed for End Users
- 2026-09-23 - fix | pasting into the question form's write-in or notes field now works: the custom form silently dropped the terminal's bracketed-paste event before, so a paste had no effect at all; pasted text now inserts at the cursor, CRLF and lone CR normalize to newlines, internal blank lines survive to the submitted answer, and pasting while the option chips have focus moves focus into the answer field (#pi-19.4) [@pi]

---

# 🔵⋯ v0.21.5 (2026-09-23)
## 🟠⋯ Fixed for End Users
- 2026-09-23 - fix (ux) | long write-in answers in the question form no longer overflow the terminal pane — or crash it outright at widths under 74 columns: the form now wraps label and answer word-wise inside the border (like Pi's own editor), the cursor stays at its logical position across wraps and resizes, chips and hints clip at the right edge instead of throwing, and the submitted answer arrives byte-exact (#pi-19.3) [@pi]

---

# 🔵⋯ v0.21.4 (2026-09-15)
v0.21.3 was not cut: it is reserved for `#pi-11.2`, whose human lane is still pending.
## 🟠⋯ Added for End Users
- 2026-09-14 - feat (codex) | see every tool Codex calls as a Pi row: MCP servers, app connectors, and the code kernel that computer use runs through (the row shows Codex's title for the call and the JavaScript it wrote) draw like Pi's own tool rows, with the result behind Ctrl+O; when Codex wants to use an app on your Mac for the first time, Pi asks you in its own dialog with Codex's words, so computer use works through Pi (before this it was refused without a word); when Codex hands work to a sub-agent, that agent's commands, edits, and tool calls are rows prefixed with its name when Codex sends one (a code-mode model such as gpt-5.6-luna sends none, so those rows are untagged), its approvals ask you in Pi's dialog with the same prefix, and Escape ends the agent's turn along with yours (a command that was already running finishes on its own, as it always has) (#pi-10)

## 🟠⋯ Fixed for End Users
- 2026-09-15 - fix (codex) | a sub-agent spawned by a code-mode model (gpt-5.6-luna and -sol run `spawn_agent` inside their `exec` script) is announced only through the `collabAgentToolCall` item, which Pi did not read, so the agent's approvals were declined with the old notice and the agent gave up; Pi now admits every thread that item names and retires it when the item reports it done (#pi-10)
- 2026-09-14 - fix (ux) | a Codex row cut by Escape reads `Cancelled; command still running in Codex` instead of `Command aborted` (the command was never killed, in v0.21.1 either), Pi tells you once when such a command finishes, and a Codex MCP server that fails to start is named once in a notice (#pi-10)

---

# 🔵⋯ v0.21.2 (2026-09-14)
## 🟠⋯ Fixed for End Users
- 2026-09-14 - fix (ux) | see the provider on the model status line, like the footer: after `/model`, a picker pick, or a Ctrl+P model cycle, the status line reads `Model: (<provider>) <id>` / `Switched to (<provider>) <name>` whenever more than one provider is configured (#pi-31)

---

# 🔵⋯ v0.21.1 (2026-09-14)
## 🟠⋯ Added for End Users
- 2026-09-14 - feat (codex) | use Pi's normal conversation controls with Codex: every command and file change Codex runs is a Pi tool row you can expand, drawn like Pi's own bash and edit rows; when Codex asks before running something, answer Yes, Yes for this session, or No (which stops the turn so you can say what to do instead) in Pi's own dialog, and answer its clarifying questions the same way; fork or navigate the session and each branch keeps its own Codex memory; type while Codex works and it steers the running turn; paste an image on an image-capable Codex model (#pi-10)

## 🟠⋯ Fixed for End Users
- 2026-09-14 - fix (codex) | Escape cancels a Codex turn at once instead of after a 3 s wait and a restart (#pi-10)

---

# 🔵⋯ v0.21.0 (2026-09-13)
## 🟠⋯ Added for End Users
- 2026-09-13 - feat (codex) | use Codex's full agent harness through one Pi conversation: pick a `codex-…` model and effort in Pi's picker, see each command in the working line, keep the activity as thinking, watch the answer stream, Escape to cancel, and continue the same thread after reopening (#pi-10)

---

# 🔵⋯ v0.20.0 (2026-09-11)
## 🟠⋯ Added for End Users
- 2026-09-11 - feat (ux) | track session progress with todos (#pi-24)

---

# 🔵⋯ v0.19.0 (2026-09-10)
## 🟠⋯ Added for End Users
- 2026-09-10 - feat (ux) | see and cancel shell commands running in the background (#pi-29)

---

# 🔵⋯ v0.18.0 (2026-09-10)
## 🟠⋯ Added for End Users
- 2026-09-10 - feat (ux) | make command mode (i.e. using ! prefix) look different from input mode (#pi-28)

---

# 🔵⋯ v0.17.0 (2026-09-10)
## 🟠⋯ Added for End Users
- 2026-09-10 - feat | use /rename to name or rename the current Pi session (#pi-27)

---

# 🔵⋯ v0.16.0 (2026-09-10)
## 🟠⋯ Added for End Users
- 2026-09-10 - feat (ux) | use /rewind as an alias for /tree to navigate session branches (#pi-20)

---

# 🔵⋯ v0.15.0 (2026-09-10)
## 🟠⋯ Added for End Users
- 2026-09-10 - feat (ux) | use form to select answer to question (#pi-19)

---

# 🔵⋯ v0.14.1 (2026-09-10)
## 🟠⋯ Added for End Users
- 2026-09-10 - feat (ux) | support text objects ciw, diw, caw, daw (#pi-18.1)

---

# 🔵⋯ v0.14.0 (2026-09-10)
## 🟠⋯ Added for End Users
- 2026-09-10 - feat (ux) | use vim motions in input box (#pi-18)

---

# 🔵⋯ v0.13.0 (2026-09-10)
## 🟠⋯ Added for End Users
- 2026-09-10 - feat (ux) | see skills and slash commands standout in prompt as I type (#pi-14)

---

# 🔵⋯ v0.12.0 (2026-09-10)
## 🟠⋯ Added for End Users
- 2026-09-10 - feat (ux) | place the prompt cursor where I click in the prompt editor (#pi-7)

---

# 🔵⋯ v0.11.1 (2026-09-10)
## 🟠⋯ Added for End Users
- 2026-09-10 - fix (ux) | support CleanShot screenshot clipboard pastes with [Image #1] chip and multimodal delivery (#pi-3.1)

---

# 🔵⋯ v0.11.0 (2026-09-09)
## 🟠⋯ Added for End Users
- 2026-09-09 - feat (ux) | see short text (i.e. "Image 1") for pasted images instead of image path (#pi-3)

---

# 🔵⋯ v0.10.0 (2026-09-09)
## 🟠⋯ Added for End Users
- 2026-09-09 - feat (ux) | see on my status line what I see in claude code (#pi-17)

---

# 🔵⋯ v0.9.0 (2026-09-09)
## 🟠⋯ Added for End Users
- 2026-09-09 - feat | see when prompt cache reuse is no longer guaranteed (#pi-15.1)

---

# 🔵⋯ v0.8.0 (2026-09-09)
## 🟠⋯ Added for End Users
- 2026-09-09 - feat (ux) | see skills loaded blend into background (not stand out) (#pi-4)

---

# 🔵⋯ v0.7.0 (2026-09-09)
## 🟠⋯ Added for End Users
- 2026-09-09 - feat | use /clear to start a new chat (#pi-16)

---

# 🔵⋯ v0.6.0 (2026-09-09)
## 🟠⋯ Added for End Users
- 2026-09-09 - feat (ux) | see read file output and code blocks without markdown code fences and without extra blank line (#pi-11)
- 2026-09-09 - feat (ux) | syntax highlighting for TOML keys in teal and section headers in purple matching Claude Code (#pi-11)
- 2026-09-09 - fix (ux) | full-width pink/green diff background tinting with zero-dependency LCS word diff (#pi-6)

---

# 🔵⋯ v0.5.0 (2026-09-09)
## 🟠⋯ Added for End Users
- 2026-09-09 - feat (ux) | see only the first few lines of each edit at a glance, blend into background instead of standout (#pi-6)

---

# 🔵⋯ v0.4.0 (2026-09-09)
## 🟠⋯ Added for End Users
- 2026-09-09 - feat (ux) | see tools calls blend into background (not standout) in collapsed state (#pi-2.1)

---

# 🔵⋯ v0.3.0 (2026-09-09)
## 🟠⋯ Added for End Users
- 2026-09-09 - feat (ux) | see less vertical padding on my previous messages (#pi-1)

---

# 🔵⋯ v0.2.0 (2026-09-09)
## 🟠⋯ Added for End Users
- 2026-09-09 - feat | use /exit to quit pi (#pi-9)

---

# 🔵⋯ v0.1.0 (2026-09-08)
## 🟠⋯ Added for End Users
- 2026-09-08 - feat | set aside my current prompt and restore it intact (#pi-5)
