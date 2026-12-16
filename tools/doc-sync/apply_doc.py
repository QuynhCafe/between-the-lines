#!/usr/bin/env python3
"""Doc -> site write path for the poem pages.

Reads the master Doc (JSON from `tools google-docs get <id>`), compares it with a
repo, and either reports the diff or applies it on a branch / on main.

Usage:
  apply_doc.py --doc-json DOC.json --repo PATH --site btl|minhdan [--mode check|branch|main]
               [--branch NAME] [--push] [--fresh] [--diff-out PATH] [--state PATH]

Exit codes:
  0   changes found and (for branch/main) committed
  3   no change: the Doc and the site already agree
  10  the Doc is not safe to apply (structure, titles, a poem would be blanked)
  11  the repo is not safe to write to (unreadable, changed since the last sync, not clean)
  20  git failed (nothing pushed on failure; a local commit may exist, report it)

WHAT IT REFUSES, AND WHY

  * Doc structure differs from the site: a poem or collection added, removed or
    reordered, or a chapter label changed. Reordering silently republishes the
    wrong poem under the right title, so structure must match exactly.
  * A poem title changed. Titles are the poem's identity on the page; a typo in a
    heading in the Doc must not rename a published poem.
  * A poem that has text would become empty. A half-finished or mis-typed Doc
    entry must never blank a live poem.
  * The rewritten file does not re-parse to exactly the Doc's text. The script
    parses its own output and compares it to the Doc before anything is written.
  * The working tree is dirty, or the poem text on the site changed since the last
    recorded sync (someone edited it outside the Doc). The Doc would otherwise push
    older text over newer edits, so the run stops and asks a human to reconcile.
    This keys on a hash of the poem text alone, so design commits to the same page
    (hero, shelves, covers, players, CSS) never look like a poem change, and a poem
    edit cannot hide inside one.
  * No sync baseline exists and the Doc already differs. The first sync must be
    established deliberately with --first-sync.

  Nothing is written and nothing is committed on any refusal.

Only the poems file (index.html for BETWEEN THE LINES, data/tho.js for QUYNH CAFE)
and the small sync-state file are ever touched. Design, scripts and the schedule
are never modified by this script.
"""
import argparse, difflib, hashlib, json, os, re, subprocess, sys, time

EXIT_OK, EXIT_NOCHANGE, EXIT_BAD_DOC, EXIT_BAD_REPO, EXIT_GIT = 0, 3, 10, 11, 20

# ---------- Doc parsing ----------

def norm_chap(label):
    """Drop the derived "· N bài" count so a recounted chapter is not a change to her text."""
    return re.sub(r'\s*·\s*\d+\s*bài\s*$', '', label or '')

def parse_doc(path):
    doc = json.load(open(path))
    body = doc['document']['tabs'][0]['documentTab']['body']['content']
    paras = []
    for el in body:
        p = el.get('paragraph')
        if not p:
            continue
        st = p.get('paragraphStyle', {}).get('namedStyleType', 'NORMAL_TEXT')
        txt = ''.join(r.get('textRun', {}).get('content', '') for r in p.get('elements', []))
        if txt.endswith('\n'):
            txt = txt[:-1]
        bold = any(r.get('textRun', {}).get('textStyle', {}).get('bold') for r in p.get('elements', []))
        paras.append((st, txt, bold))
    if paras and paras[-1][1] == '':
        paras = paras[:-1]
    sites, cur_site, cur_col, cur_chap, cur_poem = [], None, None, None, None
    started = False
    for st, txt, bold in paras:
        if not started:
            if st == 'HEADING_1':
                started = True
                cur_site = {'label': txt, 'collections': []}
                sites.append(cur_site)
            continue
        if st == 'HEADING_1':
            cur_site = {'label': txt, 'collections': []}
            sites.append(cur_site); cur_col = cur_chap = cur_poem = None
        elif st == 'HEADING_2':
            cur_col = {'name': txt, 'chapters': []}
            cur_site['collections'].append(cur_col)
            cur_chap = {'label': None, 'poems': []}
            cur_col['chapters'].append(cur_chap); cur_poem = None
        elif st == 'NORMAL_TEXT' and bold and txt.startswith('Chương · '):
            lbl = norm_chap(txt[len('Chương · '):])
            if cur_chap is not None and cur_chap['label'] is None and not cur_chap['poems']:
                cur_chap['label'] = lbl
            else:
                cur_chap = {'label': lbl, 'poems': []}
                cur_col['chapters'].append(cur_chap)
            cur_poem = None
        elif st == 'HEADING_3':
            cur_poem = {'title': txt, 'lines': []}
            cur_chap['poems'].append(cur_poem)
        elif st == 'NORMAL_TEXT':
            if cur_poem is None:
                raise ValueError('a line sits outside any poem: %r' % txt[:50])
            cur_poem['lines'].append(txt)
        else:
            raise ValueError('unexpected paragraph style %s: %r' % (st, txt[:50]))
    if not sites:
        raise ValueError('no HEADING_1 found in the Doc')
    return {'sites': sites}

