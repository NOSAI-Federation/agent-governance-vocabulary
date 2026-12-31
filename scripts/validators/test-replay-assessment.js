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
// Rule A is an error when the loaded vocabulary.yaml has an own key
// descriptor_dimensions.replay_class.criteria_revision, and a warning when it
// has none. A present criteria_revision that is not a non-empty string matching
// /^[a-z0-9][a-z0-9.-]*$/ is an error on vocabulary.yaml and keeps Rule A
// strict (16). This file must pass unchanged on a tree with no criteria_revision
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
// Traversal is a full walk (14, 19): every replay_class key at any depth in a
// crosswalk and in the whole of vocabulary.yaml, except that the vocabulary's
// descriptor_dimensions and its dimension definitions are not declarations. A
// replay_class value must be a string or a flat list of strings, an error in
// both modes (15).
// The validator always runs from a temporary base checkout, as in the trusted
// CI job, with an explicit base vocabulary.yaml or none, so no case depends on
// the repo's own vocabulary.yaml. Once the base has a valid criteria_revision,
// a PR vocabulary that deletes, renames or breaks it is an error and Rule A
// stays strict (17). The vocabulary checks run even with no crosswalk files
// (18).
// Five mutation checks run copies of the validator: Rule A removed, the strict
// switch forced off, the shape rule removed, the base switch removed, and the
// vocabulary walk limited to signal_types. Each must flip a failure.
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const yaml = require('js-yaml')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const VALIDATOR = path.join(ROOT, 'scripts', 'validate-crosswalks.js')
const VALIDATOR_SRC = fs.readFileSync(VALIDATOR, 'utf8')
const MATCH_TYPES_SRC = fs.readFileSync(path.join(ROOT, 'scripts', 'match-types.js'), 'utf8')
const REPO_PATH_SRC = fs.readFileSync(path.join(ROOT, 'scripts', 'repo-path.js'), 'utf8')
// The node_modules directory js-yaml was loaded from (…/node_modules/js-yaml/…).
const YAML_NODE_MODULES = (() => {
  const parts = require.resolve('js-yaml').split(path.sep)
  return parts.slice(0, parts.lastIndexOf('node_modules') + 1).join(path.sep)
})()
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
    // NODE_PATH: the validator copy sits in a temporary base checkout with no
    // node_modules of its own. It gets the node_modules this test resolved
    // js-yaml from, ahead of any inherited NODE_PATH.
    const env = { ...process.env, NODE_PATH: [YAML_NODE_MODULES, process.env.NODE_PATH].filter(Boolean).join(path.delimiter) }
    const out = execFileSync('node', [validator, ...args], { encoding: 'utf8', cwd: ROOT, env })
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
// vocabulary.yaml text and one crosswalk (none when yamlText is null). The
// filename must NOT begin with an underscore (those are negative fixtures,
// which invert results).
// The validator runs as it does in the trusted CI job: from a separate base
// checkout (a temporary directory holding a copy of the validator source,
// possibly a mutant) whose own vocabulary.yaml is the base branch's. That base
// vocabulary is baseVocabText, or absent when null (the default), so no case
// depends on the repo's own vocabulary.yaml.
function runWithRoot(vocabText, yamlText, validatorSrc = VALIDATOR_SRC, baseVocabText = null) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-assessment-'))
  const dir = path.join(tmp, 'data')
  const base = path.join(tmp, 'base')
  try {
    fs.mkdirSync(path.join(dir, 'crosswalk'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'vocabulary.yaml'), vocabText, 'utf8')
    if (yamlText !== null) fs.writeFileSync(path.join(dir, 'crosswalk', FIXTURE_NAME), yamlText, 'utf8')
    fs.mkdirSync(path.join(base, 'scripts'), { recursive: true })
    fs.writeFileSync(path.join(base, 'scripts', 'validate-crosswalks.js'), validatorSrc, 'utf8')
    fs.writeFileSync(path.join(base, 'scripts', 'match-types.js'), MATCH_TYPES_SRC, 'utf8')
    fs.writeFileSync(path.join(base, 'scripts', 'repo-path.js'), REPO_PATH_SRC, 'utf8')
    if (baseVocabText !== null) fs.writeFileSync(path.join(base, 'vocabulary.yaml'), baseVocabText, 'utf8')
    return exec(path.join(base, 'scripts', 'validate-crosswalks.js'), [dir])
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
// Strict mode by default: most rules are stated against a vocabulary that
// defines criteria_revision.
const runWith = (yamlText, validatorSrc = VALIDATOR_SRC) => runWithRoot(STRICT_VOCAB, yamlText, validatorSrc)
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
  check('13. a non-string criteria_revision does not fall back to warning mode', nonString.exit !== 0 && errorAt(nonString.out, 'requires replay_class_assessment') && !warnAt(nonString.out, 'requires replay_class_assessment'), `exit=${nonString.exit}`)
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

// 14. Full-walk traversal (Codex review of 5e2ca9c). Every probe from the
// review, in strict mode: each unmarked declaration must now fail, at its own
// path. Where the encoding is otherwise accepted, the same input with the marker
// beside replay_class must pass clean, so the walk does not overreach.
const PROBE_ROW = { canonical: 'governance_attestation', internal: 'test', match: 'exact' }
const PROBE_BASE = { system: 'probe', mappings: [PROBE_ROW] }
const dumpDoc = d => yaml.dump(d, { lineWidth: -1, noRefs: true })
const M = { replay_class_assessment: 'unassessed' }
const CROSSWALK_PROBES = [
  ['flat-list', m => ({ ...PROBE_BASE, descriptor_dimensions: { replay_class: ['full_replay', 'decision_replay'], ...m } }),
    'descriptor_dimensions.replay_class: ["full_replay","decision_replay"] requires replay_class_assessment'],
  ['mapping-row', m => ({ system: 'probe', mappings: [{ ...PROBE_ROW, descriptor_dimensions: { replay_class: 'fingerprint_only', ...m } }] }),
    'mappings.0.descriptor_dimensions.replay_class: "fingerprint_only" requires replay_class_assessment'],
  ['nested-one', m => ({ ...PROBE_BASE, descriptor_dimensions: { governance_attestation: { replay_class: 'decision_replay', ...m } } }),
    'descriptor_dimensions.governance_attestation.replay_class: "decision_replay" requires replay_class_assessment'],
  ['nested-two', m => ({ ...PROBE_BASE, descriptor_dimensions: { governance_attestation: { variant: { replay_class: 'decision_replay', ...m } } } }),
    'descriptor_dimensions.governance_attestation.variant.replay_class: "decision_replay" requires replay_class_assessment'],
  ['descriptor-list', m => ({ ...PROBE_BASE, descriptor_dimensions: [{ replay_class: 'decision_replay', ...m }] }),
    'descriptor_dimensions.0.replay_class: "decision_replay" requires replay_class_assessment'],
  ['a2a-signal', m => ({ issuer: 'probe', signals: { governance_attestation: { a2a_canonical_value: 'governance_attestation', a2a_field: 'test', descriptor_dimensions: { replay_class: 'decision_replay', ...m } } } }),
    'signals.governance_attestation.descriptor_dimensions.replay_class: "decision_replay" requires replay_class_assessment'],
]
for (const [label, make, at] of CROSSWALK_PROBES) {
  const bad = runWith(dumpDoc(make({})))
  check(`14. probe ${label}: unmarked exits non-zero`, bad.exit !== 0, `exit=${bad.exit}`)
  check(`14. probe ${label}: error at ${at.split(':')[0]}`, errorAt(bad.out, at), fixtureLines(bad.out).join('\n'))
  const good = runWith(dumpDoc(make(M)))
  check(`14. probe ${label}: with the marker exits 0`, good.exit === 0, `exit=${good.exit}\n${fixtureLines(good.out).join('\n')}`)
  check(`14. probe ${label}: with the marker no diagnostic on this fixture`, noFixtureLines(good.out), fixtureLines(good.out).join('\n'))
}
{
  const r = runWith(dumpDoc({ ...PROBE_BASE, descriptor_dimensions: { replay_class: [['decision_replay']] } }))
  check('14. probe nested-list-value: exits non-zero', r.exit !== 0, `exit=${r.exit}`)
  check('14. probe nested-list-value: shape error at descriptor_dimensions.replay_class',
    errorAt(r.out, 'descriptor_dimensions.replay_class: must be a string or a flat list of strings, got [["decision_replay"]]'), fixtureLines(r.out).join('\n'))
}
// The same probes inside vocabulary.yaml signal_types entries.
const VOCAB_PROBE_XW = dumpDoc(PROBE_BASE)
const VOCAB_PROBES = [
  ['vocab-descriptor-list', m => [{ replay_class: 'fingerprint_only', ...m }],
    'signal_types.completion_ratio.descriptor_dimensions.0.replay_class: "fingerprint_only" requires replay_class_assessment'],
  ['vocab-nested-two', m => ({ variant: { inner: { replay_class: 'fingerprint_only', ...m } } }),
    'signal_types.completion_ratio.descriptor_dimensions.variant.inner.replay_class: "fingerprint_only" requires replay_class_assessment'],
]
for (const [label, make, at] of VOCAB_PROBES) {
  const bad = runWithRoot(makeVocab(REV, v => { v.signal_types.completion_ratio.descriptor_dimensions = make({}) }), VOCAB_PROBE_XW)
  check(`14. probe ${label}: unmarked exits non-zero`, bad.exit !== 0, `exit=${bad.exit}`)
  check(`14. probe ${label}: error names vocabulary.yaml and the path`, errorAt(bad.out, at, 'vocabulary.yaml'), fixtureLines(bad.out, 'vocabulary.yaml').join('\n'))
  const good = runWithRoot(makeVocab(REV, v => { v.signal_types.completion_ratio.descriptor_dimensions = make(M) }), VOCAB_PROBE_XW)
  check(`14. probe ${label}: with the marker exits 0`, good.exit === 0, `exit=${good.exit}\n${good.out.split('\n').filter(l => /^ERROR/.test(l)).join('\n')}`)
  check(`14. probe ${label}: with the marker no replay diagnostic on vocabulary.yaml`,
    !fixtureLines(good.out, 'vocabulary.yaml').some(l => l.includes('replay_class')), fixtureLines(good.out, 'vocabulary.yaml').join('\n'))
}
{
  const r = runWithRoot(makeVocab(REV, v => { v.signal_types.completion_ratio.descriptor_dimensions = { replay_class: [['fingerprint_only']] } }), VOCAB_PROBE_XW)
  check('14. probe vocab-list-value: exits non-zero', r.exit !== 0, `exit=${r.exit}`)
  check('14. probe vocab-list-value: shape error names vocabulary.yaml and the path',
    errorAt(r.out, 'signal_types.completion_ratio.descriptor_dimensions.replay_class: must be a string or a flat list of strings', 'vocabulary.yaml'))
}
// The review's non-string-revision probe: a numeric criteria_revision is an
// error on vocabulary.yaml and Rule A stays strict (see 16).
{
  const r = runWithRoot(makeVocab(null, v => { v.descriptor_dimensions.replay_class.criteria_revision = 1 }),
    dumpDoc({ ...PROBE_BASE, descriptor_dimensions: { replay_class: 'decision_replay' } }))
  check('14. probe non-string-revision: exits non-zero, revision error and Rule A error',
    r.exit !== 0 && errorAt(r.out, 'descriptor_dimensions.replay_class.criteria_revision: must be', 'vocabulary.yaml') && errorAt(r.out, 'requires replay_class_assessment'), `exit=${r.exit}`)
}
// Rule D at depth: a marker with no replay_class beside it, anywhere.
{
  const r = runWith(dumpDoc({ issuer: 'probe', signals: { governance_attestation: { a2a_canonical_value: 'governance_attestation', a2a_field: 'test', extra: { replay_class_assessment: 'unassessed' } } } }))
  check('14. marker deep in A2A signals without replay_class: exits non-zero', r.exit !== 0, `exit=${r.exit}`)
  check('14. marker deep in A2A signals without replay_class: error says it annotates nothing',
    errorAt(r.out, 'signals.governance_attestation.extra.replay_class_assessment: no replay_class in this block'))
  const v = runWithRoot(makeVocab(REV, v => { v.signal_types.completion_ratio.extra = [{ replay_class_assessment_ref: 'https://example.invalid/r' }] }), VOCAB_PROBE_XW)
  check('14. marker ref in a vocabulary signal_types list without replay_class: exits non-zero', v.exit !== 0, `exit=${v.exit}`)
  check('14. marker ref in a vocabulary signal_types list: error names vocabulary.yaml and the path',
    errorAt(v.out, 'signal_types.completion_ratio.extra.0.replay_class_assessment_ref: no replay_class in this block', 'vocabulary.yaml'))
}
// The definition of replay_class in vocabulary.yaml's descriptor_dimensions is
// not walked: it carries no marker and the baselines (0.) pass.

// 15. Shape rule: replay_class is a string or a flat list of strings. An error
// in both modes, naming file and path.
for (const [label, value, shown] of [
  ['nested list', '[[decision_replay]]', '[["decision_replay"]]'],
  ['list with a nested list', '[full_replay, [fingerprint_only]]', '["full_replay",["fingerprint_only"]]'],
  ['object', '{ value: decision_replay }', '{"value":"decision_replay"}'],
  ['number', '3', '3'],
  ['null', 'null', 'null'],
  ['list with a number', '[decision_replay, 3]', '["decision_replay",3]'],
  ['list with null', '[decision_replay, null]', '["decision_replay",null]'],
]) {
  const body = `  replay_class: ${value}\n`
  const want = `descriptor_dimensions.replay_class: must be a string or a flat list of strings, got ${shown}`
  for (const [mode, run] of [['strict', runWith], ['lenient', runLenient]]) {
    const r = run(flat(body))
    check(`15. ${mode}: replay_class ${label}: exits non-zero`, r.exit !== 0, `exit=${r.exit}`)
    check(`15. ${mode}: replay_class ${label}: shape error names the path`, errorAt(r.out, want), fixtureLines(r.out).join('\n'))
  }
}
{
  // The shape rule reaches every depth the walk does.
  const r = runLenient(dumpDoc({ issuer: 'probe', signals: { governance_attestation: { a2a_canonical_value: 'governance_attestation', a2a_field: 'test', descriptor_dimensions: [{ replay_class: [['decision_replay']] }] } } }))
  check('15. lenient: shape rule inside an A2A signal list: exits non-zero', r.exit !== 0, `exit=${r.exit}`)
  check('15. lenient: shape rule inside an A2A signal list: error names the path',
    errorAt(r.out, 'signals.governance_attestation.descriptor_dimensions.0.replay_class: must be a string or a flat list of strings'))
  const ok = runLenient(flat('  replay_class: [full_replay, no_replay]\n'))
  check('15. a flat list of strings passes the shape rule', ok.exit === 0 && !fixtureLines(ok.out).some(l => l.includes('flat list of strings')), `exit=${ok.exit}\n${fixtureLines(ok.out).join('\n')}`)
}

// 16. criteria_revision format. Absent: warning mode. Well formed: strict.
// Present but malformed (not a non-empty string matching
// /^[a-z0-9][a-z0-9.-]*$/): an ERROR at
// vocabulary.yaml: descriptor_dimensions.replay_class.criteria_revision, and
// Rule A strict for the rest of the run, never a fallback to warnings.
{
  const REV_AT = 'descriptor_dimensions.replay_class.criteria_revision: must be a non-empty string matching'
  const MARKED = flat('  replay_class: decision_replay\n  replay_class_assessment: unassessed\n')
  const setRev = rev => makeVocab(null, v => { v.descriptor_dimensions.replay_class.criteria_revision = rev })
  {
    const r = runWithRoot(LENIENT_VOCAB, CASE1)
    check('16. absent: exits 0', r.exit === 0, `exit=${r.exit}`)
    check('16. absent: Rule A is a warning', warnAt(r.out, 'requires replay_class_assessment') && !errorAt(r.out, 'requires replay_class_assessment'))
    check('16. absent: no criteria_revision error', !errorAt(r.out, REV_AT, 'vocabulary.yaml'))
  }
  {
    const r = runWithRoot(setRev('replay-criteria-1'), CASE1)
    check('16. "replay-criteria-1": exits non-zero on an unmarked fixture', r.exit !== 0, `exit=${r.exit}`)
    check('16. "replay-criteria-1": Rule A is an error', errorAt(r.out, 'requires replay_class_assessment') && !warnAt(r.out, 'requires replay_class_assessment'))
    check('16. "replay-criteria-1": no criteria_revision error', !errorAt(r.out, REV_AT, 'vocabulary.yaml'))
    const ok = runWithRoot(setRev('replay-criteria-1'), flat('  replay_class: decision_replay\n  replay_class_assessment: replay-criteria-1\n  replay_class_assessment_ref: "https://example.invalid/review/1"\n'))
    check('16. "replay-criteria-1": the revision is an allowed marker', ok.exit === 0 && noFixtureLines(ok.out), `exit=${ok.exit}\n${fixtureLines(ok.out).join('\n')}`)
  }
  for (const [label, rev] of [['1', 1], ['""', ''], ['"Replay Criteria"', 'Replay Criteria']]) {
    const r = runWithRoot(setRev(rev), CASE1)
    check(`16. ${label}: exits non-zero`, r.exit !== 0, `exit=${r.exit}`)
    check(`16. ${label}: ERROR at vocabulary.yaml: descriptor_dimensions.replay_class.criteria_revision`,
      r.out.split('\n').some(l => l.startsWith(`ERROR  vocabulary.yaml: ${REV_AT}`) && l.includes(`got ${JSON.stringify(rev)}`)), r.out.split('\n').filter(l => /^ERROR/.test(l)).join('\n'))
    check(`16. ${label}: Rule A is strict (error, not warning)`,
      errorAt(r.out, 'descriptor_dimensions.replay_class: "decision_replay" requires replay_class_assessment') && !warnAt(r.out, 'requires replay_class_assessment'), fixtureLines(r.out).join('\n'))
    const m = runWithRoot(setRev(rev), MARKED)
    check(`16. ${label}: a marked fixture still fails on the revision alone`, m.exit !== 0 && noFixtureLines(m.out), `exit=${m.exit}\n${fixtureLines(m.out).join('\n')}`)
    if (typeof rev === 'string' && rev !== '') {
      const asMarker = runWithRoot(setRev(rev), flat(`  replay_class: decision_replay\n  replay_class_assessment: "${rev}"\n  replay_class_assessment_ref: "https://example.invalid/review/1"\n`))
      check(`16. ${label}: the malformed revision is not an allowed marker`, errorAt(asMarker.out, 'is not allowed'), fixtureLines(asMarker.out).join('\n'))
    }
  }
}

// 17. The base switch (Codex review 2, finding 1). In CI the validator runs
// from the base branch checkout, whose own vocabulary.yaml is the base's. Once
// the base has a valid criteria_revision, PR data cannot turn Rule A back into
// a warning by deleting, renaming or breaking the key.
{
  const BASE_AT = `descriptor_dimensions.replay_class.criteria_revision: criteria_revision was ${JSON.stringify(REV)} on the base branch and is missing or malformed here`
  const baseErr = out => out.split('\n').some(l => l.startsWith(`ERROR  vocabulary.yaml: ${BASE_AT}`))
  const ruleAError = out => errorAt(out, 'requires replay_class_assessment') && !warnAt(out, 'requires replay_class_assessment')
  const dropVocabMarkers = v => {
    for (const entry of Object.values(v.signal_types || {})) {
      if (entry && entry.descriptor_dimensions) delete entry.descriptor_dimensions.replay_class_assessment
    }
  }
  // Codex's future-pr case: base with the revision; the PR deletes it and every
  // marker, in vocabulary.yaml and in the crosswalk.
  {
    const r = runWithRoot(makeVocab(null, dropVocabMarkers), CASE1, VALIDATOR_SRC, STRICT_VOCAB)
    check('17. future PR: base has the revision, PR removes it and every marker: exits non-zero', r.exit !== 0, `exit=${r.exit}`)
    check('17. future PR: ERROR at vocabulary.yaml names the base revision', baseErr(r.out), r.out.split('\n').filter(l => /^ERROR/.test(l)).join('\n'))
    check('17. future PR: Rule A is an error on the crosswalk', ruleAError(r.out), fixtureLines(r.out).join('\n'))
    check('17. future PR: Rule A is an error on vocabulary.yaml',
      errorAt(r.out, '.descriptor_dimensions.replay_class: "fingerprint_only" requires replay_class_assessment', 'vocabulary.yaml'))
  }
  // The revision removed, every declaration still marked: the removal alone fails.
  {
    const r = runWithRoot(LENIENT_VOCAB, CLEAN_CROSSWALK, VALIDATOR_SRC, STRICT_VOCAB)
    check('17. base has the revision, PR deletes only the key: exits non-zero', r.exit !== 0 && baseErr(r.out), `exit=${r.exit}`)
  }
  // Renamed key.
  {
    const renamedKey = makeVocab(null, v => { v.descriptor_dimensions.replay_class.criteria_revison = REV })
    const r = runWithRoot(renamedKey, CASE1, VALIDATOR_SRC, STRICT_VOCAB)
    check('17. renamed key (criteria_revison): exits non-zero', r.exit !== 0, `exit=${r.exit}`)
    check('17. renamed key: ERROR at vocabulary.yaml names the base revision', baseErr(r.out))
    check('17. renamed key: Rule A is an error', ruleAError(r.out), fixtureLines(r.out).join('\n'))
    const m = runWithRoot(renamedKey, CLEAN_CROSSWALK, VALIDATOR_SRC, STRICT_VOCAB)
    check('17. renamed key: fails even with every declaration marked', m.exit !== 0 && baseErr(m.out), `exit=${m.exit}`)
  }
  // Malformed values.
  for (const [label, rev] of [['""', ''], ['1', 1], ['null', null], ['"Replay Criteria"', 'Replay Criteria']]) {
    const r = runWithRoot(makeVocab(null, v => { v.descriptor_dimensions.replay_class.criteria_revision = rev }), CASE1, VALIDATOR_SRC, STRICT_VOCAB)
    check(`17. malformed ${label} against a base with the revision: exits non-zero, base error, Rule A strict`,
      r.exit !== 0 && baseErr(r.out) && ruleAError(r.out), `exit=${r.exit}\n${r.out.split('\n').filter(l => /^ERROR/.test(l)).join('\n')}`)
  }
  // A reviewed change to another valid revision is allowed; Rule B accepts the
  // PR's value, not the base's.
  {
    const NEXT = 'zz-replay-criteria-next'
    const next = makeVocab(NEXT)
    const withRev = v => flat(`  replay_class: decision_replay\n  replay_class_assessment: ${v}\n  replay_class_assessment_ref: "https://example.invalid/review/1"\n`)
    const a = runWithRoot(next, CLEAN_CROSSWALK, VALIDATOR_SRC, STRICT_VOCAB)
    check('17. PR changes the revision to another valid string: exits 0', a.exit === 0 && !baseErr(a.out), `exit=${a.exit}\n${a.out.split('\n').filter(l => /^ERROR/.test(l)).join('\n')}`)
    const b = runWithRoot(next, withRev(NEXT), VALIDATOR_SRC, STRICT_VOCAB)
    check('17. changed revision: the PR value is an allowed marker', b.exit === 0 && noFixtureLines(b.out), `exit=${b.exit}\n${fixtureLines(b.out).join('\n')}`)
    const c = runWithRoot(next, withRev(REV), VALIDATOR_SRC, STRICT_VOCAB)
    check('17. changed revision: the base value is no longer an allowed marker', c.exit !== 0 && errorAt(c.out, 'is not allowed'), `exit=${c.exit}`)
    const d = runWithRoot(next, CASE1, VALIDATOR_SRC, STRICT_VOCAB)
    check('17. changed revision: Rule A stays strict', d.exit !== 0 && ruleAError(d.out), `exit=${d.exit}`)
  }
  // A PR that adds the revision against a base without one is strict (13b);
  // with neither, warning mode is unchanged.
  {
    const r = runWithRoot(LENIENT_VOCAB, CASE1, VALIDATOR_SRC, LENIENT_VOCAB)
    check('17. base and PR without the revision: exits 0, Rule A a warning, no base error',
      r.exit === 0 && warnAt(r.out, 'requires replay_class_assessment') && !errorAt(r.out, 'on the base branch', 'vocabulary.yaml'), `exit=${r.exit}`)
    const s2 = runWithRoot(STRICT_VOCAB, CASE1, VALIDATOR_SRC, LENIENT_VOCAB)
    check('17. base without, PR with the revision: Rule A is an error', s2.exit !== 0 && ruleAError(s2.out), `exit=${s2.exit}`)
    const bad = runWithRoot(LENIENT_VOCAB, CASE1, VALIDATOR_SRC, makeVocab(null, v => { v.descriptor_dimensions.replay_class.criteria_revision = 1 }))
    check('17. base with a malformed revision and PR without: warning mode', bad.exit === 0 && warnAt(bad.out, 'requires replay_class_assessment'), `exit=${bad.exit}`)
  }
  // Local run: the data root is the validator's own root, so there is no
  // separate base, and a vocabulary without the revision is warning mode.
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-assessment-self-'))
    try {
      fs.mkdirSync(path.join(tmp, 'scripts'))
      fs.mkdirSync(path.join(tmp, 'crosswalk'))
      fs.writeFileSync(path.join(tmp, 'scripts', 'validate-crosswalks.js'), VALIDATOR_SRC, 'utf8')
      fs.writeFileSync(path.join(tmp, 'scripts', 'match-types.js'), MATCH_TYPES_SRC, 'utf8')
      fs.writeFileSync(path.join(tmp, 'scripts', 'repo-path.js'), REPO_PATH_SRC, 'utf8')
      fs.writeFileSync(path.join(tmp, 'vocabulary.yaml'), LENIENT_VOCAB, 'utf8')
      fs.writeFileSync(path.join(tmp, 'crosswalk', FIXTURE_NAME), CASE1, 'utf8')
      const noArg = exec(path.join(tmp, 'scripts', 'validate-crosswalks.js'), [])
      check('17. local run (no data argument), no revision: exits 0 with a warning', noArg.exit === 0 && warnAt(noArg.out, 'requires replay_class_assessment'), `exit=${noArg.exit}`)
      const selfArg = exec(path.join(tmp, 'scripts', 'validate-crosswalks.js'), [tmp])
      check('17. data argument equal to the validator root: exits 0 with a warning', selfArg.exit === 0 && warnAt(selfArg.out, 'requires replay_class_assessment'), `exit=${selfArg.exit}`)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }
}

// 18. No crosswalk files (Codex review 2, finding 2). The vocabulary checks
// and the criteria_revision checks run before the no-crosswalk exit.
{
  const dropCR = v => { delete v.signal_types.completion_ratio.descriptor_dimensions.replay_class_assessment }
  const clean = runWithRoot(STRICT_VOCAB, null)
  check('18. empty crosswalk, clean vocabulary: exits 0', clean.exit === 0 && clean.out.includes('No crosswalk YAML files found.'), `exit=${clean.exit}\n${clean.out}`)
  const unmarked = runWithRoot(makeVocab(REV, dropCR), null)
  check('18. empty crosswalk, unmarked vocabulary declaration: exits non-zero', unmarked.exit !== 0, `exit=${unmarked.exit}\n${unmarked.out}`)
  check('18. empty crosswalk, unmarked vocabulary declaration: error names the path',
    errorAt(unmarked.out, 'signal_types.completion_ratio.descriptor_dimensions.replay_class: "fingerprint_only" requires replay_class_assessment', 'vocabulary.yaml'))
  const lenient = runWithRoot(makeVocab(null, dropCR), null)
  check('18. empty crosswalk, lenient: exits 0 and prints the warning', lenient.exit === 0 && warnAt(lenient.out, 'requires replay_class_assessment', 'vocabulary.yaml'), `exit=${lenient.exit}`)
  const malformed = runWithRoot(makeVocab(null, v => { v.descriptor_dimensions.replay_class.criteria_revision = '' }), null)
  check('18. empty crosswalk, malformed revision: exits non-zero', malformed.exit !== 0 && errorAt(malformed.out, 'criteria_revision: must be', 'vocabulary.yaml'), `exit=${malformed.exit}`)
  const future = runWithRoot(LENIENT_VOCAB, null, VALIDATOR_SRC, STRICT_VOCAB)
  check('18. empty crosswalk, base has the revision, PR removes it: exits non-zero', future.exit !== 0 && errorAt(future.out, 'on the base branch', 'vocabulary.yaml'), `exit=${future.exit}`)
  const shape = runWithRoot(makeVocab(REV, v => { v.signal_types.completion_ratio.descriptor_dimensions.replay_class = [['fingerprint_only']] }), null)
  check('18. empty crosswalk, vocabulary shape error: exits non-zero', shape.exit !== 0 && errorAt(shape.out, 'must be a string or a flat list of strings', 'vocabulary.yaml'), `exit=${shape.exit}`)
}

// 19. vocabulary.yaml is walked whole (Codex review 2, finding 3). The
// completion_ratio declaration moved out of signal_types, marker dropped, must
// fail at its new path; with the marker kept, no replay diagnostic.
{
  const moveTo = (dest, keepMarker) => v => {
    const block = v.signal_types.completion_ratio.descriptor_dimensions
    delete v.signal_types.completion_ratio.descriptor_dimensions
    if (!keepMarker) delete block.replay_class_assessment
    v[dest] = v[dest] && typeof v[dest] === 'object' && !Array.isArray(v[dest]) ? v[dest] : {}
    v[dest].completion_ratio = { descriptor_dimensions: block }
  }
  for (const dest of ['decision_trajectory', 'extra', 'descriptor_examples', 'system_attributes', 'record_profiles']) {
    const at = `${dest}.completion_ratio.descriptor_dimensions.replay_class: "fingerprint_only" requires replay_class_assessment`
    const bad = runWithRoot(makeVocab(REV, moveTo(dest, false)), VOCAB_PROBE_XW)
    check(`19. declaration moved to ${dest}, unmarked: exits non-zero`, bad.exit !== 0, `exit=${bad.exit}`)
    check(`19. declaration moved to ${dest}, unmarked: error names vocabulary.yaml and the path`, errorAt(bad.out, at, 'vocabulary.yaml'), fixtureLines(bad.out, 'vocabulary.yaml').join('\n'))
    const good = runWithRoot(makeVocab(REV, moveTo(dest, true)), VOCAB_PROBE_XW)
    check(`19. declaration moved to ${dest}, marked: no replay diagnostic on vocabulary.yaml`,
      !fixtureLines(good.out, 'vocabulary.yaml').some(l => l.includes('replay_class')), fixtureLines(good.out, 'vocabulary.yaml').join('\n'))
  }
  // Deeper, inside a list, and in the lenient mode as a warning.
  {
    const deep = makeVocab(REV, v => { v.constraints = [{ example: { nested: [{ replay_class: 'decision_replay' }] } }] })
    const r = runWithRoot(deep, VOCAB_PROBE_XW)
    check('19. declaration deep in a vocabulary list: exits non-zero', r.exit !== 0 && errorAt(r.out, 'constraints.0.example.nested.0.replay_class: "decision_replay" requires replay_class_assessment', 'vocabulary.yaml'), `exit=${r.exit}`)
    const l = runWithRoot(makeVocab(null, moveTo('extra', false)), VOCAB_PROBE_XW)
    check('19. moved declaration, lenient: a warning at the new path', warnAt(l.out, 'extra.completion_ratio.descriptor_dimensions.replay_class: "fingerprint_only" requires replay_class_assessment', 'vocabulary.yaml'), `exit=${l.exit}`)
    const sh = runWithRoot(makeVocab(REV, v => { v.extra = { replay_class: [['decision_replay']] } }), VOCAB_PROBE_XW)
    check('19. shape rule outside signal_types', sh.exit !== 0 && errorAt(sh.out, 'extra.replay_class: must be a string or a flat list of strings', 'vocabulary.yaml'), `exit=${sh.exit}`)
    const md = runWithRoot(makeVocab(REV, v => { v.decision_trajectory = { x: { replay_class_assessment: 'unassessed' } } }), VOCAB_PROBE_XW)
    check('19. Rule D outside signal_types', md.exit !== 0 && errorAt(md.out, 'decision_trajectory.x.replay_class_assessment: no replay_class in this block', 'vocabulary.yaml'), `exit=${md.exit}`)
  }
  // descriptor_dimensions holds definitions: the replay_class definition is not
  // a declaration and not subject to the shape rule (the baselines in 0. show
  // it), but a declaration below a dimension definition is still walked.
  {
    const r = runWithRoot(makeVocab(REV, v => { v.descriptor_dimensions.replay_class.examples = [{ replay_class: 'decision_replay' }] }), VOCAB_PROBE_XW)
    check('19. declaration below the replay_class definition: exits non-zero', r.exit !== 0 && errorAt(r.out, 'descriptor_dimensions.replay_class.examples.0.replay_class: "decision_replay" requires replay_class_assessment', 'vocabulary.yaml'), `exit=${r.exit}`)
    const clean = runWithRoot(STRICT_VOCAB, VOCAB_PROBE_XW)
    check('19. the definition descriptor_dimensions.replay_class draws no replay diagnostic',
      clean.exit === 0 && !fixtureLines(clean.out, 'vocabulary.yaml').some(l => l.includes('replay_class')), fixtureLines(clean.out, 'vocabulary.yaml').join('\n'))
  }
}

// 20. The definitions exemption is structural (Codex review 3). Only the root
// mapping's own descriptor_dimensions value and its direct children are
// exempt. A root key "" (which a joined display path dropped, so
// "".descriptor_dimensions.example printed as descriptor_dimensions.example),
// a root key containing dots, and a descriptor_dimensions nested under any
// other key are declarations: unmarked, each fails in strict mode.
const PATH_CASES = [
  ['root key ""', v => { v[''] = { descriptor_dimensions: { example: { replay_class: 'decision_replay' } } } },
    '[""].descriptor_dimensions.example.replay_class: "decision_replay" requires replay_class_assessment',
    v => { v[''].descriptor_dimensions.example.replay_class_assessment = 'unassessed' }],
  ['root keys "" twice', v => { v[''] = { '': { descriptor_dimensions: { example: { replay_class: 'decision_replay' } } } } },
    '[""][""].descriptor_dimensions.example.replay_class: "decision_replay" requires replay_class_assessment',
    v => { v[''][''].descriptor_dimensions.example.replay_class_assessment = 'unassessed' }],
  ['root key "descriptor_dimensions.example"', v => { v['descriptor_dimensions.example'] = { replay_class: 'decision_replay' } },
    '["descriptor_dimensions.example"].replay_class: "decision_replay" requires replay_class_assessment',
    v => { v['descriptor_dimensions.example'].replay_class_assessment = 'unassessed' }],
  ['root key "descriptor_dimensions.example" holding a block', v => { v['descriptor_dimensions.example'] = { inner: { replay_class: 'fingerprint_only' } } },
    '["descriptor_dimensions.example"].inner.replay_class: "fingerprint_only" requires replay_class_assessment',
    v => { v['descriptor_dimensions.example'].inner.replay_class_assessment = 'unassessed' }],
  ['descriptor_dimensions nested under extra', v => { v.extra = { descriptor_dimensions: { example: { replay_class: 'decision_replay' } } } },
    'extra.descriptor_dimensions.example.replay_class: "decision_replay" requires replay_class_assessment',
    v => { v.extra.descriptor_dimensions.example.replay_class_assessment = 'unassessed' }],
  ['descriptor_dimensions nested in a list', v => { v.extra = [{ descriptor_dimensions: { example: { replay_class: 'decision_replay' } } }] },
    'extra.0.descriptor_dimensions.example.replay_class: "decision_replay" requires replay_class_assessment',
    v => { v.extra[0].descriptor_dimensions.example.replay_class_assessment = 'unassessed' }],
  ['descriptor_dimensions nested under the replay_class definition', v => { v.descriptor_dimensions.replay_class.descriptor_dimensions = { example: { replay_class: 'decision_replay' } } },
    'descriptor_dimensions.replay_class.descriptor_dimensions.example.replay_class: "decision_replay" requires replay_class_assessment',
    v => { v.descriptor_dimensions.replay_class.descriptor_dimensions.example.replay_class_assessment = 'unassessed' }],
]
for (const [label, add, at, mark] of PATH_CASES) {
  const bad = runWithRoot(makeVocab(REV, add), VOCAB_PROBE_XW)
  check(`20. ${label}, unmarked: exits non-zero`, bad.exit !== 0, `exit=${bad.exit}\n${fixtureLines(bad.out, 'vocabulary.yaml').join('\n')}`)
  check(`20. ${label}, unmarked: error names vocabulary.yaml and the path`, errorAt(bad.out, at, 'vocabulary.yaml'), fixtureLines(bad.out, 'vocabulary.yaml').join('\n'))
  const baseOnly = runWithRoot(makeVocab(REV, add), VOCAB_PROBE_XW, VALIDATOR_SRC, STRICT_VOCAB)
  check(`20. ${label}, unmarked, trusted base has the revision: exits non-zero`, baseOnly.exit !== 0 && errorAt(baseOnly.out, at, 'vocabulary.yaml'), `exit=${baseOnly.exit}`)
  const good = runWithRoot(makeVocab(REV, v => { add(v); mark(v) }), VOCAB_PROBE_XW)
  check(`20. ${label}, marked: exits 0 with no replay diagnostic on vocabulary.yaml`,
    good.exit === 0 && !fixtureLines(good.out, 'vocabulary.yaml').some(l => l.includes('replay_class')), `exit=${good.exit}\n${fixtureLines(good.out, 'vocabulary.yaml').join('\n')}`)
}
// The same keys in a crosswalk file, which has no exemption at all.
{
  const r = runWith(dumpDoc({ ...PROBE_BASE, '': { descriptor_dimensions: { example: { replay_class: 'decision_replay' } } } }))
  check('20. crosswalk root key "", unmarked: error names the path', r.exit !== 0 && errorAt(r.out, '[""].descriptor_dimensions.example.replay_class: "decision_replay" requires replay_class_assessment'), fixtureLines(r.out).join('\n'))
}

// Mutation checks: copies of the validator with Rule A removed, and with the
// strict switch forced off, must each let case 1 through in strict mode. If
// either does not flip, case 1 is not shown to depend on that code.
function withMutant(src, fn) {
  fn(src)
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
  const strictLine = "const replayStrict = replayRevisionPresent || baseReplayRevision !== null\n"
  check('mutation: strict switch located in the validator source', src.split(strictLine).length === 2)
  withMutant(src.replace(strictLine, 'const replayStrict = false\n'), mutant => {
    const r = runWith(CASE1, mutant)
    check('mutation: with the strict switch off, case 1 exits 0', r.exit === 0, `exit=${r.exit}\n${fixtureLines(r.out).join('\n')}`)
    check('mutation: with the strict switch off, case 1 is a warning', warnAt(r.out, 'requires replay_class_assessment'))
  })
}

// Mutation: with the shape rule removed, the review's nested-list-value probe
// (an alternative-format file, which no enum check reads) passes again.
{
  const src = fs.readFileSync(VALIDATOR, 'utf8')
  const shapeLine = "if (hasRc && !isDefinitions && !replayClassShapeOk(node.replay_class)) {"
  check('mutation: shape rule located in the validator source', src.split(shapeLine).length === 2)
  withMutant(src.replace(shapeLine, 'if (false) {'), mutant => {
    const r = runWith(dumpDoc({ ...PROBE_BASE, descriptor_dimensions: { replay_class: [['decision_replay']] } }), mutant)
    check('mutation: with the shape rule removed, nested-list-value exits 0', r.exit === 0, `exit=${r.exit}\n${fixtureLines(r.out).join('\n')}`)
  })
}

// Mutation: with the base switch removed, Codex's future-pr case passes again.
{
  const src = fs.readFileSync(VALIDATOR, 'utf8')
  const baseLine = 'const baseReplayRevision = readBaseReplayRevision()\n'
  check('mutation: base switch located in the validator source', src.split(baseLine).length === 2)
  withMutant(src.replace(baseLine, 'const baseReplayRevision = null\n'), mutant => {
    const r = runWithRoot(LENIENT_VOCAB, CASE1, mutant, STRICT_VOCAB)
    check('mutation: with the base switch removed, the future-PR case exits 0', r.exit === 0, `exit=${r.exit}\n${r.out.split('\n').filter(l => /^ERROR/.test(l)).join('\n')}`)
  })
}
// Mutation: with the exemption decided on a joined display path again (the
// pre-review-3 code), the root key "" case passes.
{
  const src = fs.readFileSync(VALIDATOR, 'utf8')
  const exemptLines = "      const underDefinitions = isVocabulary && segments[0] === 'descriptor_dimensions'\n" +
    "      const isDefinitions = underDefinitions && segments.length === 1\n" +
    "      const isDimensionDef = underDefinitions && segments.length === 2\n"
  check('mutation: structural exemption located in the validator source', src.split(exemptLines).length === 2)
  const legacy = "      const joinLegacy = segs => segs.reduce((p, k) => (p === '' ? String(k) : `${p}.${k}`), '')\n" +
    "      const isDefinitions = isVocabulary && joinLegacy(segments) === 'descriptor_dimensions'\n" +
    "      const isDimensionDef = isVocabulary && segments.length > 0 && joinLegacy(segments.slice(0, -1)) === 'descriptor_dimensions'\n"
  withMutant(src.replace(exemptLines, legacy), mutant => {
    const r = runWithRoot(makeVocab(REV, PATH_CASES[0][1]), VOCAB_PROBE_XW, mutant)
    check('mutation: with a joined-string exemption, the root key "" case exits 0', r.exit === 0, `exit=${r.exit}\n${fixtureLines(r.out, 'vocabulary.yaml').join('\n')}`)
  })
}
// Mutation: with the vocabulary walk limited to signal_types again, a moved
// declaration passes.
{
  const src = fs.readFileSync(VALIDATOR, 'utf8')
  const walkLine = 'validateReplayAssessments(vocab, VOCAB_PATH, { isVocabulary: true })\n'
  check('mutation: vocabulary walk located in the validator source', src.split(walkLine).length === 2)
  withMutant(src.replace(walkLine, 'validateReplayAssessments({ signal_types: vocab.signal_types }, VOCAB_PATH, { isVocabulary: true })\n'), mutant => {
    const r = runWithRoot(makeVocab(REV, v => {
      const block = v.signal_types.completion_ratio.descriptor_dimensions
      delete v.signal_types.completion_ratio.descriptor_dimensions
      delete block.replay_class_assessment
      v.extra = { completion_ratio: { descriptor_dimensions: block } }
    }), VOCAB_PROBE_XW, mutant)
    check('mutation: with the walk limited to signal_types, a moved declaration exits 0', r.exit === 0, `exit=${r.exit}`)
  })
}

console.log(`\n${passed} passed, ${failed} failed\n`)
process.exit(failed === 0 ? 0 : 1)
