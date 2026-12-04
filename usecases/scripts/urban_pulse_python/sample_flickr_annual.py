#!/usr/bin/env python3
"""Filter YFCC15M CSV from stdin and sample NYC and SF photos uniformly.

Usage: curl -fLsS <yfcc15m.csv URL> | python sample_flickr_annual.py <output-dir> [options]
The full source file is processed as a stream and is not written to disk.
"""
import argparse,csv,sys,datetime,json,math,random,collections
from pathlib import Path
from zoneinfo import ZoneInfo

csv.field_size_limit(10000000)
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('output_dir',type=Path)
parser.add_argument('--start',default='2006-01-01',help='First capture date, inclusive')
parser.add_argument('--end',default='2006-12-31',help='Last capture date, inclusive')
parser.add_argument('--max-events',type=int,default=None,help='Maximum sample size per city')
parser.add_argument('--exclude-nyc-coordinate',type=float,nargs=2,metavar=('LAT','LON'),help='Exclude an exact NYC latitude and longitude before sampling')
args=parser.parse_args()
start=datetime.date.fromisoformat(args.start); end=datetime.date.fromisoformat(args.end)
if start>end or (args.max_events is not None and args.max_events<1): parser.error('Invalid date range or sample size')
out=args.output_dir; out.mkdir(parents=True, exist_ok=True)
areas={'nyc':(40.6746,40.8941,-74.0492,-73.8769,'America/New_York'), 'sf':(37.6542,37.8361,-122.534,-122.344,'America/Los_Angeles')}
zones={k:ZoneInfo(v[4]) for k,v in areas.items()}; datasets={k:{} for k in areas}; stats=collections.Counter()
reader=csv.DictReader(sys.stdin)
required={'photoid','datetaken','latitude','longitude','marker'}
if not required.issubset(reader.fieldnames or []): raise ValueError('Source CSV has unexpected columns')
i=0
for i,row in enumerate(reader,1):
 if i%1000000==0: print(f'Scanned {i:,} records; eligible NYC {len(datasets["nyc"]):,}, SF {len(datasets["sf"]):,}',file=sys.stderr,flush=True)
 if row.get('marker')!='0' or not (args.start <= (row.get('datetaken') or '')[:10] <= args.end): continue
 try:
  lat=float(row['latitude']);lon=float(row['longitude'])
  if not (math.isfinite(lat) and math.isfinite(lon)):continue
  local=datetime.datetime.strptime(row['datetaken'][:19],'%Y-%m-%d %H:%M:%S')
 except (TypeError,ValueError):stats['invalid']+=1;continue
 for city,(south,north,west,east,tz) in areas.items():
  if not (south<=lat<=north and west<=lon<=east):continue
  if city=='nyc' and args.exclude_nyc_coordinate and (lat,lon)==tuple(args.exclude_nyc_coordinate):
   stats['nyc_excluded_coordinate']+=1;continue
  dt=local.replace(tzinfo=zones[city],fold=0); utc=dt.astimezone(datetime.timezone.utc)
  if utc.astimezone(zones[city]).replace(tzinfo=None)!=local:stats[city+'_nonexistent']+=1;continue
  pid=row['photoid']
  if not pid or not pid.isdecimal():stats['bad_id']+=1;continue
  val=(pid,utc.isoformat().replace('+00:00','Z'),row['latitude'],row['longitude'])
  if pid in datasets[city] and datasets[city][pid]!=val:raise ValueError(f'Conflicting duplicate photo ID in {city}: {pid}')
  if pid in datasets[city]:stats[city+'_duplicates']+=1
  datasets[city][pid]=val

def metrics(rows,city):
 south,north,west,east,_=areas[city]; m=collections.Counter();h=collections.Counter();d=collections.Counter();g=collections.Counter();joint=collections.Counter()
 for pid,t,lat,lon in rows:
  dt=datetime.datetime.fromisoformat(t.replace('Z','+00:00')).astimezone(zones[city]);x=min(7,int((float(lon)-west)/(east-west)*8));y=min(7,int((float(lat)-south)/(north-south)*8))
  m[dt.month]+=1;h[dt.hour]+=1;d[dt.weekday()]+=1;g[(x,y)]+=1;joint[(dt.month,x,y)]+=1
 return {'month':m,'hour':h,'weekday':d,'grid_8x8':g,'month_grid':joint}

def tv(a,b):
 n=sum(a.values());m=sum(b.values());return 0.5*sum(abs(a[k]/n-b[k]/m) for k in a.keys()|b.keys())
report={'method':'Simple random sampling without replacement independently in each city; equal probability for every eligible photo in that city. Seeds 2006 for NYC and 2007 for SF. 95% target per city, rounded to nearest integer, subject to the per-city sample size limit.','capture_timezone':'Local city time assumed; ambiguous times use fold=0, nonexistent local times omitted.','source':'https://huggingface.co/datasets/mehdidc/yfcc15m','source_revision':'7ef74d0624efc36c16fe3b82aa5438f7c7260706','period':{'start':args.start,'end':args.end},'fraction':0.95,'max_events_per_city':args.max_events,'excluded_nyc_coordinate':args.exclude_nyc_coordinate,'random_seeds':{'nyc':2006,'sf':2007},'python_version':sys.version.split()[0],'areas':areas,'records_read':i,'exclusions':dict(stats),'cities':{}}
for ci,city in enumerate(('nyc','sf')):
 full=sorted(datasets[city].values(),key=lambda r:int(r[0]));k=round(0.95*len(full))
 if args.max_events is not None: k=min(k,args.max_events)
 if not full or not k: raise ValueError(f'No usable events for {city}')
 selected=sorted(random.Random(2006+ci).sample(full,k),key=lambda r:int(r[0]))
 for label,rows in [('full',full),('sample',selected)]:
  with (out/f'{city}-{label}-events.csv').open('w',newline='') as f:
   w=csv.writer(f);w.writerow(['event_id','timestamp','latitude','longitude']);w.writerows(rows)
 fm=metrics(full,city);sm=metrics(selected,city)
 report['cities'][city]={'population_events':len(full),'sample_events':len(selected),'full_month_counts':[fm['month'][i] for i in range(1,13)],'sample_month_counts':[sm['month'][i] for i in range(1,13)],'total_variation_distance':{key:tv(fm[key],sm[key]) for key in fm},'grid_definition':'8 equal longitude bins by 8 equal latitude bins within the analysis bounds'}
(out/'sampling-report.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report,indent=2),file=sys.stderr,flush=True)
