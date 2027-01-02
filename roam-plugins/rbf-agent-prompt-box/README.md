---
title: rbf-agent-prompt-box, your own agent prompt box in Pi Roam
---

# 🔵⋯ Your agent prompt box in Pi Roam
You write to your agents in a box that's one line tall until you write more. Everything Roam's own box does still works: this plugin adds parts around it and restyles it, and copies none of it.
- **`/` anywhere in a message** lists your skills. ↵ picks one, and it reads as a blue word in your sentence
- **Pictures you attach** stand above your words, each with a number. "Image 1" stands in your sentence, right where you pasted it, and in the sent message too
- **While an agent works,** the words under the box say what each key does: ↵ sends at its next step, ⌥↵ when it's done
- **How full a chat is** stands under the box as a small ring. It's full where the agent shortens the chat by itself, and violet from 80%. Point at it for the number. Press it for the tokens, and the cache where Roam draws it
- **What a chat cost** stands there only for models you pay by use. Your own settings → *Context and cost* switches the ring and the cost for each model
- **Where a chat works** stands at the left under the box, as a button: "shop · euro-prices", the repo and the worktree. Press it for the chat's card. Your chat list (`rbf-chat-list`) draws that card and gives the button its words, so without one that offers the card there's no button, and Roam's computer icon stands there as before
- **Stop an agent** with Escape, wherever your cursor is in its chat, or with *Stop*, which stays beside *Send* while you write. What you wrote stays
- **The +** adds a file, and so does ⌘U. *Feature* is there, and says "Coming soon"
- **`/compact`** is listed at the start of a message, as in Roam, and reads as a violet word there. Your skills are blue

## 🟠⋯ Install
1. From the `pi-rbf` folder, run:
   ```bash
   bash roam-plugins/rbf-agent-prompt-box/install.sh
   ```
   It copies 23 files to `~/.config/pi/plugins/ahead-rbf-agent-prompt-box/`. It downloads nothing, and leaves other plugins alone
2. In Pi Roam: Settings → **Plugins** → **Apply**
3. Open any chat. The box is one line tall, and says "/ for skills, @ to mention"

## 🟠⋯ Good to know
- **A chat's folder or machine** changes with the computer icon under the box, or with "Change location…" in ⌘K. The icon goes once your chat list's card changes both. If the card can't say where a chat works within 2 seconds, the icon is back
- **In a narrow window** things leave the line under the box one at a time: the repo, the cost, the ring, then the model and the computer icon. From 80% the model goes before the ring. Last the button's name shortens. Beside the two send keys only the button stays. This counts only while the button is there
- **A message that ends in one word after a `/`,** like "put it in /etc" or "look in /tmp": when any skill matches that word, ↵ picks the skill, and sends nothing. With many skills, most single words match one. Press Escape first, or write `/etc/`, or send with ⌥↵
- **Escape does its other jobs first:** it closes an open list, a menu, a picture or a button's tooltip, and the next one stops the agent. On a question card it leaves the field you're in, and keeps what you wrote there. In a terminal, a page or a field outside the chat, it does what it did before. You can change the key in Roam's own keys editor: it's called "Stop the agent"
- **An agent gets the first 4 pictures of a message:** PNG, JPEG, GIF or WebP, up to 20 MB each. Any other stays a name, and from the fifth on a line under the pictures says so. On the start screen, a picture is gone after a reload, as in Roam alone
- **The cost is the whole session's, at list prices.** After you change from a subscription to a model you pay by use, it also counts what the subscription paid
- **Codex says only "75K used",** because it tells Roam a chat holds a billion tokens, so nobody knows how full it is
- **No ring right after AGY shortened a chat.** AGY says the new size with its next answer
- **Your switches stay** when you take the plugin out, and count again when it's back in
- **Prompt templates** aren't listed under `/`. One you type by hand still works
- **Deleting into a skill** turns `/check-prices` into `@check-prices`, and so does copying it from a sent message. Roam writes that `@` itself
- **Quoting an answer** is still Roam's own way

## 🟠⋯ Take it out
```bash
bash roam-plugins/rbf-agent-prompt-box/install.sh --remove
```
Then press **Apply**. Roam's own box is back at once, with what you were writing in it.

An installed file that's different from this repo's, such as one you changed, is copied to `~/.config/pi/plugins-backup/` first, here and at each install. The script prints where.

## 🟠⋯ When it fails
- **The Plugins page says "No changes pending", with no Apply** → Roam didn't notice the change. This does the same, without a restart:
  ```bash
  R="/Applications/Pi Roam.app/Contents/Resources/runtime"; "$R/node/bin/node" "$R/pi-roam/node_modules/@earendil-works/pi-roam/dist/pi-roam.js" apply
  ```
