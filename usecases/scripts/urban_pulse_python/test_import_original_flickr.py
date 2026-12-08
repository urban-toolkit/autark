import tempfile
import unittest
from pathlib import Path

from import_original_flickr import convert_events


class OriginalFlickrImportTest(unittest.TestCase):
    def test_keeps_first_and_repeated_events_in_bounds_and_preserves_epoch_bins(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / 'flickr_nyc.csv'
            target = Path(directory) / 'nyc-events.csv'
            first = '40.740067,-73.985495,1338164610\n'
            source.write_text(first + '40.572578,-73.979873,1298822309\n' + first
                              + '40.6746,-74.0492,1262304000\n')

            stats = convert_events(source, target, (40.6746, -74.0492, 40.8941, -73.8769))

            self.assertEqual(target.read_text().splitlines(), [
                'timestamp,latitude,longitude',
                '2012-05-28T00:23:30Z,40.740067,-73.985495',
                '2012-05-28T00:23:30Z,40.740067,-73.985495',
                '2010-01-01T00:00:00Z,40.6746,-74.0492',
            ])
            self.assertEqual(stats['source_rows'], 4)
            self.assertEqual(stats['in_bounds_rows'], 3)
            self.assertEqual(stats['outside_bounds_rows'], 1)
            self.assertEqual(stats['first_timestamp'], '2010-01-01T00:00:00Z')
            self.assertEqual(stats['last_timestamp'], '2012-05-28T00:23:30Z')

    def test_rejects_malformed_rows(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / 'flickr_sf.csv'
            source.write_text('37.782166,-122.401334,not-an-epoch\n')
            with self.assertRaisesRegex(ValueError, 'flickr_sf.csv:1:'):
                convert_events(source, Path(directory) / 'out.csv', (37.6542, -122.534, 37.8361, -122.344))


if __name__ == '__main__':
    unittest.main()
