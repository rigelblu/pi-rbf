---
title: rbf-agy, AGY in Pi Roam
---

# 🔵⋯ AGY in Pi Roam

This plugin adds AGY, Google's Antigravity CLI, to Pi Roam as a model provider. You pick one of AGY's Gemini or Claude models and chat, and AGY does the work in the session's folder with its own tools.

- You see each command AGY runs, with its output
- When AGY asks before it runs something, you answer in the chat or in the Inbox
- When AGY asks you a question, you pick an option or write your own answer, in the chat or in the Inbox, and AGY carries on with it
- Only your own messages go to AGY. A command like `/goal`, and other people's messages are refused, and the chat says why
- When AGY hands work to subagents, you see how many are at work, and their names, above the text box
- Under the text box you see how full AGY's context is, by AGY's own count
- A picture you paste, drop, attach or name with `@` goes to AGY with your message
- A file you name with `@` goes to AGY as its path, as in Pi. AGY opens it itself

It runs on a Mac, and only in sessions that work on that Mac.

## 🟠⋯ Install

1. Check that AGY works:

   ```bash
   ~/.local/bin/agy models
   ```

   It prints a list of models. If it asks you to sign in, run `agy` in a terminal, sign in, and try again. If your AGY is somewhere else, first change `AGY_EXECUTABLE` in `extensions/lib/agy-native.ts`
2. Install the plugin, from the `pi-rbf` folder:

   ```bash
   bash roam-plugins/rbf-agy/install.sh
   ```

   It copies the plugin to `~/.config/pi/plugins/rbf-agy/`. Each file's line starts with `ok`, and the last line starts with `Installed in`
3. Open Roam. If it was open, press the gear, then **Plugins**, then **Apply**
4. Add AGY once:
   - **On a new Roam:** under *Pick a model provider*, press **All model providers**, then **Antigravity (harness)**, then **Continue**. Roam then suggests Claude Opus 5.5 for new sessions. Pick another there if you'd rather start with Gemini
   - **On a Roam you already use:** go to **Home**, press **Models**, then **Add provider**, then **Antigravity (harness)**. Then look at **Session defaults** on that page: Roam may have picked an AGY model for new sessions

A model that runs through AGY has `(AGY)` or `(Antigravity (harness))` behind its name. Claude and Gemini models without it come from another provider.

**It works when** Roam shows how many models AGY has, and a message to one of them gets an answer. That message counts toward your AGY plan.

## 🟠⋯ When one kind of model runs out

AGY counts its Gemini models and its Claude models apart. `~/.local/bin/agy usage` shows what's left of each, and sends no message. When one is empty, pick a model of the other kind, in the same chat if you like. AGY's Claude models use your AGY plan, not your Claude subscription, and by [Google's terms](https://antigravity.google/terms) [Anthropic's commercial terms](https://www.anthropic.com/legal/commercial-terms) apply to them.

## 🟠⋯ Choose whether AGY asks first

AGY decides this itself, from `toolPermission` in `~/.gemini/antigravity-cli/settings.json`. AGY in Pi uses the same setting.

- `request-review`: AGY asks, and you get a card with **Decline** and **Allow**
- `always-proceed`: AGY runs everything without asking, and you never get a card

## 🟠⋯ Answer AGY's questions

The question shows as a card. Pick an option, add a note if you like, and press **Send**. For an answer of your own, write it in the field. AGY gets both, the note marked as one, and goes on in the same turn.

- **Check it first:** AGY runs `/convo-is-very-best` on its own pick, then asks you again. What you've written goes along. It isn't there for a question AGY gives no field, such as a yes or no
- **Ask me in the chat:** AGY lists the question as text and ends its turn. Your next message answers it. It's off while there are words in the field, because they'd be lost
- **A question waits** until you answer it, or AGY's turn ends. A message you send meanwhile waits too
- **A question Roam can't show** (a rule it can't check, such as a pattern, or a 9th question at once) goes to the chat

## 🟠⋯ Show AGY a picture

AGY gets the picture and its path, so it can look at it and also use the file. It's sent once, with its message.

- **Up to four pictures in a message:** PNG, JPEG, GIF or WebP, up to 20 MB each. That's Roam's limit. Messages that go to AGY together share AGY's own limit of 30 MB
- **A picture that stays behind** is named in the chat, under your message, with the reason. AGY reads that it isn't attached, and still gets its path
- **A large picture** is shrunk by Roam to 2000 pixels at most. AGY is told by how much, so it can map a position back to the file

## 🟠⋯ See AGY's subagents

`2 subagents running · File Reader, Version Checker` stands above the text box from the moment AGY sent them until its turn ends. Each one also has a row in the chat, `Sent subagent`. Open it to read what AGY gave it to do.

- **AGY doesn't say when one is done.** So the row never says finished, and the count can still name one that is
- **No count doesn't always mean none is at work.** When AGY went on by itself after its turn, the count goes after 3 quiet seconds
- **`Didn't send subagent`:** you said no, or AGY couldn't. The row says which
- **While the page has lost Roam,** there's no count

## 🟠⋯ See how full AGY's context is

The bar under the text box says how many tokens AGY holds, and where AGY shortens the chat: `29K/512K`. It changes after each of AGY's steps, and it's there again when you open the chat later. Click it for the same in words. Like Roam's bar for other models, it turns yellow at 80% and red at 95%.

