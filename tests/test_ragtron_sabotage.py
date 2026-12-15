import sys
from types import ModuleType
import unittest
from unittest.mock import patch

from ragtron.sabotage import bundle, sources
from ragtron.sabotage_checks import CHECKS, check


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


if __name__ == "__main__":
    unittest.main()
