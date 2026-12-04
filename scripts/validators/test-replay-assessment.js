#!/usr/bin/env node
// test-replay-assessment.js — executable acceptance criteria for #267, the
// replay_class assessment marker.
//
// Rules under test (scripts/validate-crosswalks.js, checkReplayAssessment):
//   A. replay_class decision_replay or fingerprint_only requires
//      replay_class_assessment.
//   B. replay_class_assessment is "unassessed" or the vocabulary's
//      descriptor_dimensions.replay_class.criteria_revision.
//   C. Any value other than "unassessed" requires replay_class_assessment_ref,
//      a string starting with https://.
//   D. Either key beside no replay_class, or beside full_replay / no_replay
//      only, is an error.
//
// Rule A is an error only when the loaded vocabulary.yaml has a string
// descriptor_dimensions.replay_class.criteria_revision, and a warning when it
// has none. This file must pass unchanged on a tree with no criteria_revision
// (the validator-first PR) and on one that defines it (the data PR), so no case
// depends on the repo's own vocabulary.yaml being in either state. Every case
// runs the real validator against a temporary data root (the validator's
// positional argument) holding one temporary crosswalk and a vocabulary derived
// from the real vocabulary.yaml:
//   strict:  criteria_revision is a string (the real one, if defined; else a
//            test value), so Rule A is an error.
//   lenient: criteria_revision removed, so Rule A is a warning.
// In both, every decision_replay / fingerprint_only block under the
// vocabulary's own signal_types carries replay_class_assessment: unassessed, so
// the vocabulary itself is clean and only the fixture is under test.
// Two mutation checks run copies of the validator: one with Rule A removed, one
// with the strict switch forced off. Each must flip a strict-mode failure.
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const yaml = require('js-yaml')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const VALIDATOR = path.join(ROOT, 'scripts', 'validate-crosswalks.js')
const FIXTURE_NAME = 'zz-replay-assessment-tmp.yaml'

const REAL_VOCAB = yaml.load(fs.readFileSync(path.join(ROOT, 'vocabulary.yaml'), 'utf8'))
const REAL_REV = REAL_VOCAB.descriptor_dimensions.replay_class.criteria_revision
const REV = typeof REAL_REV === 'string' ? REAL_REV : 'zz-replay-criteria-test'
const ASSESSED = new Set(['decision_replay', 'fingerprint_only'])

let passed = 0
let failed = 0

function check(name, cond, detail) {
  if (cond) { console.log(`  ✓ ${name}`); passed++ }
  else { console.log(`  ✗ ${name}${detail ? `\n      ${detail}` : ''}`); failed++ }
}

function exec(validator, args) {
  try {
    const out = execFileSync('node', [validator, ...args], { encoding: 'utf8', cwd: ROOT })
    return { exit: 0, out }
  } catch (e) {
    return { exit: e.status === undefined ? 1 : e.status, out: `${e.stdout || ''}${e.stderr || ''}` }
  }
}

// A deep copy of the real vocabulary with criteria_revision set (rev a string)
// or removed (rev null), and the marker added to the vocabulary's own assessed
// signal_types blocks where missing. `edit` may change the copy further.
function makeVocab(rev, edit) {
  const v = JSON.parse(JSON.stringify(REAL_VOCAB))
  // JSON round trip turns Date into an ISO string; review_by stays parseable.
  if (rev === null) delete v.descriptor_dimensions.replay_class.criteria_revision
  else v.descriptor_dimensions.replay_class.criteria_revision = rev
  for (const entry of Object.values(v.signal_types || {})) {
    const dims = entry && entry.descriptor_dimensions
    if (!dims || typeof dims !== 'object') continue
    const rc = Array.isArray(dims.replay_class) ? dims.replay_class : [dims.replay_class]
    if (rc.some(x => ASSESSED.has(x)) && !('replay_class_assessment' in dims)) dims.replay_class_assessment = 'unassessed'
  }
  if (edit) edit(v)
  return yaml.dump(v, { lineWidth: -1, noRefs: true })
}
const STRICT_VOCAB = makeVocab(REV)
const LENIENT_VOCAB = makeVocab(null)