- **Where the second number comes from:** AGY doesn't tell it to Roam, so you do, with `agyCompactAt` in `~/.pi/agent/settings.json`. AGY in Pi uses the same line ([how to set it](../../extensions/README.md#-rbf-agy)). A change shows with AGY's next count. A project's own `.pi/settings.json` doesn't count here. Without the line, or when the model holds less than that, it's all that the model can hold, as AGY says
- **You see Roam's own number,** a guess from the chat's text, before AGY's first answer, and while you've picked another company's model. Also where AGY can't go on: another model has answered, AGY couldn't start or isn't signed in, or its last turn was cut off
- **After AGY shortened a chat while Roam was closed,** the old number shows until its next step
- **After `/compact`** the first number is `–` until AGY's next step

## 🟠⋯ Shorten a long AGY chat

Send `/compact` before you switch AGY's effort or model in a long chat. After a switch AGY reads the whole chat again, and a shorter one costs less. AGY sums up what it holds and goes on in the same chat. Your messages all stay as they are.

- **It pays off past about 200K tokens.** A smaller chat shrinks little. Past 200K it took AGY about 20 seconds, and up to two minutes near 500K
- **Sent while AGY works,** it waits until AGY is done. **Cancel** in the chat takes it back, or stops it
- **A message you send meanwhile** goes to AGY right after
- **Words after `/compact`** don't work: AGY takes none
- **It runs on the model and effort of AGY's last answer,** also when you've picked another one already. There AGY reads most of the chat from its cache
- **Other companies' models** still get the whole chat, and keep Roam's own `/compact`
- **`AGY didn't confirm the compaction`:** nobody can know whether AGY finished it. It isn't sent again by itself

## 🟠⋯ Write to AGY while it works

AGY gets your message between two of its steps and goes on in the same turn, also while it's quiet, for example because its subagents work. Your message still waits while AGY is in the middle of a step, before AGY has said or done anything in the turn, and while another message of yours waits for after the turn. Pick another company's model meanwhile, and AGY is stopped at once.

## 🟠⋯ Stop AGY
Press **Escape** with the cursor in the text box, or press **Stop**. For now, Roam needs the text box to be empty for both: with anything typed, even a space, Escape does nothing and **Send** takes Stop's place.

## 🟠⋯ When it fails

- **Antigravity (harness) isn't in the list** → press the gear, then **Plugins**. Under *Plugins not loaded* it says why `rbf.agy` didn't load
- **AGY has no models** → press the gear, then **Model provider**, then **Antigravity (harness)**. It says why, for example that AGY isn't signed in. Fix that, then press **Refresh models** there
- **A message wasn't sent** → the red line under it says why, and what to do
- **The chat says that earlier AGY work has an unknown outcome** → AGY or Roam was cut off in the middle of a task. Check what changed and what still runs, then start a new session. This chat sends AGY nothing more, so no work is done twice
- **Roam was updated and the plugin stopped loading** → take the plugin out, and use AGY in Pi meanwhile

## 🟠⋯ After Roam or AGY updates

```bash
bash roam-plugins/rbf-agy/install.sh --check
```

It changes nothing. It names each installed file that differs from this repo, and says when your Roam or AGY isn't the version the plugin was last tested with. If only a version differs, run the tests (below).

Last tested with Roam 1.12.0 (202612251826) and AGY 1.6.3.

## 🟠⋯ Take it out

```bash
bash roam-plugins/rbf-agy/install.sh --remove
```

If Roam is open, press the gear, then **Plugins**, then **Apply**.

- Your sessions stay, with AGY's text and steps. A step then reads `Used agy_step`
- The plugin's own lines, such as why a message wasn't sent, are hidden until you put it back

## 🟠⋯ Count your messages

```bash
bash roam-plugins/rbf-agy/count.sh 2026-12-14 2026-12-20
```

It prints how many messages you sent AGY on each of those days, in Roam and in Pi. It prints no message, and changes nothing. A `?` means that it couldn't look there, and it says why.

## 🟠⋯ Work on the plugin

```bash
bash roam-plugins/rbf-agy/test.sh                    # every test, in about a minute and a half
bash roam-plugins/rbf-agy/test.sh "1 first screen"   # the tests whose name starts so
bash roam-plugins/rbf-agy/test.sh types              # the typecheck
```

The tests need Pi Roam in `/Applications`, this repo's packages (`bun install`), and Playwright's headless Chromium (`npx playwright install chromium-headless-shell`). Most start a Roam of their own in a throwaway home folder, and all use a scripted AGY, so they never touch your sessions and never send the real AGY a message.

- After the tests pass on a new Roam or AGY, change `TESTED_ROAM` or `TESTED_AGY` in `install.sh`, and the versions above
- The count leans on the order of Roam's own parts round the text box. When Roam moves them, it shows under the box, and `test.sh "47 subagent count"` fails
- The bar for AGY's context goes into Roam's own line under the text box. It needs three names there: `data-composer-below`, `data-composer-figures` and `data-figure="context"`. When Roam changes one, Roam's own bar shows, and `test.sh "94 context"` fails
- Never put AGY's count in the `usage` of an answer. Roam would shorten the chat by it, and cut short what another model may answer
- Before you change `TESTED_AGY`, send a real AGY a task with a subagent once, and look at the count and the row
- Seven files in `~/.config/pi/plugins/rbf-agy/lib/` are copies from `extensions/lib/`, which AGY in Pi uses too: `agy-acp.ts`, `agy-acp-session.ts`, `agy-native.ts`, `agy-question.ts`, `agy-settings.ts`, `agy-subagent-rows.ts` and `question-typed.ts`. Change them there, run both sets of tests, and install again. The tests for Pi are in [`extensions/README.md`](../../extensions/README.md#-rbf-agy)
- `lib/agy-wire-log.ts` here is the plugin's own. It replaces Pi's file of the same name, which needs Pi
- Roam's sessions store the names and fields in `contract.ts`. Changing one leaves older sessions with parts the plugin can't read