- **`/` lists none of your skills, and Settings → Skills says "The skills couldn't be read."** → look for a link that points to itself in `~/.agents/skills`. Roam gives up on all of them at one such link: `find ~/.agents/skills -type l ! -exec test -e {} \; -print`
- **The box looks as before** → press **Apply** again. Still the same → `bash roam-plugins/rbf-agent-prompt-box/install.sh --check` says what's wrong
- **`/` lists no skills in the middle of a sentence** → the folder has to be named `ahead-rbf-agent-prompt-box`. Roam keeps the first plugin for a character by folder name, and its own only work at the start of a message. Run `install.sh` again
- **The box is broken after Roam updated** → take it out, as above

## 🟠⋯ After Pi Roam updates
Tell an agent "Roam updated, check my agent prompt box". The agent runs these, in this order:
1. `install.sh --check`. It names the new version
2. `test.sh "10 leans on"`, before anyone trusts the box. It fails when Roam moved a part we lean on, or added a `/` command that ours would hide without a word
3. `test.sh`, whole. Only when it passes, change `TESTED_ROAM` in `install.sh` and the line below
4. Something fails → take the box out, then fix it

<!-- Keep in sync with TESTED_ROAM in install.sh. -->
Last tested with Roam 1.12.0 (202612251826).

### 🟣⋯ What it leans on in Roam without a promise
Scenario 10 checks each of these:
- The first part of `[data-composer-field]` holds the words, and its last `div` holds the buttons
- Roam gives up on Enter while the words carry `data-popup-open`. `enter.ts` lifts that mark for one key press when the list has nothing to pick
- The words name the open list in `aria-controls`
- `data-attach-drop` is around a whole chat, its messages and its box. `stop.tsx` and `pictures.tsx` need it to tell this chat from others
- For the pictures: `data-row-key` is `e:` and the entry's number, `data-chip-id`, `data-chip-kind`, `data-upload`, `data-mention-unavailable`, `data-file-chip`, and files he attached land in `…/Pi/uploads/<chat>/`. When one changes, names show again
- For the ring: `data-composer-figures`, `data-figure`, `data-figure-value`, and the meter's `aria-valuenow`. When one of them is gone, Roam's own line is back, with its colors and numbers. Roam's defaults for shortening a chat, 16,384 and 32,768 tokens before the model's end and never the newest 20,000: "17 where it compacts" checks the first two. From AGY's plugin `data-agy-context` and `data-agy-compacts`
- For the button: `data-composer` is around the line and its box, `data-popup-open` stands on a button whose list is open, and `data-error-line` on why Roam refused a move. The chat list and this plugin share the name `rbf.chat-list.where-card`, and the types in `where.tsx`. A change that breaks those gets a new name, because one plugin can be newer than the other
- Roam has two entries of its own under `/`: `pi.prompt.templates` and `pi.transcript.commands`. Ours takes their place, so the page's console reports exactly two conflicts, which nobody sees in Roam itself. They're no fault: `chord page: composer part pi.prompt.templates triggers on "/" as rbf.agent-prompt-box.skills does, otherwise`, and the same for `pi.transcript.commands`

## 🟠⋯ Work on the plugin
```bash
bash roam-plugins/rbf-agent-prompt-box/test.sh             # every scenario, about 4 minutes
bash roam-plugins/rbf-agent-prompt-box/test.sh "5 enter"   # the scenarios whose name starts so
bash roam-plugins/rbf-agent-prompt-box/test.sh types       # typecheck against the installed Roam's types
SHOTS=<folder> bash roam-plugins/rbf-agent-prompt-box/test.sh "9 look"   # keeps pictures
```
Each scenario runs in Chrome's engine and in Apple's, which Roam's Mac app uses. They run in a throwaway Pi Roam with a stand-in agent: no real model, and nothing of your own Roam is touched.
- `web.tsx` — the +, the two keys, the line under the box, `/compact`, and where a list stands
- `enter.ts` — what Enter does while the `/` list is open
- `stop.tsx` — Escape and *Stop*. The stop itself is Roam's own
- `pictures.tsx` — the pictures above the words and in sent messages. `picture-rules.ts` says which ones an agent gets, and their numbers. `small-picture.ts` draws them small
- `where.tsx` — the button that says where the chat works, and the types it shares with the chat list. `fit.ts` measures what has room on the line
- `working.ts` — whether the agent works
- `safe.tsx` — keeps an error in one part away from the box
- `icons.tsx` — the + and its menu's icons, the × and the two in your words, from Hugeicons (MIT, `LICENSE-hugeicons.md`)
- `plugin.ts` — every word you read
- `web.module.css` — the look. Its values come from the design language, and `9 look` compares each with that file on rb-drive
