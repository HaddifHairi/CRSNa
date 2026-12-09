import assert from 'node:assert/strict';
import test from 'node:test';
import { init } from 'z3-solver';

const { Context } = await init();
const { Solver } = new Context('crsna');

async function solve(script, result = 'unsat') {
  const solver = new Solver();
  solver.set('timeout', 5000);
  solver.fromString(script);
  assert.equal(await solver.check(), result);
}

test('SMT proves heartbeat expiry is monotone', async () => {
  await solve(`
    (declare-const received Int)
    (declare-const earlier Int)
    (declare-const later Int)
    (assert (<= earlier later))
    (assert (>= earlier (+ received 90000)))
    (assert (< later (+ received 90000)))
  `);
});

test('SMT proves the workflow produces closed duplicate reports and clears links on reopen', async () => {
  await solve(`
    (declare-datatypes () ((Status New InProgress Resolved Closed)
      (Action Start Resolve Close Reopen Duplicate Annotate)))
    (declare-const status Status)
    (declare-const action Action)
    (declare-const hasLink Bool)
    (assert (=> hasLink (= status Closed)))
    (define-fun active () Bool (or (= status New) (= status InProgress)))
    (define-fun accepted () Bool
      (or (and (= action Start) (= status New))
        (and (= action Resolve) (= status InProgress))
        (and (or (= action Close) (= action Duplicate)) active)
        (and (= action Reopen) (or (= status Closed) (= status Resolved)))
        (= action Annotate)))
    (define-fun nextStatus () Status
      (ite (or (= action Start) (= action Reopen)) InProgress
        (ite (= action Resolve) Resolved
          (ite (or (= action Close) (= action Duplicate)) Closed status))))
    (define-fun nextLink () Bool
      (or (= action Duplicate) (and hasLink (not (= action Reopen)))))
    (assert accepted)
    (assert (or (and nextLink (distinct nextStatus Closed)) (and (= action Reopen) nextLink)))
  `);
});

test('SMT proves a guarded duplicate write cannot create the first cycle in a four-node graph', async () => {
  const vertices = [0,1,2,3];
  const declare = vertices.map(i => `(declare-const a${i} Int) (assert (<= -1 a${i} 3))`).join('\n');
  const successor = (name, expression) => `(define-fun ${name} ((i Int)) Int ${vertices.reduceRight(
    (rest, i) => `(ite (= i ${i}) ${expression(i)} ${rest})`, '-1')})`;
  const acyclic = name => vertices.flatMap(i => {
    let cursor = String(i);
    return vertices.map(() => {
      cursor = `(${name} ${cursor})`;
      return `(not (= ${cursor} ${i}))`;
    });
  }).join(' ');
  await solve(`
    ${declare}
    (declare-const source Int)
    (declare-const target Int)
    (assert (and (<= 0 source 3) (<= 0 target 3) (distinct source target)))
    ${successor('before', i => 'a' + i)}
    ${successor('after', i => `(ite (= source ${i}) target a${i})`)}
    (assert (and ${acyclic('before')}))
    (assert (= (before target) (- 1)))
    (assert (not (and ${acyclic('after')})))
  `);
});
