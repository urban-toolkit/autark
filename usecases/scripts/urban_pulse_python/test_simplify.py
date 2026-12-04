import unittest
from simplify import simplify


class SimplificationTests(unittest.TestCase):
    def test_two_maxima_and_root(self):
        # root minimum -> saddle -> two maxima; output is highest persistence first.
        nodes = [(0, 0.0, 1), (1, 0.1, 2), (2, 0.5, 3), (3, 1.0, 3)]
        actual = simplify(nodes, [(1, 2), (1, 3), (0, 1)])
        self.assertEqual([v for v, _ in actual], [3, 2])
        self.assertAlmostEqual(actual[0][1], 1.0)
        self.assertAlmostEqual(actual[1][1], 0.4, places=6)

    def test_below_threshold_branch_is_omitted(self):
        nodes = [(0, 0.0, 1), (1, 0.5, 2), (2, 0.505, 3), (3, 1.0, 3)]
        self.assertEqual([v for v, _ in simplify(nodes, [(1, 2), (1, 3), (0, 1)])], [3])


if __name__ == '__main__':
    unittest.main()
