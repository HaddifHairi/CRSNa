"""Regression checks for the physical switch and window assembly."""

import unittest
from pathlib import Path
import subprocess

from yamnet import HOP, PACKET, WINDOW, LiveAudio, capture_event, evaluate_rules

PCM_BYTES = PACKET.size - 8
PACKETS_PER_WINDOW = (2 * WINDOW + PCM_BYTES - 1) // PCM_BYTES
PACKETS_PER_HOP = 2 * HOP // PCM_BYTES


class StreamTests(unittest.TestCase):
    def packet(self, stream, session, sequence):
        pcm = bytes([sequence % 256]) * PCM_BYTES
        stream.feed(PACKET.pack(session, sequence, pcm))

    def test_off_clears_partial_and_pending_audio(self):
        stream = LiveAudio()
        stream.set_session(71)
        for sequence in range(PACKETS_PER_WINDOW):
            self.packet(stream, 71, sequence)
        before_off = stream.revision
        self.assertIsNotNone(stream.pending)

        stream.set_session(0)
        self.assertIsNone(stream.pending)
        self.assertFalse(stream.samples)
        self.assertNotEqual(stream.revision, before_off)
        for sequence in range(31, 70):
            self.packet(stream, 71, sequence)
        self.assertFalse(stream.samples)

        stream.set_session(72)
        self.packet(stream, 71, 70)
        self.packet(stream, 72, 1)
        self.assertEqual(len(stream.samples), PCM_BYTES)

    def test_windows_overlap_without_joining_across_gaps(self):
        stream = LiveAudio()
        stream.set_session(7)
        for sequence in range(10):
            self.packet(stream, 7, sequence)
        start = 20
        end = start + PACKETS_PER_WINDOW - 1
        for sequence in range(start, end):
            self.packet(stream, 7, sequence)
        self.assertIsNone(stream.pending)

        self.packet(stream, 7, end)
        first = stream.take()[2]
        self.assertEqual(len(first), 2 * WINDOW)
        self.assertEqual(first[0], start)
        for sequence in range(end + 1, end + 1 + PACKETS_PER_HOP):
            self.packet(stream, 7, sequence)
        second = stream.take()[2]
        self.assertEqual(second[:2 * (WINDOW - HOP)], first[2 * HOP:])

    def test_window_can_survive_one_missing_packet_and_ignores_late_audio(self):
        stream = LiveAudio()
        stream.set_session(7)
        for sequence in range(PACKETS_PER_WINDOW):
            if sequence != 13:
                self.packet(stream, 7, sequence)
        self.packet(stream, 7, 13)
        self.assertEqual(stream.sequence, PACKETS_PER_WINDOW - 1)
        pcm = stream.take()[2]
        self.assertEqual(pcm[13 * PCM_BYTES:14 * PCM_BYTES], bytes(PCM_BYTES))

    def test_loss_budget_prevents_classification_of_sparse_audio(self):
        stream = LiveAudio()
        stream.set_session(7)
        for sequence in range(PACKETS_PER_WINDOW):
            if sequence % 5 != 1:
                self.packet(stream, 7, sequence)
        self.assertIsNone(stream.pending)

    def test_ordered_cues_share_one_recording_and_do_not_cross_sessions(self):
        stream = LiveAudio()
        stream.set_session(7)
        script = Path(__file__).with_name("yamnet-rules.mjs")
        with subprocess.Popen(["node", str(script)], stdin=subprocess.PIPE,
                              stdout=subprocess.PIPE, text=True) as rules:
            try:
                for sequence in range(PACKETS_PER_WINDOW):
                    self.packet(stream, 7, sequence)
                event = None
                next_sequence = PACKETS_PER_WINDOW
                for index, label in enumerate(("Bang", "Screaming", "Explosion")):
                    if index:
                        for sequence in range(next_sequence, next_sequence + PACKETS_PER_HOP):
                            self.packet(stream, 7, sequence)
                        next_sequence += PACKETS_PER_HOP
                    revision, received, _, end = stream.take()
                    categories = [{"categoryName": "Speech", "score": 0.9},
                                  {"categoryName": label, "score": 0.68}]
                    result = evaluate_rules(rules, categories, end, reset=index == 0)
                    self.assertEqual(result["incident"], 1)
                    event = capture_event(stream, revision, end, result["update"], received, event)
                self.assertEqual(event.update["reason"], "Possible vehicle collision")
                self.assertEqual([cue["kind"] for cue in event.cues if cue["id"] in event.update["supports"]],
                                 ["impact", "scream", "blast"])
                self.assertEqual(event.duration, 1935)
                expected = b"".join(bytes([sequence % 256]) * PCM_BYTES for sequence in range(next_sequence))
                self.assertEqual(event.pcm, expected[:2 * end])

                closed = evaluate_rules(rules, [], end + 3 * 16000, reset=False)
                self.assertNotIn("incident", closed)
                stream.set_session(8)
                self.assertIsNone(stream.clip(revision, 0, end))
                horn = [{"categoryName": "Vehicle horn, car horn, honking", "score": 0.9}]
                self.assertNotIn("update", evaluate_rules(rules, horn, WINDOW, reset=True))
            finally:
                rules.stdin.close()

    def test_recording_adds_lead_in_and_trailing_audio_around_a_short_cue(self):
        stream = LiveAudio()
        stream.set_session(7)
        packets_before_cue = 375  # Six seconds, so the ring holds the full four-second lead-in.
        for sequence in range(packets_before_cue):
            self.packet(stream, 7, sequence)
        update = {"number": 1, "cues": [{"id": 1, "start": 5000, "end": 5975}]}
        event = capture_event(stream, stream.revision, 5975 * 16, update, stream.last_packet, None)
        self.assertEqual(event.start_sample, 16000)
        self.assertEqual(event.cues[0]["start"], 4000)
        self.assertEqual(event.duration, 4975)
        for sequence in range(packets_before_cue, 563):
            self.packet(stream, 7, sequence)
        extended = capture_event(stream, stream.revision, 8975 * 16, update, stream.last_packet, event)
        self.assertEqual(extended.event_id, event.event_id)
        self.assertEqual(extended.duration, 7975)
        self.assertEqual(extended.pcm[:len(event.pcm)], event.pcm)
        self.assertEqual(extended.cues, event.cues)
