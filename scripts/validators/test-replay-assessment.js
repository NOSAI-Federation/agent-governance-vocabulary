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
// Written in the style of test-descriptor-shape-traversal.js: a temporary
// crosswalk is written into crosswalk/, the real validator is executed, and
// its exit code and this fixture's own diagnostic lines are the assertions.
// Cases that need a different vocabulary.yaml run the real validator against a
// temporary data root (the validator's positional argument). A mutation check
// runs a copy of the validator with Rule A removed and shows case 1 flips.
'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')
const yaml = require('js-yaml')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const CROSSWALK_DIR = path.join(ROOT, 'crosswalk')
const VALIDATOR = path.join(ROOT, 'scripts', 'validate-crosswalks.js')
const FIXTURE_NAME = 'zz-replay-assessment-tmp.yaml'

const vocab = yaml.load(fs.readFileSync(path.join(ROOT, 'vocabulary.yaml'), 'utf8'))
const REV = vocab.descriptor_dimensions.replay_class.criteria_revision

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

// Run a validator with one temporary crosswalk present. The filename must NOT
// begin with an underscore (those are negative fixtures, which invert results).
function runWith(yamlText, validator = VALIDATOR) {
  const file = path.join(CROSSWALK_DIR, FIXTURE_NAME)
  fs.writeFileSync(file, yamlText, 'utf8')
  try {
    return exec(validator, [])
  } finally {
    fs.unlinkSync(file)
  }
}

// Run the real validator against a temporary data root holding the given
// vocabulary.yaml text and one crosswalk.
function runWithRoot(vocabText, yamlText) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-assessment-'))
  try {
    fs.writeFileSync(path.join(dir, 'vocabulary.yaml'), vocabText, 'utf8')
    fs.mkdirSync(path.join(dir, 'crosswalk'))
    fs.writeFileSync(path.join(dir, 'crosswalk', FIXTURE_NAME), yamlText, 'utf8')
    return exec(VALIDATOR, [dir])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

function fixtureLines(out, name = FIXTURE_NAME) {
  return out.split('\n').filter(l => l.includes(name))
}
function errorAt(out, needle, name = FIXTURE_NAME) {
  return fixtureLines(out, name).some(l => /^ERROR/.test(l) && l.includes(needle))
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
check('vocabulary.yaml defines descriptor_dimensions.replay_class.criteria_revision',
  typeof REV === 'string' && REV.length > 0, `got ${JSON.stringify(REV)}`)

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

// 12. A vocabulary.yaml signal_types entry with fingerprint_only and no marker.
// The real vocabulary.yaml is copied to a temporary data root with the marker
// under signal_types.cognitive_attestation removed.
const VOCAB_TEXT = fs.readFileSync(path.join(ROOT, 'vocabulary.yaml'), 'utf8')
const CLEAN_CROSSWALK = flat('  replay_class: decision_replay\n  replay_class_assessment: unassessed\n')
function dropVocabMarker(text, sigKey) {
  const lines = text.split('\n')
  const start = lines.findIndex(l => l === `  ${sigKey}:`)
  if (start < 0) return null
  let i = start + 1
  while (i < lines.length && !/^ {2}\S/.test(lines[i]) && !/^\S/.test(lines[i])) {
    if (/^\s+replay_class_assessment: unassessed\s*$/.test(lines[i])) {
      lines.splice(i, 1)
      return lines.join('\n')
    }
    i++
  }
  return null
}
{
  const baseline = runWithRoot(VOCAB_TEXT, CLEAN_CROSSWALK)
  check('12. baseline: real vocabulary.yaml in a temporary root exits 0', baseline.exit === 0, `exit=${baseline.exit}\n${baseline.out.split('\n').filter(l => /^ERROR/.test(l)).join('\n')}`)
  const mutated = dropVocabMarker(VOCAB_TEXT, 'cognitive_attestation')
  check('12. vocabulary.yaml signal_types.cognitive_attestation carries a marker to remove', mutated !== null)
  if (mutated !== null) {
    const r = runWithRoot(mutated, CLEAN_CROSSWALK)
    check('12. vocabulary fingerprint_only without the marker: exits non-zero', r.exit !== 0, `exit=${r.exit}`)
    check('12. vocabulary fingerprint_only without the marker: error names vocabulary.yaml and the path',
      errorAt(r.out, 'signal_types.cognitive_attestation.descriptor_dimensions.replay_class: "fingerprint_only" requires replay_class_assessment', 'vocabulary.yaml'))
  }
}

// Rule B reads criteria_revision from vocabulary.yaml rather than a constant:
// with the revision renamed in a temporary root, the old string fails and the
// new one passes.
{
  const NEW_REV = 'zz-replay-criteria-test'
  const revLine = `    criteria_revision: ${REV}`
  const renamed = VOCAB_TEXT.split('\n').map(l => (l === revLine ? `    criteria_revision: ${NEW_REV}` : l)).join('\n')
  check('Rule B source: criteria_revision line found in vocabulary.yaml', renamed !== VOCAB_TEXT)
  const withRef = v => flat(`  replay_class: decision_replay\n  replay_class_assessment: ${v}\n  replay_class_assessment_ref: "https://example.invalid/review/1"\n`)
  const oldRev = runWithRoot(renamed, withRef(REV))
  check('Rule B source: the old revision fails once the vocabulary renames it', oldRev.exit !== 0 && errorAt(oldRev.out, 'is not allowed'), `exit=${oldRev.exit}`)
  const newRev = runWithRoot(renamed, withRef(NEW_REV))
  check('Rule B source: the renamed revision passes', newRev.exit === 0, `exit=${newRev.exit}\n${fixtureLines(newRev.out).join('\n')}`)
}

// Mutation check: a copy of the validator with Rule A removed must let case 1
// through. If it does not flip, case 1 is not shown to depend on Rule A.
{
  const src = fs.readFileSync(VALIDATOR, 'utf8')
  const ruleA = /\n\s*\/\/ Rule A\n\s*err\(file, `\$\{dotPathPrefix\}\.replay_class: [^\n]*\n/
  check('mutation: Rule A located in the validator source', ruleA.test(src))
  const mutant = path.join(ROOT, 'scripts', 'zz-validate-mutant-tmp.js')
  fs.writeFileSync(mutant, src.replace(ruleA, '\n'), 'utf8')
  try {
    const r = runWith(CASE1, mutant)
    check('mutation: with Rule A removed, case 1 exits 0', r.exit === 0, `exit=${r.exit}\n${fixtureLines(r.out).join('\n')}`)
    check('mutation: with Rule A removed, case 1 has no requires-marker error', !errorAt(r.out, 'requires replay_class_assessment'))
  } finally {
    fs.unlinkSync(mutant)
  }
}

console.log(`\n${passed} passed, ${failed} failed\n`)
process.exit(failed === 0 ? 0 : 1)
