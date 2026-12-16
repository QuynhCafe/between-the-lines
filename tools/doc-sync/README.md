# doc-sync

`apply_doc.py` is the write path from the master poem Doc ("Thơ — bản chính") to the
two poem sites. The Doc is the master copy; the sites are copies of it.

## Running it

    tools google-docs get --document-id 1cP1LZkd9kKgB-KN69lf-F4qsp68gyvD45pDj6icIRBM --json > /tmp/doc.json
    python3 tools/doc-sync/apply_doc.py --doc-json /tmp/doc.json \
        --repo <clone of between-the-lines> --site btl --mode check

    # QUYNH CAFE poems live in the other repo; --site minhdan reads data/tho.js and needs node
    python3 tools/doc-sync/apply_doc.py --doc-json /tmp/doc.json \
        --repo <clone of MinhDan> --site minhdan --mode check

Modes: `check` prints the exact diff and writes nothing; `branch` commits to a new
branch; `main` commits to main. Add `--push` to push after committing and `--fresh`
to refuse if the clone is not at origin/main.

Exit codes: 0 changes committed (or found, in check mode), 3 no change, 10 the Doc
is not safe to apply, 11 the repo is not safe to write to, 20 git failed.

## What it refuses

Structure, title and order must match the site exactly. A poem that has text may not
become empty. The rewritten file is re-parsed and must match the Doc before anything
is written. A dirty working tree, or poem text on the site that changed since the last
recorded sync, stops the run. The first sync needs `--first-sync`. On any refusal nothing is
written and nothing is committed. The script header lists the reasons for each rule.

## Sync state

`.doc-sync/<site>.json` records a hash of the poem text at the last successful sync: section
ids, chapter labels, poem titles and lines only, with trailing whitespace and the derived
"· N bài" counts normalised away. It is blind to the rest of the page, so design commits to
the same file (hero, shelves, covers, players, CSS) never look like a poem change, and a
poem edit cannot hide inside one.
It is committed with each sync. If the live file no longer matches that hash, someone
edited the site outside the Doc: reconcile by hand, then re-record the baseline.

Only the poems file and the state file are ever touched.

## Scheduled run (every 30 minutes)

The durable scheduled agent runs this, one site at a time, and reports rather than
retrying:

    tools google-docs get --document-id 1cP1LZkd9kKgB-KN69lf-F4qsp68gyvD45pDj6icIRBM --json > /tmp/doc.json
    rm -rf /tmp/btl /tmp/md
    git clone -q https://github.com/QuynhCafe/between-the-lines.git /tmp/btl
    git clone -q https://github.com/QuynhCafe/MinhDan.git /tmp/md
    python3 /tmp/btl/tools/doc-sync/apply_doc.py --doc-json /tmp/doc.json --repo /tmp/btl --site btl --mode check
    python3 /tmp/btl/tools/doc-sync/apply_doc.py --doc-json /tmp/doc.json --repo /tmp/md --site minhdan --mode check

Exit 3 means nothing to do. Exit 0 means the printed diff is what would change: apply it
with `--mode main --push` on that repo, after `export TOK="$(cat <vault file>)"` (the
token comes from `tools vault write-file --name 'GitHub token' --key password`). Exit 10,
11 or 20 means stop: report the message, change nothing, do not retry, never force.
