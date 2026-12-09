"""Unit tests of the Python reference runtime (standard library only).

  python3 -m unittest discover -s scripts/agent-distillation/retrieval-v5 -p 'test_*.py' -v
"""
import json
import unicodedata
import unittest
from pathlib import Path

import router_features as rf

HERE = Path(__file__).resolve().parent


def head(bias, weights, threshold=0.0):
    return {"bias": bias, "weightScale": 0.5, "thresholdLogit": threshold, "threshold": 0.5,
            "weights": rf.encode_weights(weights)}


def model(labels, need=None, minimum_coverage=0.2, max_labels=3):
    out = {"schemaVersion": rf.SCHEMA_VERSION, "featureVersion": rf.FEATURE_VERSION,
           "repertoire": {"unicodeVersion": unicodedata.unidata_version, "unassigned": rf.UNASSIGNED},
           "vocabulary": ["作", "作業", "業"], "minimumCoverage": minimum_coverage, "maxLabels": max_labels,
           "labels": [{"id": label, **value} for label, value in labels]}
    if need is not None:
        out["need"] = need
    return out


class RequestView(unittest.TestCase):
    def test_shared_cases_match_the_typescript_runtime(self):
        cases = json.loads((HERE / "runtime-cases.json").read_text(encoding="utf-8"))["cases"]
        self.assertGreaterEqual(len(cases), 80)
        for case in cases:
            with self.subTest(text=case["text"]):
                view = rf.request_view(case["text"])
                self.assertEqual(view, case["view"])
                self.assertEqual(None if view is None else sorted(rf.features(view)), case["features"])

    def test_questions_are_not_declines(self):
        for text in ("要不要幫我查一下作業", "你是不是要查作業", "系別查詢", "我想申請學雜費減免"):
            self.assertEqual(rf.request_view(text), text)

    def test_a_bare_decline_withdraws_the_clause_before_it(self):
        self.assertEqual(rf.request_view("明天的作業，算了"), "")
        self.assertEqual(rf.request_view("不用了，幫我看公車"), "幫我看公車")
        self.assertEqual(rf.request_view("What time is my next class? Never mind."), "")
        self.assertEqual(rf.request_view("查公車，想想還是算了"), "")

    def test_the_second_half_of_a_question_is_not_a_withdrawal(self):
        self.assertEqual(rf.request_view("要交作業嗎，還是不用"), "要交作業嗎")
        self.assertEqual(rf.request_view("Did I forget my homework due tomorrow?"), "Did I forget my homework due tomorrow")
        self.assertEqual(rf.request_view("我已經計算了學分"), "我已經計算了學分")

    def test_a_period_ends_a_clause_only_before_a_space_or_the_end(self):
        self.assertEqual(rf.request_view("3.5 學分夠嗎"), "3.5\n學分夠嗎")
        self.assertEqual(rf.request_view("When is my next class. Don't show the menu."), "When is my next class")

    def test_a_lone_surrogate_is_kept_as_an_unknown_character(self):
        self.assertEqual(rf.request_view("作業\ud83d"), "作業\ud83d")
        self.assertEqual(sorted(rf.features("作業\ud83d")), ["作", "作業", "業"])
        self.assertEqual(rf.utf16_length("作業\ud83d"), 3)

    def test_a_code_point_these_tables_do_not_know_is_read_as_the_replacement_character(self):
        unknown = chr(int(rf.UNASSIGNED.split(",")[0].split("-")[0], 16))
        self.assertEqual(unicodedata.category(unknown), "Cn")
        self.assertEqual(rf.request_view("作業" + unknown + "公車"), "作業\ufffd公車")
        self.assertEqual(sorted(rf.features(rf.request_view("作業" + unknown + "公車"))),
                         sorted(["作", "作業", "業", "公", "公車", "車"]))
        self.assertEqual(rf.request_view("\U0010ffff"), "\ufffd")

    def test_characters_are_lowered_one_at_a_time(self):
        # lower() on the whole string would turn the last Σ into ς, by the letters before it.
        self.assertEqual(sorted(rf.features("ΟΔΟΣ")), sorted({"ο", "δ", "σ", "οδ", "δο", "οσ", "οδο", "δοσ"}))
        self.assertEqual(rf.features("BUS"), rf.features("bus"))

    def test_an_artifact_of_other_unicode_tables_is_refused(self):
        other = model([("coursework", head(1, [0, 0, 0]))])
        other["repertoire"] = {"unicodeVersion": "0.0.0", "unassigned": "10ffff"}
        with self.assertRaises(ValueError):
            rf.score_labels("作業", other)

    def test_the_fingerprint_is_a_digest_of_single_code_point_readings(self):
        self.assertRegex(rf.reading_fingerprint(), r"^sha256:[0-9a-f]{64}$")
        self.assertEqual(rf.repertoire()["unassigned"], rf.UNASSIGNED)


