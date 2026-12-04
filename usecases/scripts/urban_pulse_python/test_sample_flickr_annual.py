import csv
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class AnnualSampleTests(unittest.TestCase):
    def test_custom_period_and_city_sample_cap(self):
        buf = io.StringIO(newline='')
        writer = csv.writer(buf)
        writer.writerow(['photoid', 'datetaken', 'latitude', 'longitude', 'marker'])
        for city, (lat, lon) in enumerate(((40.75, -73.98), (37.77, -122.42))):
            for i in range(20):
                writer.writerow([city * 100 + i + 1, '2013-06-12 12:00:00', lat, lon, 0])
            writer.writerow([city * 100 + 50, '2011-12-31 12:00:00', lat, lon, 0])
            writer.writerow([city * 100 + 51, '2014-08-01 12:00:00', lat, lon, 0])
        writer.writerow([300, '2013-06-12 12:00:00', 40.683166, -73.97375, 0])
        program = Path(__file__).with_name('sample_flickr_annual.py')
        with tempfile.TemporaryDirectory() as directory:
            subprocess.run([sys.executable, str(program), directory, '--start', '2012-01-01',
                            '--end', '2014-07-31', '--max-events', '10',
                            '--exclude-nyc-coordinate', '40.683166', '-73.97375'],
                           input=buf.getvalue(), text=True, check=True, capture_output=True)
            report = json.loads((Path(directory) / 'sampling-report.json').read_text())
            self.assertEqual(report['period'], {'start': '2012-01-01', 'end': '2014-07-31'})
            self.assertEqual(report['exclusions']['nyc_excluded_coordinate'], 1)
            for city in ('nyc', 'sf'):
                self.assertEqual(report['cities'][city]['population_events'], 20)
                self.assertEqual(report['cities'][city]['sample_events'], 10)

    def test_reproducible_city_sampling_and_population_counts(self):
        buf = io.StringIO(newline='')
        writer = csv.writer(buf)
        writer.writerow(['photoid', 'datetaken', 'latitude', 'longitude', 'marker'])
        for i in range(40):
            city = i // 20
            writer.writerow([i + 1, f'2006-{i % 12 + 1:02d}-12 12:00:00.0',
                             40.75 if city == 0 else 37.77,
                             -73.98 if city == 0 else -122.42, 0])
        writer.writerow([100, '2005-01-01 12:00:00.0', 40.75, -73.98, 0])
        writer.writerow([101, '2006-01-01 12:00:00.0', 40.75, -73.98, 1])
        program = Path(__file__).with_name('sample_flickr_annual.py')
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            def run():
                subprocess.run([sys.executable, str(program), str(output)], input=buf.getvalue(),
                               text=True, check=True, capture_output=True)
                return (output / 'nyc-sample-events.csv').read_bytes()
            first = run()
            self.assertEqual(first, run())
            report = json.loads((output / 'sampling-report.json').read_text())
            for city in ('nyc', 'sf'):
                self.assertEqual(report['cities'][city]['population_events'], 20)
                self.assertEqual(report['cities'][city]['sample_events'], 19)
            with (output / 'nyc-sample-events.csv').open(newline='') as stream:
                ids = {int(row['event_id']) for row in csv.DictReader(stream)}
            self.assertEqual(len(ids), 19)
            self.assertTrue(ids.issubset(set(range(1, 21))))


if __name__ == '__main__':
    unittest.main()
