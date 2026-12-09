const voiceLabels = ['Shout', 'Yell', 'Bellow', 'Children shouting'];
const directImpactLabels = ['Smash, crash', 'Breaking', 'Glass'];
const transientLabels = ['Explosion', 'Bang', 'Thump, thud', 'Whack, thwack', 'Slap, smack'];

export function interpret(categories, previous, time) {
  const scores = new Map(categories.map(({ categoryName, score }) => [categoryName, score]));
  const get = label => scores.get(label) ?? 0;
  const scream = get('Screaming');
  const shout = Math.max(...voiceLabels.map(get));
  const vocal = Math.max(scream, shout);
  const directImpact = Math.max(...directImpactLabels.map(get));
  const [abrupt, support] = transientLabels.map(get).sort((a, b) => b - a);
  const impact = Math.max(directImpact, abrupt);
  const hasVocal = scream >= 0.17 || shout >= 0.22;
  const hasImpact = directImpact >= 0.16 || abrupt >= 0.17;
  const recent = previous.cues.filter(cue => time - cue.time <= 4000);
  const sameEvent = recent.filter(cue => time - cue.time <= 1300);
  const repeatedVocal = hasVocal && sameEvent.some(cue => cue.hasVocal);
  const repeatedImpact = hasImpact && sameEvent.some(cue => cue.hasImpact);
  const mixed = (hasVocal && (hasImpact || recent.some(cue => cue.hasImpact)))
    || (hasImpact && recent.some(cue => cue.hasVocal));

  let reason;
  let priority = false;
  let score = 0;
  if (mixed) {
    reason = 'Scream or shout and abrupt impact-like sound';
    priority = true;
    score = Math.max(vocal, impact, ...recent.map(cue => Math.max(cue.vocal, cue.impact)));
  } else if (scream >= 0.32 || shout >= 0.53 || repeatedVocal) {
    reason = 'Possible scream or shout';
    priority = vocal >= 0.55;
    score = vocal;
  } else if (directImpact >= 0.26 || abrupt >= 0.42 || (abrupt >= 0.18 && support >= 0.13) || repeatedImpact) {
    reason = 'Possible crash or abrupt impact';
    priority = impact >= 0.55;
    score = impact;
  }

  // Allow a second type of event promptly, while avoiding duplicate alerts for overlapping windows.
  const lastByReason = previous.lastByReason ?? {};
  if (reason && (time - previous.lastAlert < 900 || time - (lastByReason[reason] ?? -Infinity) < 6000)) {
    reason = undefined;
  }
  return {
    state: {
      cues: hasVocal || hasImpact ? [...recent, { time, hasVocal, hasImpact, vocal, impact }] : recent,
      lastAlert: reason ? time : previous.lastAlert,
      lastByReason: reason ? { ...lastByReason, [reason]: time } : lastByReason,
    },
    reason,
    priority,
    score,
  };
}