# ---------- BETWEEN THE LINES (index.html) ----------

BTL_TOK = re.compile(r'<p class="tp-ptitle">(.*?)</p>|<p class="tp-st">(.*?)</p>', re.S)
CHAP_TOK = re.compile(r'<div class="tp-chap"><span class="tp-caps">(.*?)</span>', re.S)

def btl_sections(src):
    out = []
    for m in re.finditer(r'<section id="(tap-[a-z0-9-]+)"', src):
        nxt = src.find('<section id="', m.end())
        out.append((m.group(1), m.start(), nxt if nxt > 0 else len(src)))
    return out

def btl_extract(src):
    names = btl_tap_names(src)
    cols = []
    for sid, s0, s1 in btl_sections(src):
        body = src[s0:s1]
        i = body.find('<div class="tp-poem">')
        if i < 0:
            raise ValueError('no tp-poem container in ' + sid)
        j = body.find('<div class="tp-body"', i)
        seg = body[i:j] if j > 0 else body[i:]
        seg_abs = s0 + i
        marks = [(m.start(), norm_chap(m.group(1).strip())) for m in CHAP_TOK.finditer(seg)]
        chunks = []
        if not marks:
            chunks.append((None, 0, len(seg)))
        else:
            if marks[0][0] > 0:
                chunks.append((None, 0, marks[0][0]))
            for k, (pos, label) in enumerate(marks):
                end = marks[k + 1][0] if k + 1 < len(marks) else len(seg)
                chunks.append((label, pos, end))
        chapters = []
        for label, a, b in chunks:
            text = seg[a:b]
            base = seg_abs + a
            poems, cur = [], None
            for m in BTL_TOK.finditer(text):
                if m.group(1) is not None:
                    if cur:
                        poems.append(cur)
                    cur = {'title': m.group(1), 'lines': [], 'st_span': None,
                           'title_end': base + m.end(1) + len('</p>')}
                else:
                    if cur is None:
                        raise ValueError('body without a title in ' + sid)
                    cur['lines'] = m.group(2).split('\n')
                    cur['st_span'] = (base + m.start(2), base + m.end(2))
                    poems.append(cur); cur = None
            if cur:
                poems.append(cur)
            if poems:
                chapters.append({'label': label, 'poems': poems})
        cols.append({'id': sid, 'name': names.get(sid, sid), 'chapters': chapters})
    return cols

def btl_tap_names(src):
    m = re.search(r'window\.BTL_TAP = (\[.*?\]);', src, re.S)
    if not m:
        return {}
    arr = json.loads(m.group(1))
    return {t['id']: t['n'] for t in arr}

def btl_render(src, cols, changes):
    edits = []
    for poem, new_lines in changes:
        text = '\n'.join(esc_html(l) for l in new_lines)
        if poem['st_span']:
            edits.append((poem['st_span'][0], poem['st_span'][1], text))
        else:
            ins = '\n        <p class="tp-st">%s</p>' % text
            edits.append((poem['title_end'], poem['title_end'], ins))
    out = src
    for s, e, t in sorted(edits, key=lambda x: -x[0]):
        out = out[:s] + t + out[e:]
    return out

def esc_html(s):
    return s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')

