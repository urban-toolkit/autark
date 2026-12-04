import tempfile
import unittest
from pathlib import Path

from combine import RESOLUTIONS, combine, compare


class CombineTests(unittest.TestCase):
    def test_ranks_and_independent_comparison(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            for resolution, size in RESOLUTIONS.items():
                zeros = ','.join(['0'] * size)
                maxima = ','.join(['1'] + ['0'] * (size - 1))
                values = ','.join(['0.5'] + ['0'] * (size - 1))
                (path / f'ts-flickr-{resolution}.txt').write_text(
                    f'1,{size}\n3,2\n-74,40,-73,41\n0,0,1,1\n4\n{maxima}\n{maxima}\n{values}\n{values}\n')
            result = combine(path, 'flickr')
            feature = result['features'][0]
            self.assertEqual(feature['gridIndex'], [4])
            self.assertEqual(feature['latLng'], [[40.5, -74 + 1/3]])
            self.assertAlmostEqual(feature['resolutions']['HOUR']['maxRank'], 1/24)
            self.assertEqual(compare(result, result)['errors'], [])
            altered = combine(path, 'flickr')
            altered['features'][0]['resolutions']['HOUR']['fn'][0] = 0.8
            self.assertTrue(compare(altered, result)['errors'])

    def test_rejects_missing_resolution(self):
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaises(FileNotFoundError):
                combine(Path(folder), 'flickr')


if __name__ == '__main__':
    unittest.main()
