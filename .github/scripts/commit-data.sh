#!/usr/bin/env bash
# Commits new files in data/ to main, rebasing when somebody else pushed in the meantime.
set -euo pipefail

git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'

git add -- data
if git diff --cached --quiet; then
	echo 'data/ is unchanged'
	exit 0
fi

days=$(git diff --cached --name-only -- data/trips | sed -nE 's#.*/([0-9]{4}-[0-9]{2}-[0-9]{2})\.csv$#\1#p' | sort -u | paste -sd ' ' -)
git commit --quiet -m "data: ${days:-stations}"

for attempt in 1 2 3 4; do
	if git push --quiet origin HEAD:main; then
		echo "pushed: ${days:-stations}"
		exit 0
	fi
	echo "push rejected (attempt $attempt), rebasing"
	sleep "${RETRY_DELAY:-$((attempt * 3))}"
	git fetch --quiet origin main
	git rebase --quiet FETCH_HEAD
done
echo '::error::could not push data/'
exit 1
