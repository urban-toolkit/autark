import unittest
from unittest.mock import patch
import numpy as np
from topology_ttk import mesh, persistence_maxima, get_series, local_maximum_times


class TopologyTests(unittest.TestCase):
    def test_constant_grid_keeps_original_root(self):
        values = np.zeros((3, 3), dtype=np.float32)
        self.assertEqual(persistence_maxima(mesh(3, 3), values), [(8, 0.0)])

    def test_unique_maximum_is_detected(self):
        values = np.zeros((3, 3), dtype=np.float32)
        values[1, 1] = 1
        maxima = persistence_maxima(mesh(3, 3), values)
        self.assertEqual(maxima[0][0], 4)
        self.assertAlmostEqual(maxima[0][1], 1.0)

    def test_grid_shape_validation(self):
        with self.assertRaises(ValueError):
            get_series(np.zeros((3, 3, 3)))

    def test_local_peaks_use_mesh_neighbors_and_ignore_empty_bins(self):
        grids = np.zeros((4, 3, 3), dtype=np.float32)
        grids[0, 1, 1] = 1
        grids[1, 1, 1] = grids[2, 1, 1] = 1
        grids[1, 2, 2] = 2  # Connected diagonal.
        grids[2, 2, 0] = 2  # Opposite diagonal is disconnected.
        self.assertEqual(local_maximum_times(grids, [4]), {0, 2})

    def test_sparse_bin_does_not_cap_the_next_bin(self):
        sparse = [(0, 1.0)]
        dense = [(vertex, 1.0 - vertex / 20) for vertex in range(12)]
        trace = []
        with patch('topology_ttk.persistence_maxima', side_effect=[sparse, dense] + [sparse] * 42):
            pulses = get_series(np.zeros((44, 4, 4)), trace)

        self.assertEqual(trace[1]['all'], list(range(12)))
        self.assertEqual(trace[1]['significant'], list(range(10)))
        self.assertIn(1, next(maxima for vertices, maxima, *_ in pulses if 9 in vertices))


if __name__ == '__main__':
    unittest.main()