class Scoring(unittest.TestCase):
    def test_logit_scale_and_boundary(self):
        candidate = model([("coursework", head(-1, [2, 6, 4]))])
        self.assertAlmostEqual(rf.score_labels("作業！", candidate)["coursework"], -1 + 6 / 3 ** 0.5, places=12)
        self.assertEqual(rf.predict("作業", candidate), ["coursework"])
        self.assertEqual(rf.predict("作業", model([("coursework", head(-1, [2, 6, 4], 2.5))])), [])
        self.assertAlmostEqual(rf.score_labels("作業", model([("coursework", head(1, [-128, 127, -3]))]))["coursework"],
                               1 - 2 / 3 ** 0.5, places=12)

    def test_abstains_without_enough_known_features(self):
        candidate = model([("coursework", head(5, [0, 0, 0]))])
        self.assertEqual(rf.score_labels("完全沒看過的字", candidate), {})
        self.assertEqual(rf.score_labels("作", candidate), {})
        self.assertEqual(rf.score_labels("作業跟完全沒看過的一長串字",
                                         model([("coursework", head(5, [0, 0, 0]))], minimum_coverage=0.5)), {})

    def test_need_head_closes_every_label(self):
        labels = [("coursework", head(2, [0, 0, 0])), ("transit", head(1, [0, 0, 0]))]
        closed = model(labels, need=head(-5, [0, 0, 0]))
        self.assertEqual(rf.score_need("作業", closed), -5)
        self.assertEqual(rf.predict("作業", closed), [])
        self.assertEqual(rf.predict("作業", model(labels, need=head(-5, [0, 0, 0], -5))), ["coursework", "transit"])
        self.assertIsNone(rf.score_need("作業", model(labels)))

    def test_order_limit_and_skip(self):
        candidate = model([("coursework", head(1, [0, 0, 0])), ("availability", head(3, [0, 0, 0])),
                           ("food_orders", head(2, [0, 0, 0]))], max_labels=2)
        self.assertEqual(rf.predict("作業", candidate), ["availability", "food_orders"])
        self.assertEqual(rf.predict("作業", candidate, ("availability",)), ["food_orders", "coursework"])

    def test_weights_must_fit_the_vocabulary(self):
        with self.assertRaises(ValueError):
            rf.score_labels("作業", model([("coursework", head(1, [1, 1]))]))


class Augment(unittest.TestCase):
    def test_additive_atomic_and_bounded(self):
        existing = ["get_today_context", "propose_open_page", "get_food_locations"]
        self.assertEqual(rf.augment(existing, ["food_menu", "coursework", "clubs"]),
                         existing + ["get_food_menu", "get_due_work", "list_clubs", "get_club_feed"])
        seven = ["get_today_context", "propose_open_page", "get_due_work", "get_schedule", "get_calendar",
                 "find_free_time", "get_dining"]
        self.assertEqual(rf.augment(seven, ["clubs", "transit", "events"]), seven + ["get_transit"])
        self.assertEqual(rf.augment(seven + ["get_materials"], ["transit"]), seven + ["get_materials"])

    def test_label_table_is_read_only(self):
        self.assertEqual(tuple(rf.ROUTER_TOOLS), rf.ROUTED_LABELS)
        readers = [name for names in rf.ROUTER_TOOLS.values() for name in names]
        self.assertEqual(len(readers), len(set(readers)))
        self.assertTrue(all(name.startswith(("get_", "list_")) or name == "find_free_time" for name in readers))


class ReviewedSuggestions(unittest.TestCase):
    GENERIC = ["get_today_context", "propose_open_page"]

    def candidate(self, floor=None):
        # On "作業": coursework scores -1 + 6 / sqrt(3) (about 2.46), transit exactly -3.
        out = model([("coursework", head(-1, [2, 6, 4])), ("transit", head(-3, [0, 0, 0]))])
        if floor is not None:
            out["suggestionFloorLogit"] = floor
        return out

    def test_every_suggestion_is_kept_without_a_floor(self):
        self.assertEqual(rf.select("作業", self.candidate(), self.GENERIC, (), ["get_transit", "get_due_work"]),
                         self.GENERIC + ["get_transit", "get_due_work"])

    def test_a_suggestion_below_the_floor_is_dropped_before_the_students_own_labels(self):
        self.assertEqual(rf.select("作業", self.candidate(-2.0), self.GENERIC, (), ["get_transit", "get_calendar"]),
                         self.GENERIC + ["get_calendar", "get_due_work"])
        self.assertEqual(rf.select("作業", self.candidate(-3.0), self.GENERIC, (), ["get_transit"]),
                         self.GENERIC + ["get_transit", "get_due_work"])

    def test_suggestions_are_kept_when_the_student_has_no_score(self):
        strict = self.candidate(100.0)
        self.assertEqual(rf.select("完全沒看過的字", strict, self.GENERIC, (), ["get_transit"]),
                         self.GENERIC + ["get_transit"])
        # No calendar head in this model, and no label owns the second name: both stay, then coursework follows.
        self.assertEqual(rf.select("作業", strict, self.GENERIC, (), ["get_calendar", "propose_food_order"]),
                         self.GENERIC + ["get_calendar", "propose_food_order", "get_due_work"])
        self.assertEqual(rf.select("作業", strict, self.GENERIC, (), ["get_transit"]), self.GENERIC + ["get_due_work"])
        for floor in (float("nan"), float("inf"), True, "0"):
            unusable = self.candidate()
            unusable["suggestionFloorLogit"] = floor
            self.assertEqual(rf.select("作業", unusable, self.GENERIC, ("coursework",), ["get_transit"]),
                             self.GENERIC + ["get_transit"])

    def test_suggestions_never_repeat_a_tool_or_pass_the_limit(self):
        seven = self.GENERIC + ["get_schedule", "get_calendar", "find_free_time", "get_dining", "get_materials"]
        self.assertEqual(rf.select("作業", self.candidate(), seven, (), ["get_calendar", "get_transit", "get_due_work"]),
                         seven + ["get_transit"])
        eight = seven + ["get_transit"]
        self.assertEqual(rf.select("作業", self.candidate(), eight, (), ["get_due_work"]), eight)


if __name__ == "__main__":
    unittest.main()
