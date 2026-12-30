#!/bin/sh
set -eu

if [ "$#" -ne 2 ] || [ -z "$2" ]; then
  echo "Usage: sh scripts/locate.sh <project path> '<symbol or pattern>'" >&2
  exit 2
fi

scope=${1%/}
scope=${scope#./}
pattern=$2
case "/$scope/" in
  *"/../"*|*"//"*|*"/./"*|*"/.git/"*|*"/artifacts/"*|*"/node_modules/"*)
    echo "Choose a source or test path relative to the project root." >&2
    exit 2 ;;
esac
[ -e "$scope" ] || { echo "No such project path: $scope" >&2; exit 2; }

git --no-optional-locks status --short -- "$scope"
set --
folder=$scope
while [ "$folder" != "." ]; do
  if [ -f "$folder/AGENTS.md" ]; then
    set -- "$folder/AGENTS.md" "$@"
  fi
  folder=$(dirname -- "$folder")
done
for guide do
  printf '\n%s\n' "$guide"
  cat "$guide"
done

printf '\nMatches in %s\n' "$scope"
git grep -n -i -I -E --untracked -C1 -e "$pattern" -- "$scope" ':!*.md' ':!src-tauri/vendor/**' ':!package-lock.json' ':!src-tauri/Cargo.lock' |
  awk 'NR <= 28 { print substr($0, 1, 240) }
       END { if (!NR) print "No matches."; if (NR > 28) print "More matches. Narrow the path or pattern." }'
