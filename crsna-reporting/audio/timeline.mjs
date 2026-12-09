const groups = [
  { kind: 'speech', name: 'Speech', threshold: 0.32, labels: ['Speech', 'Conversation'] },
  { kind: 'raised', name: 'Raised voices', threshold: 0.22, core: true, labels: ['Shout', 'Yell', 'Bellow', 'Children shouting'] },
  { kind: 'scream', name: 'Scream', threshold: 0.17, core: true, labels: ['Screaming'] },
  { kind: 'grunt', name: 'Grunt', threshold: 0.18, core: true, labels: ['Grunt', 'Groan'] },
  { kind: 'impact', name: 'Impact-like sound', threshold: 0.16, core: true, labels: ['Smash, crash', 'Breaking', 'Bang', 'Thump, thud', 'Whack, thwack', 'Slap, smack'] },
  { kind: 'blast', name: 'Blast-like sound', threshold: 0.17, core: true, labels: ['Explosion'] },
  { kind: 'glass', name: 'Glass-like sound', threshold: 0.20, core: true, labels: ['Glass', 'Shatter'] },
  { kind: 'skid', name: 'Skidding', threshold: 0.24, core: true, labels: ['Skidding', 'Tire squeal'] },
  { kind: 'vehicle', name: 'Vehicle', threshold: 0.25, labels: ['Motor vehicle (road)', 'Vehicle', 'Car', 'Truck'] },
  { kind: 'traffic', name: 'Road traffic', threshold: 0.28, labels: ['Traffic noise, roadway noise'] },
  { kind: 'horn', name: 'Vehicle horn', threshold: 0.28, labels: ['Vehicle horn, car horn, honking', 'Air horn, truck horn'] },
  { kind: 'siren', name: 'Siren', threshold: 0.28, labels: ['Siren', 'Police car (siren)', 'Ambulance (siren)', 'Fire engine, fire truck (siren)'] },
];

const vocal = ['raised', 'scream'];
const vehicle = ['vehicle', 'traffic', 'horn'];
const rules = [
  { reason: 'Possible vehicle collision', priority: true, steps: [['impact'], vocal, ['blast']] },
  { reason: 'Possible physical altercation', priority: true, steps: [['raised', 'speech'], ['grunt'], ['impact']] },
  { reason: 'Possible vehicle collision', priority: true, steps: [vehicle, ['skid'], ['impact', 'blast']] },
  { reason: 'Possible vehicle collision', priority: true, steps: [vehicle, ['impact', 'blast'], vocal] },
  { reason: 'Possible glass-break incident', priority: false, steps: [['impact'], ['glass']] },
  { reason: 'Possible impact with vocal reaction', priority: true, steps: [['impact', 'blast'], vocal] },
];

const joinGap = 1050;
export const eventGap = 2600;
const maxIncidentLength = 20000;
const contextDuration = 2400;
const windowDuration = 975;

export function newTimeline() {
  return { cues: [], incident: null, nextIncident: 0, nextCue: 0 };
}

function matchSequence(cues, steps, selected = [], step = 0) {
  if (step === steps.length) {
    return selected.at(-1).start - selected[0].start >= (steps.length === 2 ? 0 : 450) ? selected : null;
  }
  const previous = selected.at(-1);
  for (const cue of cues) {
    if (!steps[step].includes(cue.kind) || selected.includes(cue)) continue;
    if (previous && (cue.start < previous.start - 200 || cue.start - previous.end > eventGap)) continue;
    if (selected.length && cue.start - selected[0].start > 8500) continue;
    const match = matchSequence(cues, steps, [...selected, cue], step + 1);
    if (match) return match;
  }
  return null;
}

function observedCues(categories) {
  const scores = new Map(categories.map(item => [item.categoryName, item.score]));
  return groups.flatMap(({ kind, name, core, labels, threshold }) => {
    const ranked = labels.map(label => ({ label, score: scores.get(label) ?? 0 })).sort((a, b) => b.score - a.score);
    return ranked[0].score >= threshold ? [{ kind, name, core: Boolean(core), ...ranked[0] }] : [];
  });
}

export function advanceTimeline(state, categories, decision, time) {
  let { incident, nextIncident, nextCue } = state;
  const complete = incident && (time - incident.lastCue > eventGap || time - incident.start >= maxIncidentLength);
  if (complete) incident = null;

  const keepSince = (incident?.start ?? time) - contextDuration;
  const cues = state.cues.filter(cue => cue.end >= keepSince && (!complete || !cue.core));
  const seen = observedCues(categories);
  for (const observation of seen) {
    const last = cues.findLastIndex(cue => cue.kind === observation.kind && time - cue.end <= joinGap);
    if (last >= 0) {
      const cue = cues[last];
      cues[last] = {
        ...cue, end: time,
        label: observation.score > cue.score ? observation.label : cue.label,
        score: Math.max(cue.score, observation.score),
      };
    } else {
      cues.push({ ...observation, id: nextCue++, start: time - windowDuration, end: time });
    }
  }
  const hasCore = seen.some(cue => cue.core);
  if (!incident && (hasCore || decision.reason)) incident = {
    number: ++nextIncident, start: time - windowDuration, lastCue: time, ruleIndex: Infinity, published: null,
  };
  let update;
  if (incident) {
    // Background labels supply context without keeping an incident open indefinitely.
    const lastCue = hasCore || decision.reason ? time : incident.lastCue;
    const evidence = cues.filter(cue => cue.end >= incident.start - contextDuration)
      .map(cue => ({ ...cue, start: Math.max(cue.start, incident.start - contextDuration) }))
      .sort((a, b) => a.start - b.start);
    const matches = rules.map(rule => matchSequence(evidence, rule.steps));
    const matchIndex = matches.findIndex(Boolean);
    const upgrade = matchIndex >= 0 && matchIndex < incident.ruleIndex;
    const definition = upgrade ? rules[matchIndex] : incident.published ?? decision;
    const supports = upgrade ? matches[matchIndex].map(cue => cue.id) : incident.published?.supports ?? [];
    const published = definition.reason ? {
      number: incident.number,
      time: incident.published?.time ?? time,
      reason: definition.reason,
      priority: Boolean(incident.published?.priority || definition.priority || decision.priority),
      // This is the highest contributing model cue score, not incident confidence.
      score: Math.max(incident.published?.score ?? 0, decision.score ?? 0,
        ...(upgrade ? matches[matchIndex].map(cue => cue.score) : [])),
      cues: evidence,
      supports,
    } : null;
    if (published && (seen.length || decision.reason || upgrade)) update = published;
    incident = { ...incident, lastCue, ruleIndex: upgrade ? matchIndex : incident.ruleIndex, published };
  }

  return { state: { cues, incident, nextIncident, nextCue }, update };
}
