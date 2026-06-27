# agents-hub — Docker isolation tier image (opt-in).
#
# When Settings.isolationMode = 'docker', a run's agent CLI is executed inside a
# container instead of directly on the host. The run's git worktree is bind-mounted
# at /work, and the CLI's auth directory is mounted read-only so your local login
# still works. Network can be dropped (--network none) for untrusted/destructive jobs.
#
# Build:
#   docker build -t agents-hub-agent -f infra/agent.Dockerfile .
#
# The daemon invokes roughly:
#   docker run --rm -i [--network none] \
#     -v <worktree>:/work -w /work \
#     -v $HOME/.claude:/root/.claude:ro \   # (per-CLI auth; adjust per backend)
#     agents-hub-agent  claude -p --output-format stream-json --verbose ...
#
# NOTE: install the CLIs you actually use. Package names below are the common
# distributions — adjust to match how you install claude/gemini locally.
FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates ripgrep \
  && rm -rf /var/lib/apt/lists/*

# Install agent CLIs into the image. Edit to match your toolchain.
RUN npm install -g @anthropic-ai/claude-code @google/gemini-cli || true

WORKDIR /work
