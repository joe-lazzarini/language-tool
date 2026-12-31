/**
 * After a miss (wrong typed answer, quiz Skip, or a quiz flip), the learner
 * must type a matching answer before Enter / Space / Next can continue. A
 * correct first try does not require this step. A study flip shows the answer
 * with `correct === null` and does not count as a miss, so it does not require
 * a retype. Confirming the retype never changes the already-recorded grade.
 */

export function mustConfirmRetype(
  revealed: boolean,
  correct: boolean | null,
  retypeConfirmed: boolean,
): boolean {
  return revealed && correct === false && !retypeConfirmed;
}

export function canAdvanceAfterReveal(
  revealed: boolean,
  correct: boolean | null,
  retypeConfirmed: boolean,
): boolean {
  return revealed && (correct !== false || retypeConfirmed);
}
