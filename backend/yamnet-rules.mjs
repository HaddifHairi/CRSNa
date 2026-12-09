import { createInterface } from 'node:readline';
import { interpret } from '../crsna-reporting/audio/decisions.mjs';
import { advanceTimeline, eventGap, newTimeline } from '../crsna-reporting/audio/timeline.mjs';

let decision;
let timeline;
for await (const line of createInterface({ input: process.stdin })) {
  const { categories, time, reset } = JSON.parse(line);
  if (reset || !timeline) {
    decision = { cues: [], lastAlert: -Infinity };
    timeline = newTimeline();
  }
  const result = interpret(categories, decision, time);
  const next = advanceTimeline(timeline, categories, result, time);
  decision = result.state;
  timeline = next.state;
  console.log(JSON.stringify({
    incident: timeline.incident?.number,
    update: next.update,
    idleMs: eventGap + (timeline.incident ? timeline.incident.lastCue - time : 0),
  }));
}