// Run a validator against a temporary data root holding the given
// vocabulary.yaml text and one crosswalk. The filename must NOT begin with an
// underscore (those are negative fixtures, which invert results).
function runWithRoot(vocabText, yamlText, validator = VALIDATOR) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-assessment-'))
  try {
    fs.writeFileSync(path.join(dir, 'vocabulary.yaml'), vocabText, 'utf8')
    fs.mkdirSync(path.join(dir, 'crosswalk'))
    fs.writeFileSync(path.join(dir, 'crosswalk', FIXTURE_NAME), yamlText, 'utf8')
    return exec(validator, [dir])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
// Strict mode by default: most rules are stated against a vocabulary that
// defines criteria_revision.
const runWith = (yamlText, validator = VALIDATOR) => runWithRoot(STRICT_VOCAB, yamlText, validator)
const runLenient = yamlText => runWithRoot(LENIENT_VOCAB, yamlText)

function fixtureLines(out, name = FIXTURE_NAME) {
  return out.split('\n').filter(l => l.includes(name))
}
function errorAt(out, needle, name = FIXTURE_NAME) {
  return fixtureLines(out, name).some(l => /^ERROR/.test(l) && l.includes(needle))
}
function warnAt(out, needle, name = FIXTURE_NAME) {
  return fixtureLines(out, name).some(l => /^WARN/.test(l) && l.includes(needle))
}
function noFixtureLines(out, name = FIXTURE_NAME) {
  return fixtureLines(out, name).length === 0
}

const HEAD = `system:
  name: zz-replay-assessment-tmp
  repo: "https://example.invalid/repo"
version: "0.0.1"
source: "https://example.invalid/spec"
signal_types:
  governance_attestation:
    canonical: governance_attestation
    internal: "test row"
    match: exact
    notes: |
      Temporary fixture for the #267 acceptance criteria. Written and deleted
      by scripts/validators/test-replay-assessment.js.
`

// Top-level flat block with the given body lines (two-space indented).
const flat = body => `${HEAD}descriptor_dimensions:\n${body}`

console.log('\n#267 — replay_class assessment marker\n')
console.log(`  (repo vocabulary.yaml criteria_revision: ${JSON.stringify(REAL_REV)}; strict-mode tests use ${JSON.stringify(REV)})\n`)
{
  const s = runWith(flat('  refusal_authority: issuer\n'))
  check('0. baseline: strict vocabulary in a temporary root exits 0', s.exit === 0, `exit=${s.exit}\n${s.out.split('\n').filter(l => /^ERROR/.test(l)).join('\n')}`)
  const l = runLenient(flat('  refusal_authority: issuer\n'))
  check('0. baseline: lenient vocabulary in a temporary root exits 0', l.exit === 0, `exit=${l.exit}\n${l.out.split('\n').filter(l => /^ERROR/.test(l)).join('\n')}`)
}

// 1. decision_replay without the key.
const CASE1 = flat('  replay_class: decision_replay\n')
{
  const r = runWith(CASE1)
  check('1. decision_replay without the marker: exits non-zero', r.exit !== 0, `exit=${r.exit}`)
  check('1. decision_replay without the marker: error names the path',
    errorAt(r.out, 'descriptor_dimensions.replay_class: "decision_replay" requires replay_class_assessment'))
}

// 2. fingerprint_only without the key.
{
  const r = runWith(flat('  replay_class: fingerprint_only\n'))
  check('2. fingerprint_only without the marker: exits non-zero', r.exit !== 0, `exit=${r.exit}`)
  check('2. fingerprint_only without the marker: error names the path',
    errorAt(r.out, 'descriptor_dimensions.replay_class: "fingerprint_only" requires replay_class_assessment'))
}

// 3. A list containing decision_replay without the key.
{
  const r = runWith(flat('  replay_class:\n    - full_replay\n    - decision_replay\n'))
  check('3. list containing decision_replay without the marker: exits non-zero', r.exit !== 0, `exit=${r.exit}`)
  check('3. list containing decision_replay without the marker: error names the path',
    errorAt(r.out, 'descriptor_dimensions.replay_class: ["full_replay","decision_replay"] requires replay_class_assessment'))
}

// 4. unassessed passes, for both classes and for a list.
for (const [label, body] of [
  ['decision_replay', '  replay_class: decision_replay\n  replay_class_assessment: unassessed\n'],
  ['fingerprint_only', '  replay_class: fingerprint_only\n  replay_class_assessment: unassessed\n'],
  ['list', '  replay_class: [full_replay, decision_replay]\n  replay_class_assessment: unassessed\n'],
]) {
  const r = runWith(flat(body))
  check(`4. ${label} with unassessed: exits 0`, r.exit === 0, `exit=${r.exit}\n${fixtureLines(r.out).join('\n')}`)
  check(`4. ${label} with unassessed: no diagnostic on this fixture`, noFixtureLines(r.out), fixtureLines(r.out).join('\n'))
}

// 5. The criteria revision without a ref.
{
  const r = runWith(flat(`  replay_class: decision_replay\n  replay_class_assessment: ${REV}\n`))
  check('5. criteria revision without a ref: exits non-zero', r.exit !== 0, `exit=${r.exit}`)
  check('5. criteria revision without a ref: error names the ref key',
    errorAt(r.out, 'descriptor_dimensions.replay_class_assessment_ref: required'))
}

// 6. The criteria revision with an https ref passes.
{
  const r = runWith(flat(`  replay_class: decision_replay\n  replay_class_assessment: ${REV}\n  replay_class_assessment_ref: "https://example.invalid/review/1"\n`))
  check('6. criteria revision with an https ref: exits 0', r.exit === 0, `exit=${r.exit}\n${fixtureLines(r.out).join('\n')}`)
  check('6. criteria revision with an https ref: no diagnostic on this fixture', noFixtureLines(r.out), fixtureLines(r.out).join('\n'))
}

// 7. The criteria revision with an http ref.
{
  const r = runWith(flat(`  replay_class: fingerprint_only\n  replay_class_assessment: ${REV}\n  replay_class_assessment_ref: "http://example.invalid/review/1"\n`))
  check('7. criteria revision with an http ref: exits non-zero', r.exit !== 0, `exit=${r.exit}`)
  check('7. criteria revision with an http ref: error names the ref key',
    errorAt(r.out, 'descriptor_dimensions.replay_class_assessment_ref: must be a string starting with https://'))
}

// 8. A wrong revision string, even with a valid ref.
for (const bad of ['"#255"', 'replay-criteria-0', 'assessed']) {
  const r = runWith(flat(`  replay_class: decision_replay\n  replay_class_assessment: ${bad}\n  replay_class_assessment_ref: "https://example.invalid/review/1"\n`))
  check(`8. wrong revision ${bad}: exits non-zero`, r.exit !== 0, `exit=${r.exit}`)
  check(`8. wrong revision ${bad}: error names the marker`,
    errorAt(r.out, 'descriptor_dimensions.replay_class_assessment: ') && errorAt(r.out, 'is not allowed'))
}

// 9. The key next to full_replay (and no_replay, and the ref key alone).
for (const [label, body, expected] of [
  ['marker beside full_replay', '  replay_class: full_replay\n  replay_class_assessment: unassessed\n', 'descriptor_dimensions.replay_class_assessment: replay_class is "full_replay"'],
  ['marker beside no_replay', '  replay_class: no_replay\n  replay_class_assessment: unassessed\n', 'descriptor_dimensions.replay_class_assessment: replay_class is "no_replay"'],
  ['ref beside [full_replay, no_replay]', '  replay_class: [full_replay, no_replay]\n  replay_class_assessment_ref: "https://example.invalid/r"\n', 'descriptor_dimensions.replay_class_assessment_ref: replay_class is ["full_replay","no_replay"]'],
]) {
  const r = runWith(flat(body))
  check(`9. ${label}: exits non-zero`, r.exit !== 0, `exit=${r.exit}`)
  check(`9. ${label}: error says it annotates nothing`,
    fixtureLines(r.out).some(l => /^ERROR/.test(l) && l.includes(expected) && l.includes('annotates nothing')),
    fixtureLines(r.out).join('\n'))
}

// 10. The key in a block without replay_class.
{
  const r = runWith(flat('  refusal_authority: issuer\n  replay_class_assessment: unassessed\n'))
  check('10. marker without replay_class: exits non-zero', r.exit !== 0, `exit=${r.exit}`)
  check('10. marker without replay_class: error says it annotates nothing',
    errorAt(r.out, 'descriptor_dimensions.replay_class_assessment: no replay_class in this block'))
  check('10. marker without replay_class: not misreported as an unknown dimension',
    !errorAt(r.out, 'not a descriptor dimension'))
}

// 11. The rules apply in each traversal shape. Each shape is run twice: the
// marker missing (error at that shape's path) and the marker present (clean).
const SHAPES = [
  {
    name: 'top-level flat',
    make: m => `${HEAD}descriptor_dimensions:\n  replay_class: decision_replay\n${m ? '  replay_class_assessment: unassessed\n' : ''}  refusal_authority: issuer\n`,
    at: 'descriptor_dimensions.replay_class:',
  },
  {
    name: 'top-level per-signal (nested)',
    make: m => `${HEAD}descriptor_dimensions:\n  governance_attestation:\n    replay_class: fingerprint_only\n${m ? '    replay_class_assessment: unassessed\n' : ''}    refusal_authority: issuer\n`,
    at: 'descriptor_dimensions.governance_attestation.replay_class:',
  },
  {
    name: 'top-level per-signal with a sibling *_notes key',
    make: m => `${HEAD}descriptor_dimensions:\n  governance_attestation:\n    replay_class: decision_replay\n${m ? '    replay_class_assessment: unassessed\n' : ''}  replay_class_notes: Prose beside the per-signal block.\n`,
    at: 'descriptor_dimensions.governance_attestation.replay_class:',
  },
  {
    name: 'signal_types.<key>.descriptor_dimensions',
    make: m => `${HEAD}    descriptor_dimensions:\n      replay_class: decision_replay\n${m ? '      replay_class_assessment: unassessed\n' : ''}`,
    at: 'signal_types.governance_attestation.descriptor_dimensions.replay_class:',
  },
  {
    name: 'mappings[].descriptor_dimensions (alternative format)',
    make: m => `system:\n  name: zz-replay-assessment-tmp\n  repo: "https://example.invalid/repo"\nmappings:\n  - canonical: governance_attestation\n    internal: "test row"\n    match: exact\n  - canonical: governance_attestation\n    internal: "second row"\n    match: exact\n    descriptor_dimensions:\n      replay_class: decision_replay\n${m ? '      replay_class_assessment: unassessed\n' : ''}`,
    at: 'mappings.1.descriptor_dimensions.replay_class:',
  },
  {
    name: 'top-level flat in an alternative-format file',
    make: m => `system:\n  name: zz-replay-assessment-tmp\n  repo: "https://example.invalid/repo"\nmappings:\n  - canonical: governance_attestation\n    internal: "test row"\n    match: exact\ndescriptor_dimensions:\n  replay_class: fingerprint_only\n${m ? '  replay_class_assessment: unassessed\n' : ''}`,
    at: 'descriptor_dimensions.replay_class:',
  },
]
for (const s of SHAPES) {
  const bad = runWith(s.make(false))
  check(`11. ${s.name}: missing marker exits non-zero`, bad.exit !== 0, `exit=${bad.exit}`)
  check(`11. ${s.name}: missing marker reported at ${s.at}`,
    errorAt(bad.out, `${s.at} "`) && errorAt(bad.out, 'requires replay_class_assessment'),
    fixtureLines(bad.out).join('\n'))
  const good = runWith(s.make(true))
  check(`11. ${s.name}: with the marker exits 0`, good.exit === 0, `exit=${good.exit}\n${fixtureLines(good.out).join('\n')}`)
  check(`11. ${s.name}: with the marker no diagnostic on this fixture`, noFixtureLines(good.out), fixtureLines(good.out).join('\n'))
}
// Rule D also reaches a marker stranded beside per-signal sub-blocks.
{
  const r = runWith(`${HEAD}descriptor_dimensions:\n  governance_attestation:\n    replay_class: full_replay\n  replay_class_assessment: unassessed\n`)
  check('11. marker stranded beside per-signal blocks: exits non-zero', r.exit !== 0, `exit=${r.exit}`)
  check('11. marker stranded beside per-signal blocks: reported at the top-level path',
    errorAt(r.out, 'descriptor_dimensions.replay_class_assessment: no replay_class in this block'))
  check('11. marker stranded beside per-signal blocks: not reported as mixed shape', !errorAt(r.out, 'mixed shape'))
}

// 12. A vocabulary.yaml signal_types entry with fingerprint_only and no marker:
// an error in strict mode, a warning in lenient mode.
const CLEAN_CROSSWALK = flat('  replay_class: decision_replay\n  replay_class_assessment: unassessed\n')
const VOCAB_SIG = Object.keys(REAL_VOCAB.signal_types || {}).find(k => {
  const d = REAL_VOCAB.signal_types[k] && REAL_VOCAB.signal_types[k].descriptor_dimensions
  return d && d.replay_class === 'fingerprint_only'
})
check('12. vocabulary.yaml has a signal_types entry with replay_class fingerprint_only', typeof VOCAB_SIG === 'string')
if (typeof VOCAB_SIG === 'string') {
  const drop = v => { delete v.signal_types[VOCAB_SIG].descriptor_dimensions.replay_class_assessment }
  const at = `signal_types.${VOCAB_SIG}.descriptor_dimensions.replay_class: "fingerprint_only" requires replay_class_assessment`
  const r = runWithRoot(makeVocab(REV, drop), CLEAN_CROSSWALK)
  check(`12. strict: vocabulary ${VOCAB_SIG} without the marker exits non-zero`, r.exit !== 0, `exit=${r.exit}`)
  check(`12. strict: error names vocabulary.yaml and the path`, errorAt(r.out, at, 'vocabulary.yaml'))
  const l = runWithRoot(makeVocab(null, drop), CLEAN_CROSSWALK)
  check(`12. lenient: vocabulary ${VOCAB_SIG} without the marker exits 0`, l.exit === 0, `exit=${l.exit}`)
  check(`12. lenient: warning names vocabulary.yaml and the path`, warnAt(l.out, at, 'vocabulary.yaml'))
}

// Rule B reads criteria_revision from vocabulary.yaml rather than a constant:
// with the revision renamed, the old string fails and the new one passes.
{
  const NEW_REV = 'zz-replay-criteria-renamed'
  const renamed = makeVocab(NEW_REV)
  const withRef = v => flat(`  replay_class: decision_replay\n  replay_class_assessment: ${v}\n  replay_class_assessment_ref: "https://example.invalid/review/1"\n`)
  const oldRev = runWithRoot(renamed, withRef(REV))
  check('Rule B source: the old revision fails once the vocabulary renames it', oldRev.exit !== 0 && errorAt(oldRev.out, 'is not allowed'), `exit=${oldRev.exit}`)
  const newRev = runWithRoot(renamed, withRef(NEW_REV))
  check('Rule B source: the renamed revision passes', newRev.exit === 0, `exit=${newRev.exit}\n${fixtureLines(newRev.out).join('\n')}`)
}

// 13. The strict switch. With no criteria_revision in vocabulary.yaml, a
// missing marker is a warning and the run exits 0; with one, it is an error.
// Every other rule is unchanged in lenient mode.
{
  const a = runLenient(CASE1)
  check('13a. no criteria_revision, marker missing: exits 0', a.exit === 0, `exit=${a.exit}\n${fixtureLines(a.out).join('\n')}`)
  check('13a. no criteria_revision, marker missing: WARN names the path',
    warnAt(a.out, 'descriptor_dimensions.replay_class: "decision_replay" requires replay_class_assessment'), fixtureLines(a.out).join('\n'))
  check('13a. no criteria_revision, marker missing: no ERROR on this fixture', !fixtureLines(a.out).some(l => /^ERROR/.test(l)))
  const b = runWith(CASE1)
  check('13b. criteria_revision present, marker missing: exits non-zero', b.exit !== 0, `exit=${b.exit}`)
  check('13b. criteria_revision present, marker missing: ERROR names the path',
    errorAt(b.out, 'descriptor_dimensions.replay_class: "decision_replay" requires replay_class_assessment'))
  const nonString = runWithRoot(makeVocab(null, v => { v.descriptor_dimensions.replay_class.criteria_revision = 1 }), CASE1)
  check('13. a non-string criteria_revision does not switch strict mode on', nonString.exit === 0 && warnAt(nonString.out, 'requires replay_class_assessment'), `exit=${nonString.exit}`)
  for (const [label, body, ok] of [
    ['lenient: unassessed passes', '  replay_class: decision_replay\n  replay_class_assessment: unassessed\n', true],
    ['lenient: a revision string is not allowed', `  replay_class: decision_replay\n  replay_class_assessment: ${REV}\n  replay_class_assessment_ref: "https://example.invalid/review/1"\n`, false],
    ['lenient: marker beside full_replay is still an error', '  replay_class: full_replay\n  replay_class_assessment: unassessed\n', false],
    ['lenient: ref without the marker is still an error', '  replay_class: decision_replay\n  replay_class_assessment_ref: "https://example.invalid/r"\n', false],
  ]) {
    const r = runLenient(flat(body))
    check(`13. ${label}`, ok ? (r.exit === 0 && noFixtureLines(r.out)) : (r.exit !== 0 && fixtureLines(r.out).some(l => /^ERROR/.test(l))),
      `exit=${r.exit}\n${fixtureLines(r.out).join('\n')}`)
  }
}

// Mutation checks: copies of the validator with Rule A removed, and with the
// strict switch forced off, must each let case 1 through in strict mode. If
// either does not flip, case 1 is not shown to depend on that code.
function withMutant(src, fn) {
  const mutant = path.join(ROOT, 'scripts', 'zz-validate-mutant-tmp.js')
  fs.writeFileSync(mutant, src, 'utf8')
  try { fn(mutant) } finally { fs.unlinkSync(mutant) }
}
{
  const src = fs.readFileSync(VALIDATOR, 'utf8')
  const ruleA = /\n\s*\/\/ Rule A\n\s*reportMissingReplayMarker\(file, `\$\{dotPathPrefix\}\.replay_class: [^\n]*\n/
  check('mutation: Rule A located in the validator source', ruleA.test(src))
  withMutant(src.replace(ruleA, '\n'), mutant => {
    const r = runWith(CASE1, mutant)
    check('mutation: with Rule A removed, case 1 exits 0', r.exit === 0, `exit=${r.exit}\n${fixtureLines(r.out).join('\n')}`)
    check('mutation: with Rule A removed, case 1 has no requires-marker diagnostic', !fixtureLines(r.out).some(l => l.includes('requires replay_class_assessment')))
  })
  const strictLine = "const replayStrict = typeof replayCriteriaRevision === 'string'\n"
  check('mutation: strict switch located in the validator source', src.split(strictLine).length === 2)
  withMutant(src.replace(strictLine, 'const replayStrict = false\n'), mutant => {
    const r = runWith(CASE1, mutant)
    check('mutation: with the strict switch off, case 1 exits 0', r.exit === 0, `exit=${r.exit}\n${fixtureLines(r.out).join('\n')}`)
    check('mutation: with the strict switch off, case 1 is a warning', warnAt(r.out, 'requires replay_class_assessment'))
  })
}

console.log(`\n${passed} passed, ${failed} failed\n`)
process.exit(failed === 0 ? 0 : 1)
