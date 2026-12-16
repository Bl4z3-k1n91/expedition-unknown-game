import sys
from types import ModuleType
import unittest
from unittest.mock import patch

from ragtron.sabotage import bundle, sources
from ragtron.sabotage_checks import CHECKS, check
from ragtron.sabotage_grade import fixture, grade
from ragtron.sabotage_runner import execute


def run_checks(files):
    modules = {}
    for filename, source in files.items():
        name = filename.removesuffix(".py").replace("/", ".").removesuffix(".__init__")
        module = ModuleType(name)
        exec(compile(source, filename, "exec"), module.__dict__)
        modules[name] = module
    with patch.dict(sys.modules, modules):
        return {identifier for identifier, checker in CHECKS.items() if check(checker)}


class SabotageStarterTests(unittest.TestCase):
    def test_seeded_variants_are_repeatable_and_all_eight_faults_start_open(self):
        seeds = [f"practice-team-{index}" for index in range(10)]
        packages = [bundle(seed) for seed in seeds]
        self.assertEqual(packages[0], bundle(seeds[0]))
        self.assertGreater(len(set(packages)), 1)
        for seed in seeds:
            with self.subTest(seed=seed):
                self.assertEqual(run_checks(sources(seed)), set())

    def test_fixing_the_cutoff_closes_its_practice_check(self):
        files = sources("practice-team")
        path = "pipeline/encoding.py"
        begin = files[path].index("return tokens[:min(")
        end = files[path].index("\n", begin)
        files[path] = files[path][:begin] + "return tokens[:max_tokens]" + files[path][end:]
        self.assertEqual(run_checks(files), {"E4"})

    def test_hidden_grader_scores_reference_results_and_a_broken_starter(self):
        seed = "private-fixture-team"
        checks, searches, answers = fixture(seed)
        starter = {name.rsplit("/", 1)[-1]: source for name, source in sources(seed).items()
                   if not name.endswith("__init__.py")}

        def reference(payload):
            self.assertEqual(set(payload), {"sources", "checks", "searches"})
            self.assertEqual(len(payload["searches"]), len(searches))
            return {"checks": [case[-1] for case in checks], "rankings": [[answer] for answer in answers]}

        result = grade(seed, starter, reference)
        self.assertEqual((result["checksPassed"], result["bugPoints"], result["searchBonus"], result["rawScore"]),
                         (8, 70, 30, 100))
        baseline = grade(seed, starter, lambda payload: execute(**payload))
        self.assertEqual((baseline["checksPassed"], baseline["rawScore"]), (0, 0))


if __name__ == "__main__":
    unittest.main()