def poem_fingerprint(repo_cols):
    """Hash of the poem text only: section id, chapter label, title, lines.

    Deliberately blind to everything else in the page (hero, shelves, covers,
    players, CSS, attributes). A design commit must not look like a change to the
    words, and a change to the words must not hide inside a design commit.
    Trailing whitespace and line endings are normalised so a re-save is not a change.
    """
    parts = []
    for c in repo_cols:
        parts.append('C:' + str(c.get('id') or c.get('name') or ''))
        for ch in c['chapters']:
            parts.append('H:' + (ch['label'] or ''))
            for p in ch['poems']:
                parts.append('P:' + p['title'])
                for l in p['lines']:
                    parts.append('L:' + l.replace('\r', '').rstrip())
    return hashlib.sha256('\n'.join(parts).encode()).hexdigest()

# ---------- QUYNH CAFE (data/tho.js) ----------

def md_load(path):
    js = ("global.window={};require(%s);console.log(JSON.stringify(window.DATA_THO));" % json.dumps(path))
    r = subprocess.run(['node', '-e', js], capture_output=True, text=True)
    if r.returncode != 0:
        raise ValueError('node could not read tho.js: ' + r.stderr.strip()[:200])
    return json.loads(r.stdout)

def md_load_text(text, path):
    tmp = os.path.join(os.path.dirname(os.path.abspath(path)), '.tho_check.js')
    open(tmp, 'w', encoding='utf-8').write(text)
    try:
        return md_load(tmp)
    finally:
        os.remove(tmp)

def md_dong_span(src, idx):
    pos = -1
    for _ in range(idx + 1):
        pos = src.find('dong:', pos + 1)
        if pos < 0:
            raise ValueError('dong #%d not found' % idx)
    b = src.find('[', pos)
    depth = 0; in_str = False; esc = False
    i = b
    while i < len(src):
        c = src[i]
        if in_str:
            if esc: esc = False
            elif c == '\\': esc = True
            elif c == '"': in_str = False
        else:
            if c == '"': in_str = True
            elif c == '[': depth += 1
            elif c == ']':
                depth -= 1
                if depth == 0:
                    return (b, i + 1)
        i += 1
    raise ValueError('unbalanced dong array')

def md_render(src, changes):
    edits = []
    for idx, new_lines in changes:
        s, e = md_dong_span(src, idx)
        body = ',\n'.join('      ' + json.dumps(l, ensure_ascii=False) for l in new_lines)
        text = '[\n' + body + ',\n    ]' if new_lines else '[]'
        edits.append((s, e, text))
    out = src
    for s, e, t in sorted(edits, key=lambda x: -x[0]):
        out = out[:s] + t + out[e:]
    return out

# ---------- compare ----------

def doc_site(parsed, label):
    for s in parsed['sites']:
        if s['label'] == label:
            return s
    raise ValueError('the Doc has no section %r' % label)

def diff_text(site_label, col_name, chap_label, title, old, new):
    head = '### %s / %s%s / %s' % (site_label, col_name, (' / ' + chap_label) if chap_label else '', title)
    body = list(difflib.unified_diff([l for l in old], [l for l in new], lineterm='', n=0))
    body = [l for l in body if not l.startswith('---') and not l.startswith('+++')]
    return head + '\n' + '\n'.join(body) + '\n'

