#!/usr/bin/env node
// test-top-level-review-by.js: review_by is enforced on top-level vocabulary
// entries, not only under signal_types (found at the 2026-12-08 review, #301).
//
// Each case copies the repository into a temporary directory, appends one
// top-level entry named zz_review_by_tmp to its vocabulary.yaml, and runs the
// real validator against that copy. Assertions read only the lines that name
// zz_review_by_tmp, so a case cannot pass or fail because of unrelated entries
// or the current date.
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const VALIDATOR = path.join(ROOT, 'scripts', 'validate-crosswalks.js')
const NAME = 'zz_review_by_tmp'

let passed = 0
let failed = 0
function check(label, cond, detail) {
  if (cond) { console.log(`  ✓ ${label}`); passed++ }
  else { console.log(`  ✗ ${label}${detail ? `\n      ${detail}` : ''}`); failed++ }
}

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'review-by-'))
const tree = path.join(base, 'tree')
fs.mkdirSync(tree)
for (const entry of ['vocabulary.yaml', 'crosswalk', 'fixtures', 'scripts']) {
  const src = path.join(ROOT, entry)
  if (!fs.existsSync(src)) continue
  if (fs.statSync(src).isDirectory()) copyDir(src, path.join(tree, entry))
  else fs.copyFileSync(src, path.join(tree, entry))
}
const originalVocab = fs.readFileSync(path.join(tree, 'vocabulary.yaml'), 'utf8')

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true })
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue
    const s = path.join(src, e.name)
    const d = path.join(dst, e.name)
    if (e.isDirectory()) copyDir(s, d)
    else if (e.isFile()) fs.copyFileSync(s, d)
  }
}

function runWith(block) {
  fs.writeFileSync(path.join(tree, 'vocabulary.yaml'), `${originalVocab}\n${NAME}:\n${block}`, 'utf8')
  let out
  try { out = execFileSync('node', [VALIDATOR, tree], { encoding: 'utf8' }) }
  catch (e) { out = `${e.stdout || ''}${e.stderr || ''}` }
  const lines = out.split('\n').filter((l) => l.includes(`${NAME}:`))
  return { errors: lines.filter((l) => l.startsWith('ERROR')), warns: lines.filter((l) => l.startsWith('WARN')) }
}

try {
  let r = runWith('  status: proposed\n  review_by: "2001-01-01"\n')
  check('proposed with a passed review_by is an error', r.errors.some((l) => l.includes('review_by 2001-01-01 passed')), r.errors.join(' | '))

  r = runWith('  status: reserved\n  review_by: "2001-01-01"\n')
  check('reserved with a passed review_by is an error', r.errors.some((l) => l.includes('review_by 2001-01-01 passed')), r.errors.join(' | '))

  r = runWith('  status: proposed\n  review_by: "2999-01-01"\n')
  check('proposed with a future review_by passes', r.errors.length === 0 && r.warns.length === 0, [...r.errors, ...r.warns].join(' | '))

  r = runWith('  status: proposed\n  review_by: "not a date"\n')
  check('an unparseable review_by is an error', r.errors.some((l) => l.includes('not a parseable ISO date')), r.errors.join(' | '))

  r = runWith('  status: proposed\n')
  check('proposed without review_by is not yet checked at top level', r.errors.length === 0 && r.warns.length === 0, [...r.errors, ...r.warns].join(' | '))

  r = runWith('  status: canonical\n')
  check('canonical needs no review_by', r.errors.length === 0 && r.warns.length === 0, [...r.errors, ...r.warns].join(' | '))

  r = runWith('  status: bogus\n')
  check('an invalid status is an error', r.errors.some((l) => l.includes('invalid status "bogus"')), r.errors.join(' | '))

  r = runWith('  note: no status here\n')
  check('an entry without status is not checked', r.errors.length === 0 && r.warns.length === 0, [...r.errors, ...r.warns].join(' | '))
} finally {
  fs.rmSync(base, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
