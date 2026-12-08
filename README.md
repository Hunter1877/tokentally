<div align="center">

<img src="brand/logo.svg" alt="tokentally" width="96" height="96">

# tokentally

**A usage panel for Claude Code.**
Tokens, estimated API cost, rough carbon and water, streaks and an activity calendar, read from your own logs.

[Install](#install) · [What the panel shows](#what-the-panel-shows) · [Settings](#settings) · [How the update works](#how-the-update-works) · [How the numbers are made](#how-the-numbers-are-made)

</div>

---

`tokentally` is a [Claude Code mod](https://code.claude.com/docs). It opens a pane beside your chat with the numbers from your own session logs: how many tokens you have used, what that would cost at API list prices, a rough carbon and water estimate, your streak, and a calendar of the days you worked.

It reads the logs on your computer, with a small Python script. Nothing is uploaded.

## Install

```
/plugin install tokentally --marketplace Hunter1877/tokentally
```

Type it at the prompt of a terminal session. Claude Code asks you to add the marketplace (`y`), then for a scope. You need Python 3 on your path (`python3`, `python` or `py -3`). Then:

| Command | What it does |
| --- | --- |
| `/tokentally` | Open the panel |
| `/tokentally update` | Open it and refresh the numbers |
| `/tokentally settings` | Open it on the settings page |

The first time, the panel is empty. Press **Update**.

## What the panel shows

- **Cards:** total tokens, estimated API cost, carbon, water, messages, active days, streak (and your longest).
- **Activity calendar:** the last 8 to 12 weeks, one cell per day, darker for more tokens.
- **Tokens per day:** a sparkline over the last 14, 30, 60 or 90 days, with the peak day and your average on active days.
- **By model** and **By project:** tokens, share, cost, carbon and water for each. Projects are named by the last folder of each session's directory.
- **A recap:** two plain sentences about the numbers, written by Haiku or Sonnet if you leave that on.

## Settings

Press **⚙ Settings** in the panel. Everything is kept between sessions.

| Setting | Choices |
| --- | --- |
| Recap written by | Haiku 5.5 (the default, cheapest) or Sonnet 5.5 |
| Write a recap after each update | On or off |
| Accent | Teal, violet, orange, cherry blossom |
| Background | Match Claude Code, dark, light |
| Spacing | Comfortable or compact |
| Chart shows | Last 14, 30, 60 or 90 days |
| Stats shown | Switch each of the 11 sections on or off: tokens, API cost, carbon, water, messages, active days, streak, calendar, tokens per day, by model, by project |

## How the update works

**Reading your logs uses no tokens.** The Update button runs `scripts/aggregate.py` on your computer. It walks `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`), adds everything up and writes one file, `stats.json`, to the mod's own data folder.

The **Haiku or Sonnet setting** picks the model that writes the optional recap after that. This is one short model call through your own Claude Code session, with a prompt of a few hundred tokens and a reply capped at 160. The prompt holds totals only: no project names, no messages, no file paths. Turn the recap off and an update costs nothing at all.

If Python is missing or the script fails, the panel says so in plain words and keeps your last numbers.

## How the numbers are made

- **Tokens** are input, cache writes, cache reads and output. Replies are counted once each (duplicate log records for the same message are dropped, the largest wins). Advisor and subagent calls are counted under the model that ran them.
- **Messages** are the prompts you typed, not tool results.
- **Days** are in your local time. An active day has at least one reply. Your streak ends today, or yesterday if you have not started today.
- **Cost** is what the same tokens would cost at Anthropic API list prices, per request. It is not what you paid: on a subscription you pay a flat fee. The prices used are in `scripts/aggregate.py` (`PRICES`) and are easy to change.

  | USD per million tokens | Input | Output | Cache write (5m / 1h) | Cache read |
  | --- | --- | --- | --- | --- |
  | Opus 5.5 | 4 | 20 | 5 / 8 | 0.20 |
  | Sonnet 5.5 | 2 | 10 | 2.50 / 4 | 0.10 |
  | Haiku 5.5 | 0.10 | 0.50 | 0.125 / 0.20 | 0.01 |

  Haiku requests over 100K input use the long-prompt rate, and Opus fast mode is billed at its own higher rate. A model the script has no price for is left out of the cost and shown as unpriced.
- **Carbon and water are rough assumptions.** Anthropic does not publish per-token figures, so these come from an assumed energy per million tokens (Opus-class: 500 Wh output, 100 Wh input and cache writes, 5 Wh cache reads), scaled down for Sonnet (0.4) and Haiku (0.1), then turned into CO₂e and water with a low, central and high scenario. The panel shows the central figure and the range. Treat them as an order of magnitude, not a measurement. Every constant is at the top of `scripts/aggregate.py`.

## Privacy and trust

- Reads only your Claude Code session logs, on your computer.
- Writes only `stats.json` in the mod's data folder and your settings in the mod's store.
- Sends nothing anywhere. The one outbound call is the optional recap, through Claude Code itself, with totals only.
- Claude Code asks before it turns a mod on. The source is two files you can read: `hooks/register.tsx` and `scripts/aggregate.py`.

## Develop

```
claude plugin validate .
claude plugin test .
python scripts/aggregate.py out.json     # try the log reader alone
```

The tests stub the update (log reader, file read, model call) and check the empty state, the recap, the Haiku or Sonnet choice, hiding a stat, and a missing Python.

## Not affiliated

tokentally is an independent project. It is not made by or endorsed by Anthropic.

## License

[MIT](LICENSE)
