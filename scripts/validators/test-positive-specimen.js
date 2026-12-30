#!/usr/bin/env node
// test-positive-specimen.js: a fixture's positive_specimen must lead to a
// regular file inside the data root (follow-up to #304).
//
// The data tree is copied into a temporary directory and the real validator
// runs against that copy, so nothing is written to the repository. Each case
// reads only the lines that name its own fixture, so unrelated errors and the
// current date cannot change its result, and counts only if the validator
// reached its summary line, so a crash is never read as "no error".
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const VALIDATOR = path.join(ROOT, 'scripts', 'validate-crosswalks.js')
const SUMMARY = /^(PASS|FAIL): \d+ error/m
const COMMITTED = path.join('fixtures', 'nobulex-bilateral', 'negative-vectors.json')
const PLANTED = path.join('fixtures', 'zz-positive-specimen-tmp', 'negatives.json')

let passed = 0
let failed = 0
function check(label, cond, detail) {
  if (cond) { console.log(`  ✓ ${label}`); passed++ }
  else { console.log(`  ✗ ${label}${detail ? `\n      ${detail}` : ''}`); failed++ }
}

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'positive-specimen-'))
const tree = path.join(base, 'tree')
const at = (...parts) => path.join(tree, ...parts)

// Errors the validator reports on one fixture, or null if it did not complete.
function errorsOn(fixture) {
  const r = spawnSync(process.execPath, [VALIDATOR, tree], { encoding: 'utf8' })
  const out = `${r.stdout || ''}${r.stderr || ''}`
  if (!SUMMARY.test(out)) return null
  return out.split('\n').filter(l => l.startsWith('ERROR') && l.includes(fixture))
}

function passes(label, fixture) {
  const errors = errorsOn(fixture)
  check(label, errors !== null && errors.length === 0, errors ? errors.join(' | ') : 'validator did not complete')
}

function fails(label, fixture, text) {
  const errors = errorsOn(fixture)
  check(label, errors !== null && errors.length === 1 && errors[0].includes('positive_specimen') && errors[0].includes(text),
    errors ? errors.join(' | ') || 'no error' : 'validator did not complete')
}

// A minimal fixture that passes every other check, so positive_specimen is the
// only thing a case changes. No argument plants a fixture without the key.
function plant(...specimen) {
  const doc = {
    scope: {
      profile: 'test',
      normative_status: 'non_normative',
      source_crosswalk: 'crosswalk/nobulex.yaml',
      calibration_owner: 'test-positive-specimen.js',
      evidence_basis: 'Temporary fixture written and deleted by test-positive-specimen.js.'
    }
  }
  if (specimen.length > 0) doc.positive_specimen = specimen[0]
  fs.writeFileSync(at(PLANTED), JSON.stringify(doc), 'utf8')
}

console.log('positive_specimen resolves')
try {
  for (const entry of ['vocabulary.yaml', 'crosswalk', 'fixtures']) {
    fs.cpSync(path.join(ROOT, entry), at(entry), { recursive: true })
  }

  passes('the committed nobulex fixture passes', COMMITTED)
  const specimen = at(path.dirname(COMMITTED), 'specimen-wallclock.json')
  fs.renameSync(specimen, `${specimen}.moved`)
  fails('the same fixture fails once its specimen is renamed', COMMITTED, "'specimen-wallclock.json' does not exist")
  fs.renameSync(`${specimen}.moved`, specimen)

  fs.mkdirSync(at(path.dirname(PLANTED)))
  plant()
  passes('a fixture without positive_specimen is not checked', PLANTED)
  plant('../nobulex-bilateral/specimen-wallclock.json')
  passes('a specimen in another fixture directory passes', PLANTED)
  plant('specimen-wallclock.json')
  fails('a name is resolved from its own fixture, not from any directory', PLANTED, 'does not exist')
  plant('../nobulex-bilateral')
  fails('a directory is an error', PLANTED, 'is not a regular file')
  fs.writeFileSync(path.join(base, 'outside.json'), '{}', 'utf8')
  plant('../../../outside.json')
  fails('an existing file outside the data root is an error', PLANTED, 'resolves outside the data root')
  for (const value of ['', '  ', null, 7, ['specimen-wallclock.json']]) {
    plant(value)
    fails(`${JSON.stringify(value)} is an error`, PLANTED, 'must be a nonempty string')
  }

  // Control: a run that cannot complete must not count as a pass.
  fs.writeFileSync(at('vocabulary.yaml'), 'signal_types: [unclosed\n', 'utf8')
  check('control: a validator that does not complete is detected', errorsOn(PLANTED) === null)
} finally {
  fs.rmSync(base, { recursive: true, force: true })
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
