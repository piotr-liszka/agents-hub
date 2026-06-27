# Auto-start on login (optional)

`pnpm start` is the one command to run the stack. To have it come up automatically
whenever you log in, install the provided **systemd user service**:

```bash
cp infra/agents-hub.service ~/.config/systemd/user/agents-hub.service
# Edit WorkingDirectory + PATH in that file to match your machine.
systemctl --user daemon-reload
systemctl --user enable --now agents-hub.service
loginctl enable-linger "$USER"   # keep running after you log out
```

Check status / logs:

```bash
systemctl --user status agents-hub.service
journalctl --user -u agents-hub.service -f
```

Stop / disable:

```bash
systemctl --user disable --now agents-hub.service
```

The dashboard will then always be at http://127.0.0.1:4207 and the daemon at
http://127.0.0.1:3007/api. macOS users can use the launchd equivalent (a
`~/Library/LaunchAgents/*.plist` running `pnpm start`).

## Docker isolation tier (opt-in)

By default runs execute in host git worktrees. For untrusted/destructive jobs you
can run the agent CLI inside a container instead. Build the agent image once:

```bash
docker build -t agents-hub-agent -f infra/agent.Dockerfile .
```

Then set `isolationMode: "docker"` (globally via Settings, or per-run). The daemon
bind-mounts the run's worktree at `/work` and the CLI's auth directory read-only so
your local login works; network can be dropped for stronger isolation. See
`infra/agent.Dockerfile` for the exact invocation and adjust the installed CLIs to
match your toolchain.