def sha(s):
    return hashlib.sha256(s.encode()).hexdigest()

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--doc-json', required=True)
    ap.add_argument('--repo', required=True)
    ap.add_argument('--site', choices=['btl', 'minhdan'], required=True)
    ap.add_argument('--mode', choices=['check', 'branch', 'main'], default='check')
    ap.add_argument('--branch', default=None)
    ap.add_argument('--push', action='store_true')
    ap.add_argument('--fresh', action='store_true', help='require HEAD to equal origin/main before writing')
    ap.add_argument('--first-sync', action='store_true', help='allow the first sync when no baseline exists')
    ap.add_argument('--diff-out', default='/tmp/poems-diff.txt')
    ap.add_argument('--state', default=None)
    a = ap.parse_args()

    label = 'BETWEEN THE LINES' if a.site == 'btl' else 'QUỲNH CAFE'
    try:
        parsed = parse_doc(a.doc_json)
        site = doc_site(parsed, label)
    except Exception as e:
        print('ABORT: Doc did not parse: %s' % e); return EXIT_BAD_DOC

    repo = os.path.abspath(a.repo)
    rel = 'index.html' if a.site == 'btl' else 'data/tho.js'
    path = os.path.join(repo, rel)
    state_path = a.state or os.path.join(repo, '.doc-sync', '%s.json' % a.site)
    try:
        src = open(path, encoding='utf-8').read()
    except OSError as e:
        print('ABORT: cannot read %s: %s' % (rel, e)); return EXIT_BAD_REPO
    before_hash = sha(src)

    try:
        if a.site == 'btl':
            repo_cols = btl_extract(src)
        else:
            data = md_load(path)
            repo_cols = [{'id': 'quynh-cafe', 'name': site['collections'][0]['name'],
                          'chapters': [{'label': None, 'poems': [{'title': p['ten'], 'lines': [str(x) for x in p['dong']]} for p in data]}]}]
    except Exception as e:
        print('ABORT: could not read the repo: %s' % e); return EXIT_BAD_REPO

    if len(site['collections']) != len(repo_cols):
        print('ABORT: collection count differs: Doc %d, repo %d' % (len(site['collections']), len(repo_cols)))
        return EXIT_BAD_DOC
    changes, diffs = [], []
    for dc, rc in zip(site['collections'], repo_cols):
        if dc['name'] != rc['name']:
            print('ABORT: collection name differs: %r vs %r' % (dc['name'], rc['name'])); return EXIT_BAD_DOC
        dch = [c for c in dc['chapters'] if c['poems']]
        rch = [c for c in rc['chapters'] if c['poems']]
        if len(dch) != len(rch):
            print('ABORT: chapter count differs in %r: %d vs %d' % (dc['name'], len(dch), len(rch))); return EXIT_BAD_DOC
        for d, r in zip(dch, rch):
            if d['label'] != r['label']:
                print('ABORT: chapter label differs: %r vs %r' % (d['label'], r['label'])); return EXIT_BAD_DOC
            if len(d['poems']) != len(r['poems']):
                print('ABORT: poem count differs in %s/%s: %d vs %d' % (dc['name'], d['label'], len(d['poems']), len(r['poems'])))
                return EXIT_BAD_DOC
            for dp, rp in zip(d['poems'], r['poems']):
                if dp['title'] != rp['title']:
                    print('ABORT: title differs: %r vs %r (renaming a title is structural)' % (dp['title'], rp['title']))
                    return EXIT_BAD_DOC
                if dp['lines'] != rp['lines']:
                    if not dp['lines'] and rp['lines']:
                        print('ABORT: poem %r would be blanked (%d lines -> 0)' % (rp['title'], len(rp['lines'])))
                        return EXIT_BAD_DOC
                    changes.append((rp, dp['lines']))
                    diffs.append(diff_text(label, dc['name'], d['label'], rp['title'], rp['lines'], dp['lines']))

    before_fp = poem_fingerprint(repo_cols)
    state = None
    if os.path.exists(state_path):
        try:
            state = json.load(open(state_path))
        except Exception as e:
            print('ABORT: sync state unreadable: %s' % e); return EXIT_BAD_REPO
        recorded = state.get('poem_sha256') or state.get('file_sha256')
        if state.get('poem_sha256') and recorded != before_fp:
            print('ABORT: the poem text on the site changed since the last sync (edited outside the Doc). '
                  'Nothing written. Reconcile the site and the Doc, then record the new baseline.')
            return EXIT_BAD_REPO
    if changes and state is None and not a.first_sync:
        print('ABORT: no sync baseline for %s and the Doc already differs. '
              'Establish the baseline deliberately with --first-sync.' % rel)
        return EXIT_BAD_DOC

    if not changes:
        print('NO CHANGE: the Doc and the site agree on all %d poems.'
              % sum(len(ch['poems']) for c in repo_cols for ch in c['chapters']))
        open(a.diff_out, 'w', encoding='utf-8').write('')
        return EXIT_NOCHANGE

    if a.site == 'btl':
        new_src = btl_render(src, repo_cols, changes)
        try:
            check = btl_extract(new_src)
        except Exception as e:
            print('ABORT: rewritten file did not parse: %s' % e); return EXIT_BAD_REPO
        ok = [p['lines'] for c in check for ch in c['chapters'] for p in ch['poems']] == \
             [p['lines'] for c in site['collections'] for ch in c['chapters'] for p in ch['poems']]
        if not ok:
            print('ABORT: rewritten file does not match the Doc'); return EXIT_BAD_REPO
    else:
        order = {id(rp): i for c in repo_cols for ch in c['chapters'] for i, rp in enumerate(ch['poems'])}
        new_src = md_render(src, [(order[id(rp)], lines) for rp, lines in changes])
        try:
            data2 = md_load_text(new_src, path)
        except Exception as e:
            print('ABORT: rewritten tho.js did not parse: %s' % e); return EXIT_BAD_REPO
        ok = [[str(x) for x in p['dong']] for p in data2] == \
             [p['lines'] for c in site['collections'] for ch in c['chapters'] for p in ch['poems']]
        if not ok:
            print('ABORT: rewritten tho.js does not match the Doc'); return EXIT_BAD_REPO

    open(a.diff_out, 'w', encoding='utf-8').write('\n'.join(diffs))
    print('CHANGES: %d poem(s).' % len(changes))
    print('\n'.join(diffs))

    if a.mode == 'check':
        print('DRY RUN: nothing written.')
        return EXIT_OK

    def git(*args, check=True):
        r = subprocess.run(['git'] + list(args), cwd=repo, capture_output=True, text=True)
        if check and r.returncode != 0:
            raise RuntimeError('git %s failed: %s' % (' '.join(args), (r.stderr or r.stdout).strip()[:300]))
        return (r.stdout or '').strip()

    if git('status', '--porcelain'):
        print('ABORT: the working tree is not clean; refusing to commit.'); return EXIT_BAD_REPO
    cur_branch = git('rev-parse', '--abbrev-ref', 'HEAD')
    if a.mode == 'main' and cur_branch != 'main':
        print('ABORT: --mode main but the repo is on %r.' % cur_branch); return EXIT_BAD_REPO
    if a.fresh:
        git('fetch', 'origin')
        head, origin = git('rev-parse', 'HEAD'), git('rev-parse', 'origin/main', check=False)
        if origin and head != origin:
            print('ABORT: this clone is not at origin/main; refusing to write on a stale copy.'); return EXIT_BAD_REPO
    base = git('rev-parse', 'HEAD')
    branch = a.branch or ('doc-sync-' + time.strftime('%Y%m%d-%H%M%S'))
    if a.mode == 'branch':
        git('checkout', '-b', branch)

    open(path, 'w', encoding='utf-8').write(new_src)
    new_hash = sha(open(path, encoding='utf-8').read())
    if new_hash == before_hash:
        print('NO CHANGE after render; nothing to commit.'); return EXIT_NOCHANGE
    if a.site == 'btl':
        after_fp = poem_fingerprint(btl_extract(new_src))
    else:
        after_fp = poem_fingerprint([{'id': 'quynh-cafe', 'chapters': [{'label': None, 'poems': [
            {'title': p['ten'], 'lines': [str(x) for x in p['dong']]} for p in data2]}]}])
    os.makedirs(os.path.dirname(state_path), exist_ok=True)
    json.dump({'file': rel, 'poem_sha256': after_fp, 'file_sha256': new_hash,
               'doc_sha256': sha(json.dumps(parsed, sort_keys=True)),
               'base_commit': base, 'at': time.strftime('%Y-%m-%dT%H:%M:%S%z')},
              open(state_path, 'w'), ensure_ascii=False, indent=2)
    git('add', rel, os.path.relpath(state_path, repo))
    git('commit', '-m', 'Tho: cap nhat tu ban chinh (%d bai)' % len(changes))
    sha_c = git('rev-parse', 'HEAD')
    print('COMMITTED %s on %s (base %s)' % (sha_c[:7], branch if a.mode == 'branch' else cur_branch, base[:7]))
    print('FILES: %s, %s' % (rel, os.path.relpath(state_path, repo)))
    if a.push:
        ref = branch if a.mode == 'branch' else cur_branch
        try:
            tok = os.environ.get('DOC_SYNC_TOKEN') or os.environ.get('TOK')
            url = git('remote', 'get-url', 'origin')
            if tok and url.startswith('https://'):
                url = 'https://QuynhCafe:%s@%s' % (tok, url[len('https://'):])
            git('push', url, 'HEAD:refs/heads/%s' % ref)
            print('PUSHED to origin/%s' % ref)
        except RuntimeError as e:
            print('PUSH FAILED (commit %s exists locally): %s' % (sha_c[:7], e))
            return EXIT_GIT
    return EXIT_OK

if __name__ == '__main__':
    sys.exit(main())
