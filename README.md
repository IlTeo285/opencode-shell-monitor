# Shell Monitor for OpenCode Desktop

[Download v0.1.1](https://github.com/IlTeo285/opencode-shell-monitor/releases/download/v0.1.1/shell-monitor-0.1.1.zip) · [Italiano](README.it.md) · [Report an issue](https://github.com/IlTeo285/opencode-shell-monitor/issues)

When several agents run builds and tests at once, open **`/shells`** to see which session owns each command. Follow its output, jump to the conversation or stop a running command after confirmation.

<img src="docs/shells.png" width="620" alt="Shell Monitor showing a build and a subagent's test run with live output, using demo data">

**OpenCode Desktop V2 only.** Tested on Windows with Desktop 2.6.7 and the experimental GUI contract 1.22. The panel labels are currently in Italian. [Compact layout](docs/compact.png).

## Install

1. Download the [release ZIP](https://github.com/IlTeo285/opencode-shell-monitor/releases/latest) and extract the `shell-monitor` folder into `~/.config/opencode/plugins/` (`%USERPROFILE%\.config\opencode\plugins\` on Windows). Check that `shell-monitor/plugin.toml` sits alongside `init.ts` and `monitor.ts`. From a source checkout, copy the contents of `gui/` into that folder instead.
2. In **Settings → Extensions → Plugins**, enable **Shell Monitor**. Review the `server-write` permission described below. Use **Reload** if needed.
3. In a session, enter `/shells` or choose **Shell Monitor** in the command palette. No npm install or build is needed to use the plugin.

## Use the panel

| Control | What it does |
| --- | --- |
| Session arrow ↗ | Open the session that owns the command. Expand a shell card to see its full command and configured model. |
| Sliders · Filtri | Filter by session tree, directory or status. Search commands, agents, PIDs and paths. |
| Terminal · Log | Follow combined stdout and stderr. Filter lines, pause the view, copy matches or expand the log. |
| Red square · Stop | Review the target in a confirmation dialog before stopping it. |

## Permissions and limits

`server-write` is a broad OpenCode permission. Shell Monitor uses it to request a job cancellation or, for a shell without a running job, to delete that shell after confirmation. **Deleting a shell also removes its retained output on the server.** Copy any logs you need first. If the job API is unavailable, the plugin declines to stop the command.

The panel follows shell commands exposed by the current OpenCode server. It can miss short commands and undiscovered directories. Unattributed shells appear separately. External processes and interactive terminals are outside its scope. The job API is experimental.

While visible, the panel refreshes the list every two seconds and reads the selected log by byte cursor every 500 ms. It keeps a bounded tail in memory and can skip ahead when output grows quickly. Up to 50 finished commands plus the selection are kept in the open view. Closing the panel clears that view. Commands and output can contain sensitive data; check before sharing screenshots or logs.

To remove the plugin, disable it and delete only `~/.config/opencode/plugins/shell-monitor/`. This leaves running commands alone.

## Development

With Node.js 24, run `npm ci --ignore-scripts` followed by `npm test` for TypeScript checks and tests using simulated host services. See the [OpenCode GUI plugin docs](https://opencode.ai/docs/build/plugins/gui/) for the host API.
