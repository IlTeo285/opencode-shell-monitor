# Shell Monitor for OpenCode Desktop

[![Release](https://img.shields.io/github/v/release/IlTeo285/opencode-shell-monitor?color=22815a)](https://github.com/IlTeo285/opencode-shell-monitor/releases/latest)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![OpenCode Desktop V2](https://img.shields.io/badge/OpenCode_Desktop-V2-535b70)](https://opencode.ai/docs/build/plugins/gui/)
[![English and Italian](https://img.shields.io/badge/UI-EN_%C2%B7_IT-7756b6)](README.it.md)

[Download ZIP](https://github.com/IlTeo285/opencode-shell-monitor/releases/download/v0.2.1/shell-monitor-0.2.1.zip) · [Italiano](README.it.md) · [Report an issue](https://github.com/IlTeo285/opencode-shell-monitor/issues)

When several agents run builds and tests at once, open **`/shells`** to see which session owns each command. Follow its output, jump to the conversation or stop a running command after confirmation.

<img src="docs/demo.gif" width="660" alt="Demo: open a subagent's test log, pause it, filter for checkout tests, then review and cancel a stop request.">

Demo uses simulated commands and output. [Static screenshot](docs/shells-en.png) · [Compact layout](docs/compact.png)

**OpenCode Desktop V2 only.** Tested on Windows with Desktop 2.6.7 and experimental GUI contract 1.22. The panel follows the Desktop language: Italian when selected, English otherwise. Commands, session names and log output stay in their original language.

## Install

1. Download the [release ZIP](https://github.com/IlTeo285/opencode-shell-monitor/releases/latest) and extract the `shell-monitor` folder into `~/.config/opencode/plugins/` (`%USERPROFILE%\.config\opencode\plugins\` on Windows). Include `locales/` alongside `plugin.toml`, `init.ts` and `monitor.ts`, including when upgrading from 0.1.x. From a source checkout, copy all of `gui/` into that folder instead.
2. In **Settings → Extensions → Plugins**, enable **Shell Monitor**. Review the `server-write` permission described below. Use **Reload** if needed.
3. In a session, enter `/shells` or choose **Shell Monitor** in the command palette. No npm install or build is needed to use the plugin.

## Use the panel

| Control | What it does |
| --- | --- |
| Session arrow ↗ | Open the session that owns the command. Expand a shell card to see its full command and configured model. |
| Sliders · Filters | Filter by session tree, directory or status. Search commands, agents, PIDs and paths. |
| Terminal · Log | Follow combined stdout and stderr. Filter lines, pause the view, copy matches or expand the log. |
| Red square · Stop | Review the target in a confirmation dialog before stopping it. |

## Permissions and limits

`server-write` is a broad OpenCode permission. Shell Monitor uses it to request a job cancellation or, for a shell without a running job, to delete that shell after confirmation. **Deleting a shell also removes its retained output on the server.** Copy any logs you need first. If the job API is unavailable, the plugin declines to stop the command.

The panel follows shell commands exposed by the current OpenCode server. It can miss short commands and undiscovered directories. Unattributed shells appear separately. External processes and interactive terminals are outside its scope. The job API is experimental.

While visible, the panel refreshes the list every two seconds and reads the selected log by byte cursor every 500 ms. It keeps a bounded tail in memory and can skip ahead when output grows quickly. Up to 50 finished commands plus the selection are kept in the open view. Closing the panel clears that view. Commands and output can contain sensitive data; check before sharing screenshots or logs.

To remove the plugin, disable it and delete only `~/.config/opencode/plugins/shell-monitor/`. This leaves running commands alone.

## Development

With Node.js 24, run `npm ci --ignore-scripts` followed by `npm test` for TypeScript checks and tests using simulated host services. See the [OpenCode GUI plugin docs](https://opencode.ai/docs/build/plugins/gui/) for the host API.

## License

[MIT](LICENSE) © 2026 IlTeo285
