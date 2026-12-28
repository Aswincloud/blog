#!/usr/bin/env bash
# Run ONCE after cloning to activate the secret-scanning pre-commit hook.
set -e
git config core.hooksPath .githooks
chmod +x .githooks/pre-commit
echo "✓ pre-commit secret scanner active"
[ -f .secrets-denylist ] || { cp .secrets-denylist.example .secrets-denylist 2>/dev/null && \
  echo "✓ created .secrets-denylist (edit it: add your exact secret strings)"; }
# The sample value is generated, not written out, so this file never holds a
# token-shaped string (and the hook does not flag its own installer).
echo "  Test it:  printf 'ghp_%036d\\n' 0 > hook-test.txt && git add hook-test.txt && git commit -m x"
echo "            (expect 'Commit blocked'; then: git rm -q --cached hook-test.txt && rm hook-test.txt)"
