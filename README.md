<div align="center">

<img src="brand/logo.svg" alt="tokentally" width="96" height="96">

# tokentally

A usage bar and panel for Claude Code.
It shows tokens, estimated API cost, rough carbon and water, streaks and an activity calendar, all read from your own logs.

<img src="brand/bar.png" alt="The tokentally bar above the prompt: 1.83B tokens, $717, a 14-day chart, a flame icon with a 10-day streak, tokens used today, and refresh, details and settings icons" width="757">

[Install](#install) · [The bar above the prompt](#the-bar-above-the-prompt) · [What the panel shows](#what-the-panel-shows) · [Settings](#settings) · [How the update works](#how-the-update-works) · [How the numbers are made](#how-the-numbers-are-made)

</div>

`tokentally` is a [Claude Code mod](https://code.claude.com/docs). It adds a bar above the prompt and a panel beside your chat. Both show numbers from your own session logs: how many tokens you have used, what they would cost at API list prices, a rough carbon and water estimate, your streak, and a calendar of the days you worked.

A small Python script reads the logs on your computer and uploads nothing.

> **Note:** tokentally counts Claude Code usage only. It reads Claude Code's session logs, so usage in the Claude Chat tab and Duet is not included in any of the numbers.

## Install

```
/plugin install tokentally --marketplace Hunter1877/tokentally
```

Type it at the prompt of a terminal session. Claude Code asks you to add the marketplace (`y`) and then to pick a scope. You need Python 3 on your path (`python3`, `python` or `py -3`). After that you have these commands:

| Command | What it does |
| --- | --- |
| `/tokentally` | Open the panel |
| `/tokentally update` | Open it and refresh the numbers |
| `/tokentally settings` | Open it on the settings page |
| `/tokentally bar` | Show or hide the bar above the prompt |
| `/tokentally upgrade` | Update tokentally to the newest version |

The bar and the panel start empty. Press refresh on the bar, or **Update** in the panel, to fill them.

## The bar above the prompt

From left to right, the bar shows the tally mark, your total tokens and estimated API cost, a 14-day mini chart, and a streak flame with the day count. Under them, a dim line gives today's tokens, carbon and water, and when the numbers were last updated.

Hover the mini chart for the last 14 days' total and the peak day. Hover the streak flame for your current streak, your longest streak and your active days.

On the right are three icons. The refresh arrow reads the logs again and spins while it works. The chart icon opens the details under the bar: tiles, the calendar, tokens per day, and the model and project breakdowns. The cog opens the settings inside the bar.

**Open the full panel** opens the side panel. In a terminal the bar is plain text, with Update, Details and Settings buttons.

## What the panel shows

- Cards for total tokens, estimated API cost, carbon, water, messages, active days and your streak, with your longest streak beside it.
- An activity calendar covering up to a year, with month labels and a Less/More legend. Each cell is a day, and darker cells mean more tokens.
- A bar chart of tokens per day over the last 14, 30, 60 or 90 days. It marks the peak day and draws a dashed line at your average for active days.
- Share bars by model and by project, each with tokens, share, cost, carbon and water. A project is named after the last folder of the session's directory.
- A two-sentence recap of the numbers, written by Haiku or Sonnet if you leave that setting on.

## Settings

Press the cog on the bar, or **Settings** in the panel. Your choices are kept between sessions. You pick the accent from colour swatches and switch stats on and off with chips. The top of settings shows the version you have. **Check for updates**, beside it, installs a newer version of tokentally if there is one; it loads in your next session.

<img src="brand/settings.png" alt="The top of settings: tokentally v0.2.5 with Check for updates, then the recap model, the recap and bar switches, and the totals range" width="600">

<img src="brand/settings-look.png" alt="The rest of settings: accent swatches, background, spacing and chart range, then the Stats shown chips" width="600">

| Setting | Choices |
| --- | --- |
| Recap written by | Haiku 5.5 (the default, cheapest) or Sonnet 5.5 |
| Write a recap after each update | On or off |
| Show the bar above the prompt | On (the default) or off |
| Bar counts | Today (the default, since midnight) or Last 24hrs, for the token figure under the bar |
| Totals cover | All time (the default), or the last 365, 90, 30 or 7 days. Applies to the bar and the cards; the streak always counts all time |
| Accent | Teal, violet, orange, cherry blossom |
| Background | Match Claude Code, dark, light |
| Spacing | Comfortable or compact |
| Chart shows | Last 14, 30, 60 or 90 days |
| Stats shown | Switch each of the 11 sections on or off: tokens, API cost, carbon, water, messages, active days, streak, calendar, tokens per day, by model, by project |

## How the update works

Reading your logs costs no tokens. The Update button runs `scripts/aggregate.py` on your computer. The script walks `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`), adds everything up and writes a single file, `stats.json`, to the mod's own data folder.

After that, the model you chose in settings writes the optional recap. That is one short call through your own Claude Code session, with a prompt of a few hundred tokens and a reply capped at 160. The prompt contains only totals, never project names, messages or file paths. With the recap turned off, an update uses no tokens.

If Python is missing or the script fails, the panel tells you what went wrong and keeps your last numbers.

## How the numbers are made

- Tokens are input, cache writes, cache reads and output. Each reply is counted once: when the log has duplicate records for the same message, the largest one is kept. Advisor and subagent calls count under the model that ran them.
- Messages are the prompts you typed. Tool results are not counted.
- Days are in your local time. An active day has at least one reply. Your streak ends today, or yesterday if you have not started today.
- Cost is what the same tokens would cost at Anthropic API list prices, per request. On a subscription you pay a flat fee, so this is not what you paid. The prices live in `scripts/aggregate.py` (`PRICES`) and are easy to change.

  | USD per million tokens | Input | Output | Cache write (5m / 1h) | Cache read |
  | --- | --- | --- | --- | --- |
  | Fable 5.2 | 8 | 40 | 10 / 16 | 0.20 |
  | Fable 5.1 | 10 | 50 | 12.50 / 20 | 0.25 |
  | Fable 5 and Mythos 5 | 10 | 50 | 12.50 / 20 | 1 |
  | Opus 5.5 | 4 | 20 | 5 / 8 | 0.20 |
  | Sonnet 5.5 | 2 | 10 | 2.50 / 4 | 0.10 |
  | Haiku 5.5 | 0.10 | 0.50 | 0.125 / 0.20 | 0.01 |

  Haiku requests over 100K input use the long-prompt rate, and Opus fast mode is billed at its own higher rate. A model the script has no price for is left out of the cost and shown as unpriced.
- Carbon and water are rough guesses. Anthropic does not publish per-token figures, so the script assumes an energy cost per million tokens for Opus-class models (500 Wh for output, 100 Wh for input and cache writes, 5 Wh for cache reads). It scales that down for Sonnet (0.4) and Haiku (0.1), and up for Fable and Mythos (2.0, assumed in proportion to their price). It then converts energy to CO₂e and water under a low, central and high scenario. The panel shows the central figure and the range. Read these as an order of magnitude; they are not measurements. Every constant is at the top of `scripts/aggregate.py`.

## Privacy and trust

- tokentally reads only your Claude Code session logs, on your computer.
- It writes only `stats.json` in the mod's data folder and your settings in the mod's store.
- It sends nothing anywhere. The one outbound call is the optional recap, which goes through Claude Code itself and contains only totals.
- Claude Code asks before it turns a mod on. The source is two files you can read: `hooks/register.tsx` and `scripts/aggregate.py`.

## Develop

```
claude plugin validate .
claude plugin test .
python scripts/aggregate.py out.json     # try the log reader alone
```

The tests stub the update (log reader, file read, model call). They check the empty state, the recap, the Haiku or Sonnet choice, hiding a stat and a missing Python. For the bar they cover the empty state, refresh, settings in the bar, details, the terminal fallback, and a large-data case at 60 and 110 columns.

## Not affiliated

tokentally is an independent project. Anthropic did not make it and does not endorse it.

## License

[MIT](LICENSE)
