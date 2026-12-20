# Agent Monitor

A pane beside the chat in Claude Code that shows your subagents live, as gremlins
at desks in a 2.5D office. Each desk shows what its agent is doing right now
(reading photos, cropping images, writing a file, running a command, searching,
on the web, briefing a helper, thinking or waiting), how long it has been
running, and a warning when it looks stuck.

![The office floor](assets/floor.png)

## The gremlins

Six characters work the desks: **Original**, **Pip**, **Delta**, **Curl**,
**Moss** and **Specs**. Agents at desks at the same time each get a different
one, and an agent keeps its gremlin until it leaves. When no helpers are
running, your main session's gremlin (Original) holds desk 1, so the office is
never empty.

![Each gremlin working, thinking, waiting and stuck](assets/desks.png)

## Install

At the prompt of Claude Code in a terminal:

```
/plugin install agent-monitor --marketplace savviistudio-ctrl/agent-monitor
```

Answer `y` to add the marketplace, then pick a scope (user scope is first and
loads it in every session).

From a shell:

```
claude plugin install agent-monitor --marketplace savviistudio-ctrl/agent-monitor
```

In the Claude desktop app, where `/plugin` does not run: click **+** next to the
prompt box, then **Plugins**, **Add marketplace** with
`savviistudio-ctrl/agent-monitor`, then **Add plugin**.

The pane opens by itself when a session starts. To open it again, type
`/agent-monitor`.

## The three views

Switch at the top right of the pane. The choice is remembered.

- **Floor** (the default): the office. One desk per running agent; a finished
  agent walks out the door and leaves a check mark on its screen for five
  minutes. Point at a desk for its details. The picture fills the pane and
  grows with it.
- **Desks**: one card per agent, with the same gremlin.
- **List**: a plain text list. The terminal always shows this one.

Under the picture each desk has a line with its status, its time, what it is
working on and a link to open its transcript. Finished agents are listed at the
bottom.

Colors: amber means no activity for 90 seconds; red means it looks stuck (no
activity for 4 minutes, or one tool call running for 10). A stuck agent also
raises a toast and a desktop notification, once.

## Changing the gremlins

The art lives in `art/gremlins/`: one folder per character, one SVG per pose
(`work`, `think`, `wait`, `quiet`, `stuck`, `walk`), each drawn in a 52 x 72 box.
Open `art/gremlins/index.html` to see them all. After editing the art, rebuild
the module the plugin draws from:

```
python scripts/build-gremlins.py
```

It writes `hooks/gremlins.ts`. To keep each drawing under the app's size limit,
the build drops the fine texture hairlines and keeps the outline, the color
wash and its bands, and the highlights.

## Developing

```
claude --plugin-dir .
claude plugin validate .
claude plugin test .
```

## License

The code is MIT licensed. The gremlin characters and their art are all rights
reserved: you can install and use them in Agent Monitor, but not reuse them
elsewhere. See [LICENSE](LICENSE).

Version 0.3.0.
