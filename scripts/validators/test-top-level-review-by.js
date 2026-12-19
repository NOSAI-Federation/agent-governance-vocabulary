#!/usr/bin/env node
// test-top-level-review-by.js: review_by is enforced on top-level vocabulary
// entries, not only under signal_types (found at the 2026-12-08 review, #301).
//
// Each case copies the repository into a temporary directory, appends one
// top-level entry named zz_review_by_tmp to its vocabulary.yaml, and runs the
// real validator against that copy. Assertions read only the lines that name
// zz_review_by_tmp, so a case cannot pass or fail because of unrelated entries
// or the current date. Each case first requires that the validator completed,
// and a control shows a run that cannot complete is not counted as a pass.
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

// The validator ends every completed run with a PASS: or FAIL: summary line.
// A run without one crashed or stopped early, so its absence of errors means
// nothing. Every case requires the summary before reading any other line.
const SUMMARY = /^(PASS|FAIL): \d+ error/m

// now: optional ISO instant the validator's clock is fixed to, through a
// preload module that replaces Date.now, so the date boundary is testable.
function runWith(block, now, vocabText) {
  const text = vocabText !== undefined ? vocabText : `${originalVocab}\n${NAME}:\n${block}`
  fs.writeFileSync(path.join(tree, 'vocabulary.yaml'), text, 'utf8')
  const args = now ? ['-r', CLOCK, VALIDATOR, tree] : [VALIDATOR, tree]
  let out
  let status = 0
  try { out = execFileSync('node', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ZZ_NOW: now || '' } }) }
  catch (e) { out = `${e.stdout || ''}${e.stderr || ''}`; status = e.status === undefined ? 1 : e.status }
  const completed = SUMMARY.test(out)
  const lines = out.split('\n').filter((l) => l.includes(`${NAME}:`))
  return { completed, status, errors: lines.filter((l) => l.startsWith('ERROR')), warns: lines.filter((l) => l.startsWith('WARN')) }
}

const CLOCK = path.join(base, 'fixed-clock.js')
fs.writeFileSync(CLOCK, "const t = Date.parse(process.env.ZZ_NOW); if (!Number.isNaN(t)) Date.now = () => t\n", 'utf8')

// A case only counts if the validator completed. Without this, a crash would
// leave no lines naming the planted entry and every "no error" case would pass.
function ran(label, r) {
  if (!r.completed) { check(`${label} (validator did not complete, exit ${r.status})`, false); return false }
  return true
}

try {
  // Control: a run that cannot complete must not count as a pass.
  let r = runWith(null, undefined, 'signal_types: [unclosed\n')
  check('control: a validator that does not complete is detected', !r.completed, `completed=${r.completed} status=${r.status}`)

  r = runWith('  status: proposed\n  review_by: "2001-01-01"\n')
  if (ran('proposed with a passed review_by is an error', r)) check('proposed with a passed review_by is an error', r.errors.some((l) => l.includes('review_by 2001-01-01 passed')), r.errors.join(' | '))

  r = runWith('  status: reserved\n  review_by: "2001-01-01"\n')
  if (ran('reserved with a passed review_by is an error', r)) check('reserved with a passed review_by is an error', r.errors.some((l) => l.includes('review_by 2001-01-01 passed')), r.errors.join(' | '))

  r = runWith('  status: proposed\n  review_by: "2999-01-01"\n')
  if (ran('proposed with a future review_by passes', r)) check('proposed with a future review_by passes', r.errors.length === 0 && r.warns.length === 0, [...r.errors, ...r.warns].join(' | '))

  r = runWith('  status: proposed\n  review_by: 2001-01-01\n')
  if (ran('an unquoted passed date is an error', r)) check('an unquoted passed date is an error', r.errors.some((l) => l.includes('review_by 2001-01-01 passed')), r.errors.join(' | '))

  r = runWith('  status: proposed\n  review_by: 2999-01-01\n')
  if (ran('an unquoted future date passes', r)) check('an unquoted future date passes', r.errors.length === 0, r.errors.join(' | '))

  r = runWith('  status: proposed\n  review_by: "2030-06-15"\n', '2030-06-15T00:00:00.000Z')
  if (ran('at exactly 00:00:00.000Z on review_by the entry still passes', r)) check('at exactly 00:00:00.000Z on review_by the entry still passes', r.errors.length === 0, r.errors.join(' | '))

  r = runWith('  status: proposed\n  review_by: "2030-06-15"\n', '2030-06-15T00:00:00.001Z')
  if (ran('one millisecond later the entry fails', r)) check('one millisecond later the entry fails', r.errors.some((l) => l.includes('review_by 2030-06-15 passed')), r.errors.join(' | '))

  r = runWith('  status: proposed\n  review_by: "not a date"\n')
  if (ran('an unparseable review_by is an error', r)) check('an unparseable review_by is an error', r.errors.some((l) => l.includes('not a parseable ISO date')), r.errors.join(' | '))

  r = runWith('  status: proposed\n')
  if (ran('proposed without review_by is not yet checked at top level', r)) check('proposed without review_by is not yet checked at top level', r.errors.length === 0 && r.warns.length === 0, [...r.errors, ...r.warns].join(' | '))

  r = runWith('  status: canonical\n')
  if (ran('canonical needs no review_by', r)) check('canonical needs no review_by', r.errors.length === 0 && r.warns.length === 0, [...r.errors, ...r.warns].join(' | '))

  r = runWith('  status: bogus\n')
  if (ran('an invalid status is an error', r)) check('an invalid status is an error', r.errors.some((l) => l.includes('invalid status "bogus"')), r.errors.join(' | '))

  r = runWith('  note: no status here\n')
  if (ran('an entry without status is not checked', r)) check('an entry without status is not checked', r.errors.length === 0 && r.warns.length === 0, [...r.errors, ...r.warns].join(' | '))
} finally {
  fs.rmSync(base, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
