#!/bin/sh
# Prepare a fresh fake Smith (scripts/fake-smith.mjs) for the screenshots:
# a pinned and renamed agent, two agents that wait for an answer (choice
# and form), and two archived agents. Prints the TEST_RUNNER_SHOT_AGENTS line.
#
#   scripts/prepare-screenshots.sh http://127.0.0.1:3263
set -eu
server="$1"
json='content-type: application/json'
post() { curl -sf -X POST -H "$json" "$server$1" -d "$2"; }
field() { node -e "process.stdin.on('data',d=>console.log(JSON.parse(d)$1))"; }

projects=$(curl -sf "$server/api/sidebar-state" >/dev/null; curl -sfN --max-time 2 "$server/events?context=shots-prep" 2>/dev/null \
  | grep '"type":"agents"' | head -1 | sed 's/^data: //' | field '.projects.join("\n")' || true)
demo=$(echo "$projects" | grep smith-demo)
website=$(echo "$projects" | grep website)
index=$(curl -sf "$server/api/project-agents-indexes?project=$demo&project=$website")
agent() { echo "$index" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const all=Object.values(JSON.parse(s).projectIndexes).flatMap(p=>p.agents);console.log(all.find(a=>a.title.startsWith(process.argv[1])).path)})" "$1"; }
think=$(agent "Think about")
summary=$(agent "Summarize")

start() { # cwd message context
  post "/api/agent/new?context=$3" "{\"cwd\":\"$1\"}" >/dev/null
  post "/api/prompt?context=$3&agentKey=draft:$1" "{\"message\":\"$2\",\"draftCwd\":\"$1\"}" | field '.agentPath'
}
for n in 1 2; do
  old=$(start "$demo" "Old idea $n, no tools" "shots-old-$n")
  sleep 3
  post /api/agents/delete "{\"paths\":[\"$old\"]}" >/dev/null
done
form=$(start "$website" "Set up the project: ask form" shots-form)
choice=$(start "$demo" "Pick a database for the app: ask" shots-choice)
post /api/sidebar-state "{\"projects\":[\"$demo\",\"$website\"],\"pinnedAgentKeys\":[\"path:$think\"]}" >/dev/null
post /api/agent/rename "{\"path\":\"$think\",\"name\":\"Add a test for greet()\"}" >/dev/null
echo "TEST_RUNNER_SHOT_AGENTS=$think,$summary,$choice,$form"
