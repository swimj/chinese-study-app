# ChatGPT web and iOS writes through a Secure MCP Tunnel

Use the tunnel for the next ChatGPT tutor prototype. On December 5, 2026, a marker requested from web chat and a second marker requested during the iOS test each appeared once in the Mac Mini’s scratch file. This establishes a route for writes on Justin’s tested personal account. Justin confirmed that he used ChatGPT Pro and started a fresh chat in the native iOS app. He reported no per-call approval prompt.

| Test | Marker | Mini file timestamp (UTC) |
| --- | --- | --- |
| Local stdio smoke test | `local-smoke` | 2026-12-06T01:55:21.757Z |
| ChatGPT web | `web-first` | 2026-12-06T02:32:27.684Z |
| ChatGPT iOS test | `ios-first` | 2026-12-06T02:34:00.495Z |

The web response also returned the exact timestamp found on disk. Both test messages explicitly requested an append. The next experiment is whether ChatGPT calls an available tool when a learner shows a recognizable pattern in ordinary conversation. Automatic plugin selection in a fresh chat is another open question. The [follow-up iOS tutoring test](chatgpt-ios-learning-moments.md) records the results with and without plugin selection.

## Setup and observations

Justin configured the tunnel through his personal Platform org. The workspace picker displayed an unlabeled UUID. ChatGPT web offered **Add custom MCP server → Tunnel**. The form included a setup risk acknowledgment. During the tested writes Justin had no additional approval step to complete.

The throwaway Node stdio server ran from a temporary directory on the Mini. Its `append_marker` tool appended a timestamp and a short marker to a fixed scratch file and advertised `readOnlyHint: false`. Its `read_recent` tool returned the last five entries. Both worked over local stdio. The server used no journal code, learner data, or journal credentials.

The Apple Silicon tunnel client was v0.0.22. The launcher read the tunnel ID and runtime key locally, exported `CONTROL_PLANE_TUNNEL_ID` and `CONTROL_PLANE_API_KEY`, and ran the following command from the scratch directory. The key requires Tunnels Read and Use. The loopback readiness endpoint returned HTTP 200.

```sh
./tunnel-client run --mcp.command "command=/opt/homebrew/bin/node $PWD/server.mjs" \
  --health.listen-addr 127.0.0.1:0 --health.url-file "$PWD/health.url"
```

The agent shell initially reported `curl: (6) Could not resolve host: api.github.com` while fetching the client. An approved network download succeeded and the archive matched the release checksum. No tunnel transport error was observed during the two chat writes.

OpenAI documents workspace and Platform permissions separately. Its Help Center describes plan and web restrictions, so these results apply to this account and these tested conversations. They support prototyping the ChatGPT route without opening a public listener. Claude connectivity remains a separate question. [Secure MCP Tunnel guide](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels.md) · [ChatGPT custom MCP availability](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

## Handoff for the next agent

**Question.** In a normal Mandarin tutoring conversation on Justin’s iPhone, can ChatGPT recognize a moment Justin would want to revisit and call an available MCP tool without being asked to save it?

1. Agree with Justin on a few short examples and the expected writes before testing. Include a learner describing a recurring confusion, the tutor merely using the same word in an example, and a follow-up about a moment already saved. Use synthetic conversations and a scratch log.
2. Start with the plugin selected. Give the dummy capture tool a description that explains when to use it, what evidence from the learner matters, and when to skip a write. Follow the repository’s [prompt-development guidance](../../../docs/prompt-development.md). Once the tool metadata is refreshed, run the examples in ordinary tutoring language on iOS. Keep save commands out of the test turns.
3. Compare the expected writes with the Mini’s actual log. Record missed moments, unwanted or duplicate writes, whether the saved detail matches what the learner said, and any confirmation or interruption. Record the chat model label if visible. Review borderline cases with Justin.
4. If capture works with the plugin selected, repeat in a fresh iOS chat without selecting or mentioning it. Report separately whether learners can select the plugin once for a session and whether ChatGPT can discover it unaided.

**Deliverable.** A short behavior report with the tested instructions, representative exchanges, observed writes, and a recommendation for the tutor experience. Keep the experiment on the dummy server. Journal integration, learner-state changes, and alternative hosting routes are outside this packet.

**Restart on the Mini.** The spike client was stopped at closeout. While the temporary files remain available, run `zsh /private/tmp/journal-mcp-spike.x279FK/start.zsh` on the Mini and enter the tunnel ID and runtime key locally. The launcher, dummy server, and scratch log are uncommitted. Use fresh markers or a log baseline to distinguish new calls from this spike.
